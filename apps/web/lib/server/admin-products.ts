import "server-only";
import { retirePreparedProduct } from "./prepared-view-retention";
import { currentPlanarTexture } from "../planar-texture";
import { replaceLegacyStoreName } from "../site";
import { AdminProductError } from "./admin-product-error";
import {
  legacyStorefrontCollections,
  resolveStorefrontCollectionId,
  storefrontCollectionId,
} from "./storefront-collections";
import { spatialPreparationForCatalog } from "./spatial-policy";
import { productPreparationStatus } from "./product-preparation";

import type { Db, Filter, Sort } from "mongodb";
import type { z } from "zod";

import {
  adminProductSchema,
  productStatuses,
  roundOrNull,
  variantSchema,
  type AdminProductInput,
  type AdminProductPatch,
  type ListQuery,
} from "./admin-product-schema";
import { assetUrl, deleteAsset } from "./assets";
import { serverConfig } from "./config";
import { collections } from "./mongodb";
import { storedProductAssetAccess } from "./product-visibility";
import { productResponse } from "./serializers";
import {
  DEMO_CATALOG_USER_ID,
  type OrganizationDocument,
  type ProductDocument,
  type ProductVariantDocument,
} from "./types";

export {
  adminProductPatchSchema,
  adminProductSchema,
  listQuerySchema,
  objectTypes,
  placementTypes,
  productStatuses,
  type AdminProductInput,
  type ListQuery,
} from "./admin-product-schema";

export { AdminProductError } from "./admin-product-error";
export { addStorefrontCategory, assertStorefrontCategory } from "./admin-taxonomy";

/**
 * The back office writes into one organization — the storefront the site
 * serves. It is created on first use so the panel works on a fresh database.
 */
export async function resolveAdminOrganization(
  db: Db,
): Promise<OrganizationDocument> {
  const slug = serverConfig.adminOrganizationSlug;
  const existing = await collections(db).organizations.findOne({ slug });
  if (existing) return existing;
  const organization: OrganizationDocument = {
    id: crypto.randomUUID(),
    name: serverConfig.adminOrganizationName,
    slug,
    createdAt: new Date(),
  };
  await collections(db).organizations.updateOne(
    { slug },
    { $setOnInsert: organization },
    { upsert: true },
  );
  return (
    (await collections(db).organizations.findOne({ slug })) ?? organization
  );
}

