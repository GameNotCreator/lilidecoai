import "server-only";
import { createHash } from "node:crypto";
import type { Db } from "mongodb";
import { replaceLegacyStoreName } from "../site";
import type { StorefrontTaxonomyOption } from "../storefront-categories";
import type { ProductDocument } from "./types";
import { collections } from "./mongodb";

type CollectionProduct = Pick<
  ProductDocument,
  "collection" | "storefrontCollectionId"
>;

export function storefrontCollectionId(label: string) {
  const key = replaceLegacyStoreName(label)
    .trim()
    .normalize("NFC")
    .toLowerCase();
  return `collection-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

export function resolveStorefrontCollectionId(product: CollectionProduct) {
  if (product.storefrontCollectionId !== undefined)
    return product.storefrontCollectionId;
  return product.collection?.trim()
    ? storefrontCollectionId(product.collection)
    : null;
}

export function storefrontCollectionLabel(
  product: CollectionProduct,
  options?: ReadonlyMap<string, StorefrontTaxonomyOption>,
) {
  const id = resolveStorefrontCollectionId(product);
  if (!id) return "";
  const option = options?.get(id);
  return option
    ? option.archived
      ? ""
      : option.label
    : replaceLegacyStoreName(product.collection ?? "").trim();
}

export async function legacyStorefrontCollections(
  db: Db,
  organizationId: string,
  managedIds: readonly string[],
) {
  const values = await collections(db)
    .products.aggregate<{ _id: unknown }>([
      {
        $match: {
          organizationId,
          collection: { $type: "string", $ne: "" },
          storefrontCollectionId: { $nin: managedIds },
        },
      },
      { $group: { _id: "$collection" } },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  return values.flatMap(({ _id }) =>
    typeof _id === "string" && _id.trim() ? [_id] : [],
  );
}
