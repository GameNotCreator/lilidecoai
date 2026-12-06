import type { Metadata } from "next";
import { CatalogTaxonomy } from "@/components/admin/catalog-taxonomy";
import { requireAdminPage } from "@/lib/server/admin-auth";
import { resolveAdminOrganization } from "@/lib/server/admin-products";
import { adminTaxonomy } from "@/lib/server/admin-taxonomy";
import { database } from "@/lib/server/mongodb";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Catégories et collections" };

export default async function CatalogTaxonomyPage() {
  await requireAdminPage("/admin/produits/classement");
  const db = await database();
  const organization = await resolveAdminOrganization(db);
  return (
    <CatalogTaxonomy initialTaxonomy={await adminTaxonomy(db, organization)} />
  );
}