export async function listProducts(
  db: Db,
  organizationId: string,
  query: ListQuery,
  managedCollections?: OrganizationDocument["storefrontCollections"],
): Promise<{
  items: ReturnType<typeof adminProductResponse>[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  counts: Record<string, number>;
}> {
  const c = collections(db);
  const collectionFilters = await managedCollectionFilters(
    db, organizationId, query, managedCollections,
  );
  const base = baseFilter(organizationId, query, collectionFilters);
  const filter = productQueryFilter(organizationId, query, collectionFilters);
  const [items, total, counts] = await Promise.all([
    c.products
      .find(filter)
      .sort(productSortSpec(query.sort))
      .skip((query.page - 1) * query.pageSize)
      .limit(query.pageSize)
      .toArray(),
    c.products.countDocuments(filter),
    countByStatus(db, base),
  ]);
  return {
    items: items.map(adminProductResponse),
    total,
    page: query.page,
    pageSize: query.pageSize,
    pageCount: Math.max(1, Math.ceil(total / query.pageSize)),
    counts,
  };
}

export async function findProduct(
  db: Db,
  organizationId: string,
  productId: string,
): Promise<ProductDocument> {
  const product = await collections(db).products.findOne({
    organizationId,
    id: productId,
  });
  if (!product) throw new AdminProductError("Produit introuvable", 404);
  return product;
}

export async function createProduct(
  db: Db,
  organizationId: string,
  input: AdminProductInput,
): Promise<ProductDocument> {
  const now = new Date();
  const product: ProductDocument = {
    id: crypto.randomUUID(),
    organizationId,
    // Products of the bank belong to the shared catalogue so the public
    // visualizer and the demo can list them.
    createdByUserId: DEMO_CATALOG_USER_ID,
    name: input.name,
    description: input.description,
    objectType: input.objectType,
    sku: input.sku ?? (await allocateProductSku(db, organizationId, input.variants)),
    spatialMetadata: input.spatialMetadata,
    widthCm: input.widthCm,
    heightCm: input.heightCm,
    depthCm: input.depthCm,
    material: input.material,
    placementType: input.placementType,
    generationInstructions: input.generationInstructions,
    visualizationBlockedReason: input.visualizationBlockedReason,
    lightingProfile: {
      source: input.lightingSource,
      reflectance: input.reflectance,
    },
    buyUrl: input.buyUrl ?? null,
    brand: input.brand,
    collection: input.collection,
    storefrontCollectionId: resolveStorefrontCollectionId(input),
    storefrontCategory: input.storefrontCategories
      ? input.storefrontCategories[0] ?? null
      : input.storefrontCategory ?? null,
    ...(input.storefrontCategories
      ? { storefrontCategories: input.storefrontCategories }
      : {}),
    tags: input.tags,
    priceCents: roundOrNull(input.priceCents),
    currency: input.currency.toUpperCase(),
    stock: roundOrNull(input.stock),
    weightKg: input.weightKg ?? null,
    variants: input.variants.map(toVariant),
    ...(input.sourcePhotoUrls?.length ? {
      imageSourceUrl: input.sourcePhotoUrls[0],
      sourcePhotoUrls: input.sourcePhotoUrls,
    } : {}),
    status: "draft",
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await collections(db).products.insertOne(product);
  return product;
}

async function allocateProductSku(
  db: Db,
  organizationId: string,
  variants: ReadonlyArray<{ sku?: string | null }> = [],
): Promise<string> {
  const { organizations, products } = collections(db);
  const draftSkus = new Set(variants.map(({ sku }) => sku?.trim().toUpperCase()));
  // The atomic counter gives concurrent product creations distinct references.
  for (;;) {
    const organization = await organizations.findOneAndUpdate(
      { id: organizationId },
      { $inc: { storefrontSkuSequence: 1 } },
      { returnDocument: "after", projection: { storefrontSkuSequence: 1 } },
    );
    const sequence = organization?.storefrontSkuSequence;
    if (!sequence || !Number.isSafeInteger(sequence) || sequence < 1) {
      throw new AdminProductError(
        "La référence automatique est indisponible.",
        503,
      );
    }
    const sku = `BLD-${String(sequence).padStart(4, "0")}`;
    if (draftSkus.has(sku)) continue;
    const existingSku = new RegExp(`^${sku}$`, "i");
    const existing = await products.findOne(
      { organizationId, $or: [{ sku: existingSku }, { "variants.sku": existingSku }] },
      { projection: { _id: 1 } },
    );
    if (!existing) return sku;
  }
}

export async function updateProduct(
  db: Db,
  product: ProductDocument,
  patch: AdminProductPatch,
): Promise<ProductDocument> {
  const clearsDimension = patch.widthCm === 0 || patch.heightCm === 0;
  const missingDimensions = "Renseignez la largeur et la hauteur d’un produit publié.";
  if (clearsDimension && product.status === "ready") {
    throw new AdminProductError(missingDimensions);
  }
  const fields = documentFields(patch, product);
  const next: ProductDocument = {
    ...product,
    ...fields,
    updatedAt: new Date(),
  };
  next.spatialPreparation = spatialPreparationForCatalog(next);
  const result = await collections(db).products.updateOne(
    {
      id: product.id,
      organizationId: product.organizationId,
      ...(clearsDimension ? { status: { $ne: "ready" } } : {}),
    },
    {
      $set: {
        ...fields,
        spatialPreparation: next.spatialPreparation,
        updatedAt: next.updatedAt,
      },
    },
  );
  if (clearsDimension && !result.matchedCount) {
    throw new AdminProductError(missingDimensions, 409);
  }
  return next;
}

/**
 * Archiving stamps a retention on the product and its images so they are
 * eventually purged; restoring it must lift that stamp again, or the purge
 * destroys the images of a product that is live once more.
 */
export async function setProductStatus(
  db: Db,
  product: ProductDocument,
  status: (typeof productStatuses)[number],
): Promise<ProductDocument> {
  const c = collections(db);
  const resolved = resolveStatus(status, product);
  if (resolved === "ready" && !await c.assets.findOne({
    id: product.assetId, organizationId: product.organizationId, kind: "product",
  })) {
    throw new AdminProductError("Ajoutez une photo produit disponible avant de publier cette fiche.");
  }
  const archivedAt = resolved === "archived" ? new Date() : null;
  const assetIds = productAssetIds(product);
  const updatedAt = new Date();
  if (resolved === "archived") {
    const expiresAt = archiveExpiry();
    // Hide the bytes before hiding the catalogue row. If the following write
    // fails, images fail closed instead of remaining public after archiving.
    await syncProductAssetVisibility(db, product, resolved);
    const archived = await c.products.findOneAndUpdate(
      { id: product.id, organizationId: product.organizationId },
      {
        $set: { status: resolved, archivedAt, expiresAt, updatedAt },
      },
      { returnDocument: "after" },
    );
    if (!archived) throw new AdminProductError("Produit introuvable", 404);
    // Close catalogue admission before fencing preparations; a late worker
    // also checks this document inside its candidate-publication transaction.
    await retirePreparedProduct(db, product.organizationId, product.id, expiresAt);
    const archivedAssetIds = productAssetIds(archived);
    if (archivedAssetIds.length) {
      await c.assets.updateMany(
        { id: { $in: archivedAssetIds }, expiresAt: { $exists: false } },
        { $set: { expiresAt, visibility: "private" } },
      );
    }
    return archived;
  }
  if (resolved !== "ready") {
    await syncProductAssetVisibility(db, product, resolved);
  }
  const publicationFilter: Filter<ProductDocument> = resolved === "ready" ? {
    assetId: product.assetId ?? { $exists: false },
    cutoutAssetId: product.cutoutAssetId ?? { $exists: false },
    updatedAt: product.updatedAt, status: product.status,
    widthCm: product.widthCm, heightCm: product.heightCm, depthCm: product.depthCm,
    ...(product.productPreparation ? {
      "productPreparation.completed.preparedAt": product.productPreparation.completed?.preparedAt ?? { $exists: false },
      "productPreparation.completed.geometryFingerprint": product.productPreparation.completed?.geometryFingerprint ?? { $exists: false },
      "productPreparation.completed.metadataSha256": product.productPreparation.completed?.metadataSha256 ?? { $exists: false },
      "productPreparation.completed.configuration": product.productPreparation.completed?.configuration ?? { $exists: false },
      "productPreparation.failure.at": product.productPreparation.failure?.at ?? { $exists: false },
      "productPreparation.lease.token": product.productPreparation.lease?.token ?? { $exists: false },
    } : { productPreparation: { $exists: false } }),
  } : {};
  const statusUpdate = await c.products.updateOne(
    { id: product.id, organizationId: product.organizationId, ...publicationFilter },
    {
      $set: { status: resolved, archivedAt, updatedAt, spatialPreparation: spatialPreparationForCatalog(product) },
      $unset: { expiresAt: "" },
    },
  );
  if (resolved === "ready" && !statusUpdate.matchedCount) {
    throw new AdminProductError("La fiche ou sa préparation a changé. Rechargez le produit avant de le publier.", 409);
  }
  if (assetIds.length) {
    await c.assets.updateMany(
      { id: { $in: assetIds } },
      { $unset: { expiresAt: "" } },
    );
  }
  if (resolved === "ready") {
    // The product becomes visible before its images. This ordering avoids a
    // public image ever belonging to a draft if the product update fails.
    await syncProductAssetVisibility(db, product, resolved);
  }
  const restored = { ...product, status: resolved, archivedAt, updatedAt, spatialPreparation: spatialPreparationForCatalog(product) };
  delete restored.expiresAt;
  return restored;
}

/** Retention given to an archived product and its images. */
export function archiveExpiry(): Date {
  return new Date(
    Date.now() + serverConfig.roomRetentionHours * 60 * 60 * 1000,
  );
}

/** Keep every asset attached to a product aligned with its publication state. */
export async function syncProductAssetVisibility(
  db: Db,
  product: ProductDocument,
  status: ProductDocument["status"] = product.status,
): Promise<void> {
  const assetIds = productAssetIds(product);
  if (!assetIds.length) return;
  const access = storedProductAssetAccess({ ...product, status });
  if (access.ownerSessionId) {
    await collections(db).assets.updateMany(
      { id: { $in: assetIds } },
      {
        $set: {
          visibility: "private",
          ownerSessionId: access.ownerSessionId,
        },
      },
    );
    return;
  }
  await collections(db).assets.updateMany(
    { id: { $in: assetIds } },
    {
      $set: { visibility: access.visibility },
      $unset: { ownerSessionId: "" },
    },
  );
}

/** Only the original keeps its media. */
export async function duplicateProduct(
  db: Db,
  product: ProductDocument,
): Promise<ProductDocument> {
  const now = new Date();
  const copy: ProductDocument = {
    ...product,
    id: crypto.randomUUID(),
    name: `${product.name} (copie)`.slice(0, 120),
    sku: await allocateProductSku(db, product.organizationId),
    variants: (product.variants ?? []).map((variant) => ({
      ...variant,
      id: crypto.randomUUID(),
    })),
    status: "draft",
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  delete (copy as { _id?: unknown })._id;
  delete copy.assetId;
  delete copy.cutoutAssetId;
  delete copy.stagedAssetId;
  delete copy.animationAssetId;
  // The cutout measurements belong to a photo the copy does not have. Left
  // behind they would size and anchor the duplicate from an image it never
  // carried.
  delete copy.cutout;
  delete copy.views;
  delete copy.planarTexture;
  delete copy.spatialPreparation;
  delete copy.productPreparation;
  delete copy.expiresAt;
  await collections(db).products.insertOne(copy);
  return copy;
}

/** Removes the retention clock a temporary (guest) product carries. */
/**
 * Adopts a product into the merchant catalogue: it stops belonging to the
 * visitor session that created it, stops expiring — and its images become
 * catalogue content. Without that last step the product would sit in the
 * catalogue with images only its original visitor session could read.
 */
export async function persistProduct(
  db: Db,
  product: ProductDocument,
): Promise<void> {
  await collections(db).products.updateOne(
    { id: product.id, organizationId: product.organizationId },
    {
      $set: { createdByUserId: DEMO_CATALOG_USER_ID, updatedAt: new Date() },
      $unset: { expiresAt: "" },
    },
  );
  const assetIds = productAssetIds(product);
  if (assetIds.length) {
    await syncProductAssetVisibility(db, {
      ...product,
      createdByUserId: DEMO_CATALOG_USER_ID,
    });
    await collections(db).assets.updateMany(
      { id: { $in: assetIds } },
      {
        $unset: { expiresAt: "" },
      },
    );
  }
}

export async function deleteProduct(
  db: Db,
  product: ProductDocument,
): Promise<void> {
  const expiresAt = archiveExpiry();
  const archived = await collections(db).products.findOneAndUpdate(
    { id: product.id, organizationId: product.organizationId },
    { $set: { status: "archived", archivedAt: new Date(), expiresAt, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!archived) return;
  await syncProductAssetVisibility(db, archived);
  await retirePreparedProduct(db, product.organizationId, product.id, expiresAt);
  for (const assetId of productAssetIds(archived)) {
    await deleteAsset(db, assetId).catch((reason) => {
      console.error(`Asset ${assetId} non supprimé`, reason);
    });
  }
  await collections(db).products.deleteOne({
    id: product.id,
    organizationId: product.organizationId,
  });
}

export async function overview(
  db: Db,
  organizationId: string,
): Promise<Record<string, unknown>> {
  const c = collections(db);
  const [counts, withPhoto, recent, renders, succeeded, failed, attempts] =
    await Promise.all([
      countByStatus(db, { organizationId }),
      c.products.countDocuments({
        organizationId,
        cutoutAssetId: { $exists: true },
      }),
      c.products
        .find({ organizationId })
        .sort({ updatedAt: -1 })
        .limit(6)
        .toArray(),
      c.renders.countDocuments({ organizationId }),
      c.renders.countDocuments({ organizationId, status: "succeeded" }),
      c.renders.countDocuments({ organizationId, status: "failed" }),
      c.renderAttempts
        .find({ organizationId })
        .sort({ createdAt: -1 })
        .limit(25)
        .toArray(),
    ]);
  return {
    products: { ...counts, withPhoto },
    renders: {
      total: renders,
      succeeded,
      failed,
      successRate: renders ? succeeded / renders : 0,
      estimatedCostUsd: attempts.reduce(
        (sum, attempt) => sum + (attempt.estimatedCostUsd ?? 0),
        0,
      ),
    },
    recentProducts: recent.map(adminProductResponse),
    attempts: attempts.map((attempt) => ({
      id: attempt.id,
      provider: attempt.provider,
      model: attempt.model,
      status: attempt.status,
      stage: attempt.stage ?? null,
      latencyMs: attempt.latencyMs,
      estimatedCostUsd: attempt.estimatedCostUsd,
      error: attempt.error ?? null,
      createdAt: attempt.createdAt.toISOString(),
    })),
  };
}

export function adminProductResponse(product: ProductDocument) {
  return {
    ...productResponse(product),
    visualizationBlockedReason: product.visualizationBlockedReason ?? null,
    sourceAssetId: product.assetId ?? null,
    sourcePhotoUrls: product.sourcePhotoUrls,
    storefrontCollectionId: resolveStorefrontCollectionId(product),
    storefrontCategory: product.storefrontCategory ?? null,
    storefrontCategories: product.storefrontCategories ??
      (product.storefrontCategory ? [product.storefrontCategory] : []),
    stagedPhotoUrl: assetUrl(product.stagedAssetId),
    animationUrl: assetUrl(product.animationAssetId),
    planarTexture: currentPlanarTexture(product),
    organizationId: product.organizationId,
    lightingSource: String(product.lightingProfile?.source ?? "front"),
    reflectance: String(product.lightingProfile?.reflectance ?? "matte"),
    viewCount: (product.views ?? []).length,
    hasCutout: Boolean(product.cutoutAssetId),
    preparation: productPreparationStatus(product),
    temporary: Boolean(product.expiresAt),
    expiresAt: product.expiresAt ? product.expiresAt.toISOString() : null,
    archivedAt: product.archivedAt ? product.archivedAt.toISOString() : null,
    thumbnailUrl: assetUrl(product.cutoutAssetId ?? product.assetId),
  };
}

export function productsToCsv(
  products: ProductDocument[],
  managedCollections: OrganizationDocument["storefrontCollections"] = [],
): string {
  const collectionNames = new Map(
    managedCollections.map(({ id, label }) => [id, label]),
  );
  const header = [
    "id",
    "nom",
    "sku",
    "type",
    "marque",
    "collection",
    "matiere",
    "support",
    "largeur_cm",
    "hauteur_cm",
    "profondeur_cm",
    "poids_kg",
    "prix",
    "devise",
    "stock",
    "tags",
    "declinaisons",
    "statut",
    "lien_achat",
    "description",
    "mis_a_jour",
  ];
  const rows = products.map((product) => [
    product.id,
    product.name,
    product.sku ?? "",
    product.objectType ?? "other",
    replaceLegacyStoreName(product.brand ?? ""),
    collectionNames.get(resolveStorefrontCollectionId(product) ?? "") ??
      replaceLegacyStoreName(product.collection ?? ""),
    product.material,
    product.placementType,
    product.widthCm,
    product.heightCm,
    product.depthCm,
    product.weightKg ?? "",
    product.priceCents === null || product.priceCents === undefined
      ? ""
      : (product.priceCents / 100).toFixed(2),
    product.currency ?? "TND",
    product.stock ?? "",
    (product.tags ?? []).join(" | "),
    (product.variants ?? [])
      .map((variant) => `${variant.label}${variant.sku ? ` (${variant.sku})` : ""}`)
      .join(" | "),
    product.status,
    product.buyUrl ?? "",
    replaceLegacyStoreName(product.description ?? ""),
    product.updatedAt.toISOString(),
  ]);
  return [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

function csvCell(value: unknown): string {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function baseFilter(
  organizationId: string,
  query: ListQuery,
  collectionFilters: Filter<ProductDocument>[] = [],
): Filter<ProductDocument> {
  const filter: Filter<ProductDocument> = { organizationId };
  if (query.objectType !== "all") filter.objectType = query.objectType;
  if (query.placementType !== "all") {
    filter.placementType = query.placementType;
  }
  if (query.q) {
    const pattern = new RegExp(escapeRegExp(query.q), "i");
    filter.$or = [
      { name: pattern },
      { sku: pattern },
      { material: pattern },
      { brand: pattern },
      { collection: pattern },
      { description: pattern },
      { tags: pattern },
      ...collectionFilters,
    ];
  }
  return filter;
}

/** Shared by the table and CSV export so both surfaces show the same set. */
export function productQueryFilter(
  organizationId: string,
  query: ListQuery,
  collectionFilters: Filter<ProductDocument>[] = [],
): Filter<ProductDocument> {
  return {
    ...baseFilter(organizationId, query, collectionFilters),
    ...statusFilter(query.status),
  };
}

export async function managedCollectionFilters(
  db: Db,
  organizationId: string,
  query: ListQuery,
  managedCollections: OrganizationDocument["storefrontCollections"] = [],
): Promise<Filter<ProductDocument>[]> {
  if (!query.q || !managedCollections.length) return [];
  const pattern = new RegExp(escapeRegExp(query.q), "i");
  const matchingIds = new Set(
    managedCollections.filter(({ label }) => pattern.test(label)).map(({ id }) => id),
  );
  if (!matchingIds.size) return [];
  const managedIds = managedCollections.map(({ id }) => id);
  const legacyNames = (await legacyStorefrontCollections(db, organizationId, managedIds))
    .filter((label) => matchingIds.has(storefrontCollectionId(label)));
  return [
    { storefrontCollectionId: { $in: [...matchingIds] } },
    { storefrontCollectionId: { $nin: managedIds }, collection: { $in: legacyNames } },
  ];
}

function statusFilter(
  status: ListQuery["status"],
): Filter<ProductDocument> {
  if (status === "all") return {};
  if (status === "live") return { status: { $in: ["ready", "processing"] } };
  return { status };
}

export function productSortSpec(sort: ListQuery["sort"]): Sort {
  if (sort === "recent") return { createdAt: -1 };
  if (sort === "name") return { name: 1 };
  if (sort === "price_desc") return { priceCents: -1, updatedAt: -1 };
  if (sort === "price_asc") return { priceCents: 1, updatedAt: -1 };
  return { updatedAt: -1 };
}

async function countByStatus(
  db: Db,
  filter: Filter<ProductDocument>,
): Promise<Record<string, number>> {
  const c = collections(db);
  const [all, draft, processing, ready, archived] = await Promise.all([
    c.products.countDocuments(filter),
    c.products.countDocuments({ ...filter, status: "draft" }),
    c.products.countDocuments({ ...filter, status: "processing" }),
    c.products.countDocuments({ ...filter, status: "ready" }),
    c.products.countDocuments({ ...filter, status: "archived" }),
  ]);
  return { all, draft, processing, ready, archived };
}

const commercialPublicationSchema = adminProductSchema.omit({
  spatialMetadata: true, generationInstructions: true,
  lightingSource: true, reflectance: true, variants: true,
}).strip();

/** Publishing a commercial listing does not grant visualization admission. */
function resolveStatus(
  requested: (typeof productStatuses)[number],
  product: ProductDocument,
): ProductDocument["status"] {
  if (requested === "ready" && !product.assetId) {
    throw new AdminProductError(
      "Ajoutez une photo avant de publier ce produit au catalogue.",
    );
  }
  if (requested === "ready" && !commercialPublicationSchema.safeParse(product).success) {
    throw new AdminProductError("Complétez les informations et les dimensions du produit avant de le publier.");
  }
  return requested;
}

function documentFields(
  input: AdminProductPatch | AdminProductInput,
  current?: ProductDocument,
): Partial<ProductDocument> {
  const fields: Partial<ProductDocument> = {};
  if (input.spatialMetadata !== undefined) fields.spatialMetadata = input.spatialMetadata;
  if (input.name !== undefined) fields.name = input.name;
  if (input.description !== undefined) fields.description = input.description;
  if (input.objectType !== undefined) fields.objectType = input.objectType;
  if (input.placementType !== undefined) {
    fields.placementType = input.placementType;
  }
  if (input.material !== undefined) fields.material = input.material;
  if (input.sku !== undefined) fields.sku = input.sku;
  if (input.brand !== undefined) fields.brand = input.brand;
  if (input.collection !== undefined) fields.collection = input.collection;
  if (input.storefrontCollectionId !== undefined || input.collection !== undefined) {
    fields.storefrontCollectionId = resolveStorefrontCollectionId(input);
  }
  if (input.storefrontCategories !== undefined || input.storefrontCategory !== undefined) {
    fields.storefrontCategories = input.storefrontCategories ??
      (input.storefrontCategory ? [input.storefrontCategory] : []);
    fields.storefrontCategory = fields.storefrontCategories[0] ?? null;
  }
  if (input.tags !== undefined) fields.tags = input.tags;
  if (input.widthCm !== undefined) fields.widthCm = input.widthCm;
  if (input.heightCm !== undefined) fields.heightCm = input.heightCm;
  if (input.depthCm !== undefined) fields.depthCm = input.depthCm;
  if (input.weightKg !== undefined) fields.weightKg = input.weightKg;
  if (input.priceCents !== undefined) {
    fields.priceCents = roundOrNull(input.priceCents);
  }
  if (input.currency !== undefined) {
    fields.currency = input.currency.toUpperCase();
  }
  if (input.stock !== undefined) {
    fields.stock = roundOrNull(input.stock);
  }
  if (input.buyUrl !== undefined) fields.buyUrl = input.buyUrl;
  if (input.generationInstructions !== undefined) {
    fields.generationInstructions = input.generationInstructions;
  }
  if (input.visualizationBlockedReason !== undefined) {
    fields.visualizationBlockedReason = input.visualizationBlockedReason;
  }
  if (input.lightingSource !== undefined || input.reflectance !== undefined) {
    fields.lightingProfile = {
      ...(current?.lightingProfile ?? {}),
      source: input.lightingSource ?? current?.lightingProfile?.source ?? "front",
      reflectance:
        input.reflectance ?? current?.lightingProfile?.reflectance ?? "matte",
    };
  }
  if (input.variants !== undefined) {
    fields.variants = input.variants.map(toVariant);
  }
  return fields;
}

function toVariant(
  variant: z.infer<typeof variantSchema>,
): ProductVariantDocument {
  return {
    id: variant.id || crypto.randomUUID(),
    label: variant.label,
    sku: variant.sku ?? null,
    widthCm: variant.widthCm ?? null,
    heightCm: variant.heightCm ?? null,
    depthCm: variant.depthCm ?? null,
    priceCents: roundOrNull(variant.priceCents),
    stock: roundOrNull(variant.stock),
    available: variant.available,
  };
}

export function productAssetIds(product: ProductDocument): string[] {
  const ids = new Set<string>();
  if (product.assetId) ids.add(product.assetId);
  if (product.cutoutAssetId) ids.add(product.cutoutAssetId);
  if (product.stagedAssetId) ids.add(product.stagedAssetId);
  if (product.animationAssetId) ids.add(product.animationAssetId);
  for (const view of product.views ?? []) ids.add(view.assetId);
  return [...ids];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
