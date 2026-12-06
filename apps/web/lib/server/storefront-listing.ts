import "server-only";
import type { Db } from "mongodb";
import { plainProductDescription } from "../product-description";
import { replaceLegacyStoreName } from "../site";
import { storefrontCategories } from "../storefront-categories";
import {
  storefrontPageSize,
  type StorefrontListing,
  type StorefrontListingQuery,
} from "../storefront-listing";
import { orderStorefrontItems } from "../storefront-order";
import { collections } from "./mongodb";
import {
  activeProductCategories,
  storefrontCollectionOptions,
  storefrontOrganization,
  storefrontProductFilter,
  storefrontProductResponse,
  storefrontVisualization,
} from "./storefront";
import { storefrontCollectionLabel } from "./storefront-collections";
import type { ProductDocument } from "./types";

const listingFields = {
  id: 1,
  name: 1,
  objectType: 1,
  storefrontCategory: 1,
  storefrontCategories: 1,
  collection: 1,
  storefrontCollectionId: 1,
  priceCents: 1,
} as const;

type ListingProduct = Pick<
  ProductDocument,
  keyof typeof listingFields | "description" | "material" | "brand" | "tags"
>;

function normalizedSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export async function getStorefrontListing(
  db: Db,
  query: StorefrontListingQuery,
): Promise<StorefrontListing> {
  const organization = await storefrontOrganization(db);
  const categories = storefrontCategories(
    organization?.storefrontCategories,
    organization?.storefrontCategoryOrder?.ids,
  );
  const visualizationAvailable = storefrontVisualization().available;
  const filter = organization && storefrontProductFilter(organization.id);
  const products = collections(db).products;
  const search = normalizedSearch(query.search.trim());

  // Resolve legacy classification, French text matching and custom order with
  // their usual rules before fetching the records for the current page.
  const summaries = filter
    ? await products
        .find(filter)
        .sort({ createdAt: -1, id: 1 })
        .project<ListingProduct>({
          _id: 0,
          ...listingFields,
          ...(search ? { description: 1, material: 1, brand: 1, tags: 1 } : {}),
        })
        .toArray()
    : [];
  const collectionOptions = storefrontCollectionOptions(
    organization?.storefrontCollections,
    summaries,
  );
  const categoryNames = new Map(categories.map(({ id, label }) => [id, label]));
  const category = categoryNames.has(query.category) ? query.category : "";
  const usedCategories = new Set<string>();
  const usedCollections = new Set<string>();
  const matching = summaries.filter((product) => {
    const categoryIds = activeProductCategories(product, categories);
    const collection = storefrontCollectionLabel(product, collectionOptions);
    for (const id of categoryIds) usedCategories.add(id);
    if (collection) usedCollections.add(collection);
    if (category && !categoryIds.includes(category)) return false;
    if (query.collection && collection !== query.collection) return false;
    return (
      !search ||
      normalizedSearch(
        [
          product.name,
          plainProductDescription(
            replaceLegacyStoreName(product.description ?? ""),
          ),
          product.material,
          replaceLegacyStoreName(product.brand ?? ""),
          collection,
          ...categoryIds.map((id) => categoryNames.get(id)),
          ...(product.tags ?? []),
        ].join(" "),
      ).includes(search)
    );
  });

  // Selection order also breaks ties between equally priced or named items.
  const ordered = orderStorefrontItems(
    matching,
    organization?.storefrontProductOrder?.ids,
  );
  if (query.sort === "price-up") {
    ordered.sort(
      (a, b) => (a.priceCents ?? Infinity) - (b.priceCents ?? Infinity),
    );
  } else if (query.sort === "price-down") {
    ordered.sort(
      (a, b) => (b.priceCents ?? -Infinity) - (a.priceCents ?? -Infinity),
    );
  } else if (query.sort === "name") {
    ordered.sort((a, b) => a.name.localeCompare(b.name, "fr"));
  }
  const start = (query.page - 1) * storefrontPageSize;
  const ids = ordered
    .slice(start, start + storefrontPageSize)
    .map(({ id }) => id);
  const pageProducts =
    filter && ids.length
      ? await products.find({ ...filter, id: { $in: ids } }).toArray()
      : [];

  return {
    products: orderStorefrontItems(pageProducts, ids).map((product) =>
      storefrontProductResponse(product, categories, collectionOptions),
    ),
    categories,
    categoryLinks: categories.filter(({ id }) => usedCategories.has(id)),
    collections: [...usedCollections].sort((a, b) => a.localeCompare(b, "fr")),
    visualizationAvailable,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(matching.length / storefrontPageSize)),
    total: matching.length,
    catalogSize: summaries.length,
  };
}
