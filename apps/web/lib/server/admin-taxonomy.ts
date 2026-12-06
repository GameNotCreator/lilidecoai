import "server-only";
import type { Db } from "mongodb";
import {
  managedStorefrontCategories,
  storefrontCategories,
  storefrontCategoryId,
  storefrontCategoryOptionSchema,
  type StorefrontTaxonomyOption,
} from "../storefront-categories";
import { replaceLegacyStoreName } from "../site";
import { AdminProductError } from "./admin-product-error";
import { collections } from "./mongodb";
import {
  legacyStorefrontCollections,
  resolveStorefrontCollectionId,
  storefrontCollectionId,
} from "./storefront-collections";
import type { OrganizationDocument, ProductDocument } from "./types";

export function assertStorefrontCategory(
  organization: OrganizationDocument,
  category: string | null | undefined,
  previous: readonly string[] = [],
) {
  if (!category || previous.includes(category)) return;
  if (
    !storefrontCategories(organization.storefrontCategories).some(
      ({ id }) => id === category,
    )
  ) {
    throw new AdminProductError(
      "Cette catégorie n’existe pas dans le catalogue.",
    );
  }
}

export async function adminTaxonomy(
  db: Db,
  organization: OrganizationDocument,
) {
  const managedCollections = organization.storefrontCollections ?? [];
  const legacyCollections = await legacyStorefrontCollections(
    db,
    organization.id,
    managedCollections.map(({ id }) => id),
  );
  const byId = new Map<string, StorefrontTaxonomyOption>();
  for (const value of legacyCollections) {
    const label = replaceLegacyStoreName(value).trim();
    const id = storefrontCollectionId(label);
    if (!byId.has(id)) byId.set(id, { id, label });
  }
  for (const option of managedCollections) byId.set(option.id, option);
  return {
    categories: managedStorefrontCategories(
      organization.storefrontCategories,
      organization.storefrontCategoryOrder?.ids,
    ),
    collections: [...byId.values()].sort((a, b) =>
      a.label.localeCompare(b.label, "fr"),
    ),
  };
}

export async function validateProductTaxonomy(
  db: Db,
  organization: OrganizationDocument,
  input: {
    storefrontCategory?: string | null;
    storefrontCategories?: string[];
    storefrontCollectionId?: string | null;
    collection?: string;
  },
  product?: ProductDocument,
) {
  const previous = product
    ? (product.storefrontCategories ??
      (product.storefrontCategory ? [product.storefrontCategory] : []))
    : [];
  for (const id of input.storefrontCategories ?? [input.storefrontCategory]) {
    assertStorefrontCategory(organization, id, previous);
  }
  const collectionId = input.storefrontCollectionId;
  if (collectionId === undefined) return input;
  if (collectionId === null) {
    input.collection = "";
    return input;
  }
  const option =
    organization.storefrontCollections?.find(({ id }) => id === collectionId) ??
    (await adminTaxonomy(db, organization)).collections.find(
      ({ id }) => id === collectionId,
    );
  const existing =
    product && resolveStorefrontCollectionId(product) === collectionId;
  if (!option || (option.archived && !existing)) {
    throw new AdminProductError(
      "Cette collection n’est plus disponible dans le catalogue.",
    );
  }
  input.collection = option.label;
  return input;
}

export async function addStorefrontCategory(
  db: Db,
  organization: OrganizationDocument,
  label: string,
) {
  const result = await editTaxonomy(db, organization, "categories", { label });
  return {
    category: result.option,
    categories: result.taxonomy.categories.filter(({ archived }) => !archived),
  };
}

export async function editTaxonomy(
  db: Db,
  organization: OrganizationDocument,
  kind: "categories" | "collections",
  change: { id?: string; label?: string; archived?: boolean },
) {
  const listing = await adminTaxonomy(db, organization);
  const options = listing[kind];
  const category = kind === "categories";
  const existing = options.find(({ id }) => id === change.id);
  if (change.id && !existing) {
    throw new AdminProductError(
      category ? "Catégorie introuvable." : "Collection introuvable.",
      404,
    );
  }

  const label = change.label ?? existing?.label ?? "";
  const nameId = category
    ? storefrontCategoryId(label)
    : storefrontCollectionId(label);
  const id = existing?.id ?? nameId;
  if (
    change.label !== undefined &&
    !storefrontCategoryOptionSchema.safeParse({ id: nameId, label }).success
  ) {
    throw new AdminProductError(
      "Indiquez un nom valide contenant au moins deux caractères.",
    );
  }
  const labelId = category ? storefrontCategoryId : storefrontCollectionId;
  if (
    change.label !== undefined &&
    options.some(
      (entry) =>
        entry.id !== existing?.id &&
        (entry.id === id || labelId(entry.label) === nameId),
    )
  ) {
    throw new AdminProductError(
      category
        ? "Une catégorie porte déjà ce nom."
        : "Une collection porte déjà ce nom.",
      409,
    );
  }
  const archived = change.archived ?? existing?.archived;
  const option: StorefrontTaxonomyOption = {
    id,
    label,
    ...(archived ? { archived } : {}),
  };
  const field = category ? "storefrontCategories" : "storefrontCollections";
  const stored = organization[field];
  const next = stored?.some((entry) => entry.id === id)
    ? stored.map((entry) => (entry.id === id ? option : entry))
    : [...(stored ?? []), option];
  const updated = await collections(db).organizations.findOneAndUpdate(
    { id: organization.id, [field]: stored ?? { $exists: false } },
    { $set: { [field]: next } },
    { returnDocument: "after" },
  );
  if (!updated) {
    throw new AdminProductError(
      "Le catalogue a changé. Réessayez après avoir rechargé la page.",
      409,
    );
  }
  return { option, taxonomy: await adminTaxonomy(db, updated) };
}
