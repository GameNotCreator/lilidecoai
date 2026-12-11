import "server-only";

import type { Db } from "mongodb";
import sharp from "sharp";
import { manualPlacementSchema } from "@lili/types";
import { fitManualProductBox, manualPlacementAnchor } from "@lili/geometry";
import {
  storefrontProductSchema,
  storefrontRotationPhotosSchema,
  productDimensionPair,
  productPlacementKind,
  computeStorefrontReferenceScale,
  type StorefrontCatalog,
} from "../storefront";
import {
  defaultStorefrontCategories,
  resolveStorefrontCategories,
  storefrontCategories,
  storefrontCategoryLabel,
} from "../storefront-categories";
import { orderStorefrontItems } from "../storefront-order";
import { storeIdentity } from "../site";
import { AuthError, type Tenant } from "./auth";
import { ApiInputError, assetUrl, readAsset } from "./assets";
import { serverConfig } from "./config";
import { cutoutTrust } from "./cutout-identity";
import { productPreparationStatus } from "./product-preparation";
import { collections } from "./mongodb";
import {
  resolveStorefrontCollectionId,
  storefrontCollectionLabel,
} from "./storefront-collections";
import {
  productResponse,
  STOREFRONT_BUDGET_UNAVAILABLE_MESSAGE,
} from "./serializers";
import {
  DEMO_CATALOG_USER_ID,
  type OrganizationDocument,
  type ProductDocument,
} from "./types";
import type { RenderInput } from "./render-request";
import { isSameOriginRequest } from "./request-origin";

// La provenance catalogue et la publication sont requises ensemble pour la boutique.
export function storefrontProductFilter(organizationId: string) {
  return {
    organizationId,
    status: "ready" as const,
    createdByUserId: DEMO_CATALOG_USER_ID,
  };
}

function rotationPhotos(product: ProductDocument) {
  const photos = storefrontRotationPhotosSchema.safeParse(Object.fromEntries(
    (product.views ?? [])
      .filter((view) => view.validationStatus === "valid")
      .map((view) => [view.type, assetUrl(view.assetId)]),
  ));
  return photos.success ? photos.data : undefined;
}

export function storefrontProductResponse(
  product: ProductDocument,
  categories = defaultStorefrontCategories,
  collectionOptions = storefrontCollectionOptions(),
) {
  const categoryIds = activeProductCategories(product, categories);
  const category = categoryIds[0];
  const validDimensions =
    product.widthCm > 0 &&
    product.heightCm > 0 &&
    (product.objectType !== "rug" || product.depthCm > 0);
  return storefrontProductSchema.parse({
    ...productResponse(product),
    collection: storefrontCollectionLabel(product, collectionOptions),
    stagedPhotoUrl: assetUrl(product.stagedAssetId),
    animationUrl: assetUrl(product.animationAssetId),
    rotationPhotos: rotationPhotos(product),
    storefrontCategory: category,
    storefrontCategories: categoryIds,
    storefrontCategoryLabel: storefrontCategoryLabel(category, categories),
    visualizationAvailable: Boolean(
      product.cutoutAssetId &&
      cutoutTrust(product.cutout).trusted &&
      (!product.productPreparation ||
        productPreparationStatus(product).status === "ready") &&
      !product.visualizationBlockedReason?.trim() &&
      validDimensions &&
      (product.stock == null || product.stock > 0),
    ),
  });
}

export function activeProductCategories(
  product: Pick<ProductDocument, "name" | "objectType" | "storefrontCategory" | "storefrontCategories">,
  categories: typeof defaultStorefrontCategories,
) {
  return resolveStorefrontCategories({
    ...product,
    storefrontCategories: product.storefrontCategories?.length ? product.storefrontCategories : undefined,
  }).filter((id) => categories.some((category) => category.id === id));
}

