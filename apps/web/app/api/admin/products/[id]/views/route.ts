import type { Db, Filter } from "mongodb";
import { z } from "zod";

import { PRODUCT_MEDIA_MAX_BYTES } from "@/lib/product-media";
import {
  AdminProductError,
  adminProductResponse,
  archiveExpiry,
  findProduct,
  syncProductAssetVisibility,
} from "@/lib/server/admin-products";
import { withAdmin } from "@/lib/server/admin-route";
import {
  ApiInputError,
  deleteAsset,
  storeUploadedPhoto,
} from "@/lib/server/assets";
import { collections } from "@/lib/server/mongodb";
import { storeUploadedProductGif } from "@/lib/server/product-media";
import { productAssetVisibility } from "@/lib/server/product-visibility";
import type { AssetDocument, ProductDocument } from "@/lib/server/types";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const viewTypeSchema = z.enum([
  "top",
  "front",
  "three_quarter",
  "side",
  "back",
  "detail",
  "staged",
  "animation",
]);

type ViewType = z.infer<typeof viewTypeSchema>;
const galleryAssetFields = {
  staged: "stagedAssetId",
  animation: "animationAssetId",
} as const;
type GalleryView = keyof typeof galleryAssetFields;
type GalleryAssetField = (typeof galleryAssetFields)[GalleryView];

function isGalleryView(viewType: ViewType): viewType is GalleryView {
  return Object.hasOwn(galleryAssetFields, viewType);
}

/** Include the full view inventory: two uploads may finish in the same millisecond. */
function mutationFilter(product: ProductDocument): Filter<ProductDocument> {
  return {
    id: product.id,
    organizationId: product.organizationId,
    updatedAt: product.updatedAt,
    status: product.status,
    assetId: product.assetId ?? { $exists: false },
    cutoutAssetId: product.cutoutAssetId ?? { $exists: false },
    stagedAssetId: product.stagedAssetId ?? { $exists: false },
    animationAssetId: product.animationAssetId ?? { $exists: false },
    views: product.views ? { $eq: product.views } : { $exists: false },
    productPreparation: product.productPreparation
      ? { $eq: product.productPreparation }
      : { $exists: false },
  };
}

function nextUpdatedAt(product: ProductDocument): Date {
  return new Date(Math.max(Date.now(), product.updatedAt.getTime() + 1));
}

/** Retired source photos may still be required by an already admitted render. */
async function retireAssets(
  db: Db,
  organizationId: string,
  ids: Array<string | undefined>,
  galleryOnly: boolean,
) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length)
    await collections(db).assets.updateMany(
      { organizationId, id: { $in: unique } },
      {
        $set: { visibility: "private" },
        ...(galleryOnly ? { $min: { expiresAt: archiveExpiry() } } : {}),
      },
    );
}

function changedProduct(): AdminProductError {
  return new AdminProductError(
    "La fiche a changé pendant la modification des médias. Rechargez-la puis réessayez.",
    409,
  );
}

