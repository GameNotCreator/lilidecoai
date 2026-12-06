import type { StorefrontProduct } from "./storefront";
import {
  storefrontCategorySchema,
  type StorefrontCategoryOption,
} from "./storefront-categories";

export const storefrontPageSize = 12;

const sorts = ["selection", "price-up", "price-down", "name"] as const;
type StorefrontSort = (typeof sorts)[number];

export type StorefrontListingQuery = {
  page: number;
  search: string;
  category: string;
  collection: string;
  sort: StorefrontSort;
};

export type StorefrontSearchParams = Record<
  string,
  string | string[] | undefined
>;

const campaignKeys = ["utm_source", "utm_medium"] as const;
export type StorefrontCampaign = Partial<
  Record<(typeof campaignKeys)[number], string>
>;

export function storefrontCampaign(params: StorefrontSearchParams) {
  const campaign: StorefrontCampaign = {};
  for (const key of campaignKeys) {
    const input = params[key];
    const value = (Array.isArray(input) ? input[0] : input)?.trim();
    if (value && value.length <= 128) campaign[key] = value;
  }
  return campaign;
}

export type StorefrontListing = {
  products: StorefrontProduct[];
  categories: StorefrontCategoryOption[];
  categoryLinks: StorefrontCategoryOption[];
  collections: string[];
  visualizationAvailable: boolean;
  page: number;
  pageCount: number;
  total: number;
  catalogSize: number;
};

export function storefrontPageNumber(value: StorefrontSearchParams["page"]) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return 1;
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function storefrontListingQuery(
  params: StorefrontSearchParams,
): StorefrontListingQuery {
  return {
    page: storefrontPageNumber(params.page),
    search: typeof params.q === "string" ? params.q.slice(0, 200) : "",
    category: storefrontCategorySchema.safeParse(params.categorie).data ?? "",
    collection:
      typeof params.collection === "string"
        ? params.collection.slice(0, 200)
        : "",
    sort: sorts.find((sort) => sort === params.tri) ?? "selection",
  };
}

export function storefrontListingHref(
  path: string,
  page: number,
  filters?: Omit<StorefrontListingQuery, "page">,
  campaign?: StorefrontCampaign,
) {
  const params = new URLSearchParams();
  if (filters?.search.trim()) params.set("q", filters.search);
  if (filters?.category) params.set("categorie", filters.category);
  if (filters?.collection) params.set("collection", filters.collection);
  if (filters?.sort && filters.sort !== "selection")
    params.set("tri", filters.sort);
  if (page > 1) params.set("page", String(page));
  for (const key of campaignKeys) {
    const value = campaign?.[key];
    if (value) params.set(key, value);
  }
  return params.size ? `${path}?${params.toString()}` : path;
}