export function storefrontCollectionOptions(
  options: OrganizationDocument["storefrontCollections"] = [],
  products: Pick<ProductDocument, "collection" | "storefrontCollectionId">[] = [],
) {
  const managed = new Map(options.map((option) => [option.id, option]));
  const legacy = new Map<string, (typeof options)[number]>();
  for (const product of products) {
    const id = resolveStorefrontCollectionId(product);
    if (!id || managed.has(id)) continue;
    const label = storefrontCollectionLabel(product);
    const current = legacy.get(id);
    if (label && (!current || label < current.label)) legacy.set(id, { id, label });
  }
  return new Map([...legacy, ...managed]);
}

export function storefrontVisualization() {
  if (serverConfig.storefrontVisualizationPaused) {
    return { available: false, reason: "La visualisation est en pause." };
  }
  const available =
    process.env.STOREFRONT_VISUALIZATION_ENABLED !== "false" &&
    (serverConfig.aiMockMode
      ? process.env.NODE_ENV !== "production"
      : Boolean(serverConfig.openaiApiKey) && Boolean(serverConfig.openAIImageEnabled));
  return available
    ? { available }
    : { available, reason: "La visualisation est momentanément indisponible." };
}

export async function storefrontOrganization(db: Db) {
  // Browsing a store must never create an organization, seed products or refill credits.
  return collections(db).organizations.findOne({
    slug: serverConfig.adminOrganizationSlug,
  });
}

export async function getStorefrontCatalog(db: Db): Promise<StorefrontCatalog> {
  const organization = await storefrontOrganization(db);
  const products = organization
    ? await listStorefrontProducts(db, organization)
    : [];
  const categories = storefrontCategories(
    organization?.storefrontCategories,
    organization?.storefrontCategoryOrder?.ids,
  );
  const collectionOptions = storefrontCollectionOptions(organization?.storefrontCollections, products);
  return {
    store: { name: storeIdentity.name },
    categories,
    products: products.map((product) =>
      storefrontProductResponse(product, categories, collectionOptions),
    ),
    visualization: storefrontVisualization(),
  };
}

export async function listStorefrontProducts(
  db: Db,
  organization: OrganizationDocument,
): Promise<ProductDocument[]> {
  const products = await collections(db)
    .products.find(storefrontProductFilter(organization.id))
    .sort({ createdAt: -1, id: 1 })
    .toArray();
  return orderStorefrontItems(products, organization.storefrontProductOrder?.ids);
}

export async function readStorefrontProductOrder(
  db: Db,
  organization: OrganizationDocument,
) {
  const categories = storefrontCategories(
    organization.storefrontCategories,
    organization.storefrontCategoryOrder?.ids,
  );
  const counts = new Map<string, number>();
  const collectionOptions = storefrontCollectionOptions(organization.storefrontCollections);
  const products = (await listStorefrontProducts(db, organization)).map((product) => {
    const categoryIds = activeProductCategories(product, categories);
    for (const id of categoryIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    const original = assetUrl(product.assetId);
    const cutout = assetUrl(product.cutoutAssetId);
    return {
      id: product.id,
      name: product.name,
      collection: storefrontCollectionLabel(product, collectionOptions),
      categoryLabel: categoryIds.map((id) => storefrontCategoryLabel(id, categories)).join(", "),
      assetUrl: original,
      cutoutUrl: cutout,
      photoUrl: original ?? cutout,
      priceCents: product.priceCents ?? null,
      currency: product.currency ?? "TND",
      stock: product.stock ?? null,
    };
  });
  return {
    revision: organization.storefrontProductOrder?.revision ?? 0,
    products,
    categoryRevision: organization.storefrontCategoryOrder?.revision ?? 0,
    categories: categories.map((category) => ({
      ...category,
      productCount: counts.get(category.id) ?? 0,
    })),
  };
}

export function assertStorefrontOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (
    (origin && !isSameOriginRequest(request)) ||
    request.headers.get("sec-fetch-site") === "cross-site"
  ) {
    throw new AuthError("Origine de la demande non autorisée", 403);
  }
}

