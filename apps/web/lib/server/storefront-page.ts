import "server-only";
import { cache } from "react";
import { storefrontCategories } from "../storefront-categories";
import { collections, database } from "./mongodb";
import { getStorefrontListing } from "./storefront-listing";
import {
  getStorefrontCatalog,
  storefrontCollectionOptions,
  storefrontOrganization,
  storefrontProductFilter,
  storefrontProductResponse,
  storefrontVisualization,
} from "./storefront";

// React cache only deduplicates within a request. Publication changes remain live.
export const readStorefrontPage = cache(async () =>
  getStorefrontCatalog(await database()),
);

export const readStorefrontCategoryPage = cache(async (id: string, page: number) => {
  const listing = await getStorefrontListing(await database(), {
    category: id,
    page,
    search: "",
    collection: "",
    sort: "selection",
  });
  const category = listing.categories.find((entry) => entry.id === id);
  if (!category) return null;
  return { ...listing, category };
});

export const readStorefrontProductPage = cache(async (id: string) => {
  const db = await database();
  const organization = await storefrontOrganization(db);
  if (!organization) return null;

  const product = await collections(db).products.findOne({
    ...storefrontProductFilter(organization.id),
    id,
  });
  const categories = storefrontCategories(organization.storefrontCategories);
  return product
    ? {
        product: storefrontProductResponse(
          product,
          categories,
          storefrontCollectionOptions(organization.storefrontCollections),
        ),
        categories,
        available: storefrontVisualization().available,
      }
    : null;
});