export async function POST(
  request: Request,
  context: Context,
): Promise<Response> {
  const { id } = await context.params;
  return withAdmin(request, async ({ db, organization }) => {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiInputError("Fichier requis");
    const viewType = viewTypeSchema.parse(form.get("viewType") ?? "front");
    const product = await findProduct(db, organization.id, id);
    if (product.status === "archived")
      throw new AdminProductError(
        "Restaurez le produit avant de modifier ses médias.",
        409,
      );

    const gif =
      viewType === "animation" ||
      (viewType === "staged" &&
        (file.type === "image/gif" ||
          file.name.toLowerCase().endsWith(".gif")));
    if (gif && file.size > PRODUCT_MEDIA_MAX_BYTES) {
      throw new ApiInputError(
        `Le GIF dépasse la limite de ${PRODUCT_MEDIA_MAX_BYTES / 1_000_000} Mo.`,
      );
    }
    const source = {
      organizationId: organization.id,
      visibility: productAssetVisibility({ ...product, status: "processing" }),
      buffer: Buffer.from(await file.arrayBuffer()),
      ...(product.expiresAt ? { expiresAt: product.expiresAt } : {}),
    };
    let asset: AssetDocument;
    let mediaUpdate: Pick<ProductDocument, GalleryAssetField | "views">;
    let previousAssetId: string | undefined;
    if (isGalleryView(viewType)) {
      const field = galleryAssetFields[viewType];
      const input = { ...source, kind: "product_view" as const };
      asset = gif
        ? await storeUploadedProductGif(db, input)
        : (await storeUploadedPhoto(db, { ...input, contentType: file.type }))
            .asset;
      mediaUpdate = { [field]: asset.id };
      previousAssetId = product[field];
    } else {
      const photo = await storeUploadedPhoto(db, {
        ...source,
        kind: viewType === "front" ? "product" : "product_view",
        contentType: file.type,
      });
      asset = photo.asset;
      const currentViews = product.views ?? [];
      const previous = currentViews.find((view) => view.type === viewType);
      previousAssetId = previous?.assetId;
      mediaUpdate = {
        views: [
          ...currentViews.filter((view) => view.type !== viewType),
          {
            id: previous?.id ?? crypto.randomUUID(),
            assetId: asset.id,
            type: viewType,
            widthPx: photo.width,
            heightPx: photo.height,
            validationStatus: "valid",
            createdAt: previous?.createdAt ?? new Date(),
          },
        ],
      };
    }
    let discardUpload = false;
    try {
      const updatedAt = nextUpdatedAt(product);
      const result = await collections(db).products.updateOne(
        mutationFilter(product),
        {
          $set: {
            ...mediaUpdate,
            updatedAt,
            ...(viewType === "front"
              ? { assetId: asset.id, status: "processing" as const }
              : {}),
          },
          // A new front photo invalidates the cutout made from the old one.
          // Keeping it left the product describing one photo and rendering
          // another — the identity hole PRO-008 closes, reached from the back
          // office rather than from /prepare.
          ...(viewType === "front"
            ? {
                $unset: {
                  cutoutAssetId: "",
                  cutout: "",
                  productPreparation: "",
                  spatialPreparation: "",
                },
              }
            : {}),
        },
      );
      if (!result.matchedCount) {
        discardUpload = true;
        throw changedProduct();
      }
      await retireAssets(
        db,
        organization.id,
        [
          previousAssetId,
          ...(viewType === "front"
            ? [product.assetId, product.cutoutAssetId]
            : []),
        ],
        viewType === "animation",
      );
      const updated = await findProduct(db, organization.id, id);
      await syncProductAssetVisibility(db, updated);
      return Response.json(adminProductResponse(updated), { status: 201 });
    } catch (reason) {
      // Delete only after a definite CAS conflict. A database error may hide a
      // successful commit, so deleting its upload would break the attached view.
      if (discardUpload) await deleteAsset(db, asset.id).catch(() => undefined);
      throw reason;
    }
  });
}

export async function DELETE(
  request: Request,
  context: Context,
): Promise<Response> {
  const { id } = await context.params;
  return withAdmin(request, async ({ db, organization }) => {
    const viewType = viewTypeSchema.parse(
      new URL(request.url).searchParams.get("type") ?? "",
    );
    const product = await findProduct(db, organization.id, id);
    if (product.status === "archived")
      throw new AdminProductError(
        "Restaurez le produit avant de modifier ses médias.",
        409,
      );
    const galleryField = isGalleryView(viewType)
      ? galleryAssetFields[viewType]
      : undefined;
    const view = (product.views ?? []).find((item) => item.type === viewType);
    const assetId = galleryField ? product[galleryField] : view?.assetId;
    if (!assetId) throw new AdminProductError("Cette vue n’existe pas", 404);

    const views = (product.views ?? []).filter(
      (item) => item.type !== viewType,
    );
    const result = await collections(db).products.updateOne(
      mutationFilter(product),
      {
        $set: {
          ...(galleryField ? {} : { views }),
          updatedAt: nextUpdatedAt(product),
          ...(viewType === "front" ? { status: "draft" as const } : {}),
        },
        // The measurements describe an image that no longer exists.
        ...(galleryField
          ? { $unset: { [galleryField]: "" } }
          : viewType === "front"
            ? {
                $unset: {
                  assetId: "",
                  cutoutAssetId: "",
                  cutout: "",
                  productPreparation: "",
                  spatialPreparation: "",
                },
              }
            : {}),
      },
    );
    if (!result.matchedCount) throw changedProduct();
    await retireAssets(
      db,
      organization.id,
      [
        assetId,
        ...(viewType === "front"
          ? [product.assetId, product.cutoutAssetId]
          : []),
      ],
      viewType === "animation",
    );
    const updated = await findProduct(db, organization.id, id);
    await syncProductAssetVisibility(db, updated);
    return Response.json(adminProductResponse(updated));
  });
}