/** A signed storefront token only grants the routes needed for its own photos and renders. */
export function assertStorefrontRoute(request: Request, path: string[]) {
  const method = request.method;
  const [resource, id, action] = path;
  const allowed =
    (resource === "render-capabilities" &&
      path.length === 1 &&
      method === "GET") ||
    (resource === "scenes" &&
      ((path.length === 1 && method === "POST") ||
        (path.length === 2 &&
          Boolean(id) &&
          ["GET", "DELETE"].includes(method)))) ||
    (resource === "renders" &&
      ((path.length === 2 && id === "final" && method === "POST") ||
        (path.length === 2 &&
          Boolean(id) &&
          ["GET", "DELETE"].includes(method)) ||
        (path.length === 3 &&
          ["cancel", "retry"].includes(action ?? "") &&
          method === "POST")));
  if (!allowed)
    throw new AuthError("Action non disponible dans la boutique", 403);
  if (!["GET", "HEAD"].includes(method)) assertStorefrontOrigin(request);
}

/** Rebuild the request from current catalogue data, including during a retry. */
export async function normalizeStorefrontRender(
  db: Db,
  tenant: Tenant,
  input: RenderInput,
): Promise<RenderInput> {
  if (!tenant.storefront) return input;
  if (!storefrontVisualization().available)
    throw new AuthError(
      "La visualisation est momentanément indisponible.",
      503,
    );
  if (input.engine === "spatial" || input.workflow !== "simple_point") {
    throw new AuthError(
      "Ce mode de visualisation n’est pas ouvert dans la boutique.",
      403,
    );
  }
  const objects = input.simplePlacements;
  if (
    !objects ||
    objects.length < 1 ||
    objects.length > 3 ||
    objects[0]?.productId !== input.placement.productId
  ) {
    throw new ApiInputError(
      "Choisissez entre un et trois articles à visualiser.",
    );
  }
  const organization = await storefrontOrganization(db);
  if (organization?.id !== tenant.organizationId)
    throw new AuthError(
      "La session boutique a expiré. Rechargez la page.",
      403,
    );
  const ids = [...new Set(objects.map((item) => item.productId))];
  const products = await collections(db)
    .products.find({
      ...storefrontProductFilter(tenant.organizationId),
      id: { $in: ids },
    })
    .toArray();
  const manual = objects.some(item => item.manualPlacement !== undefined);
  if (manual && (objects.some(item => !item.manualPlacement) || input.scaleReference))
    throw new ApiInputError("Chaque article doit avoir sa sélection manuelle, sans référence de mesure.");
  const manualScene = manual ? await collections(db).scenes.findOne({
    id: input.placement.sceneId, organizationId: tenant.organizationId, publicSessionId: tenant.publicSessionId,
    status: { $ne: "deleted" }, expiresAt: { $gt: new Date() },
  }) : null;
  if (manual && !manualScene)
    throw new AuthError("Votre photo n’est plus disponible. Envoyez-la à nouveau.", 403);
  const manualSource = manualScene ? await readAsset(db, manualScene.assetId) : null;
  if (manual && !manualSource)
    throw new ApiInputError("Votre photo n’est plus disponible. Envoyez-la à nouveau.");
  const manualFrame = manualSource ? (await sharp(manualSource.buffer).metadata()).autoOrient : undefined;
  const simplePlacements = objects.map((item) => {
    const product = products.find((p) => p.id === item.productId);
    if (!product)
      throw new AuthError(
        "Un article n’est plus disponible au catalogue.",
        409,
      );
    const dto = storefrontProductResponse(product);
    if (!dto.visualizationAvailable)
      throw new AuthError(
        `La visualisation de ${product.name} est indisponible.`,
        409,
      );
    if (
      product.stock != null &&
      objects.filter((other) => other.productId === item.productId).length >
        product.stock
    ) {
      throw new AuthError(
        `Le stock de ${product.name} est insuffisant pour cette sélection.`,
        409,
      );
    }
    const kind = productPlacementKind(dto);
    let manualPlacement;
    if (item.manualPlacement) {
      const parsed = manualPlacementSchema.safeParse(item.manualPlacement);
      if (!parsed.success || (kind === "standing" ? Boolean(parsed.data.plane) : !parsed.data.plane))
        throw new ApiInputError("Choisissez une boîte pour l’objet debout ou les quatre coins du plan pour le tapis et l’objet mural.");
      manualPlacement = fitManualProductBox(parsed.data, product.cutout!.widthPx / product.cutout!.heightPx,
        manualFrame!.width, manualFrame!.height, kind);
    }
    const point = manualPlacement ? manualPlacementAnchor(manualPlacement, kind) : item.placementPoint;
    if (
      !point ||
      ![point.x, point.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
    )
      throw new ApiInputError("Emplacement invalide.");
    return {
      productId: product.id,
      placementPoint: point,
      dimensionPair: productDimensionPair(dto),
      placementKind: kind,
      ...(manualPlacement ? { manualPlacement } : {}),
      ...(item.visualWidthNormalized !== undefined ? { visualWidthNormalized: item.visualWidthNormalized } : {}),
    };
  });
  let referenceScale:
    ReturnType<typeof computeStorefrontReferenceScale> | undefined;
  if (input.scaleReference !== undefined) {
    // Scope before reading bytes: a measurement must never expose another photo.
    const scene = await collections(db).scenes.findOne({
      id: input.placement.sceneId,
      organizationId: tenant.organizationId,
      publicSessionId: tenant.publicSessionId,
      status: { $ne: "deleted" },
      expiresAt: { $gt: new Date() },
    });
    if (!scene)
      throw new AuthError(
        "Votre photo n’est plus disponible. Envoyez-la à nouveau.",
        403,
      );
    const source = await readAsset(db, scene.assetId);
    if (!source)
      throw new ApiInputError(
        "Votre photo n’est plus disponible. Envoyez-la à nouveau.",
      );
    try {
      const metadata = await sharp(source.buffer).metadata();
      referenceScale = computeStorefrontReferenceScale(
        input.scaleReference,
        metadata.autoOrient.width,
        metadata.autoOrient.height,
        simplePlacements.map((item) => item.placementPoint),
      );
    } catch (reason) {
      throw new ApiInputError(
        reason instanceof Error
          ? reason.message
          : "La référence de hauteur est invalide.",
      );
    }
  }
  if (!serverConfig.aiMockMode) {
    // Refuse before admission when the shop cannot reserve a render. The
    // worker still reserves transactionally to cover concurrent requests;
    // this read neither replenishes nor consumes the merchant's wallet.
    const funded = await collections(db).wallets.findOne({
      organizationId: tenant.organizationId,
      balance: { $gte: 1 },
    });
    if (!funded)
      throw new AuthError(STOREFRONT_BUDGET_UNAVAILABLE_MESSAGE, 503);
  }
  const first = simplePlacements[0]!;
  return {
    engine: "legacy",
    workflow: "simple_point",
    mode: "insert",
    outputQuality: "final",
    preserveBackground: true,
    idempotencyKey: input.idempotencyKey,
    ...(referenceScale ? { scaleReference: referenceScale.reference } : {}),
    ...(input.replaceExisting === true ? { replaceExisting: true } : {}),
    ...(input.replacementRegion ? { replacementRegion: input.replacementRegion } : {}),
    simplePlacements: simplePlacements.map((item) => ({
      ...item,
      ...(referenceScale ? { pixelsPerCm: referenceScale.pixelsPerCm } : {}),
    })),
    placementPoint: first.placementPoint,
    placement: {
      sceneId: input.placement.sceneId,
      productId: first.productId,
      xNormalized: first.placementPoint.x,
      yNormalized: first.placementPoint.y,
    },
  };
}
