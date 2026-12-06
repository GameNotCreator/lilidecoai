import { z } from "zod";
import { jsonBody, withAdmin } from "@/lib/server/admin-route";
import { adminTaxonomy, editTaxonomy } from "@/lib/server/admin-taxonomy";
import {
  storefrontCategoryLabelSchema,
  storefrontCategorySchema,
} from "@/lib/storefront-categories";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const kindSchema = z.enum(["categories", "collections"]);
const createSchema = z.strictObject({
  kind: kindSchema,
  label: storefrontCategoryLabelSchema,
});
const updateSchema = z
  .strictObject({
    kind: kindSchema,
    id: storefrontCategorySchema,
    label: storefrontCategoryLabelSchema.optional(),
    archived: z.boolean().optional(),
  })
  .refine(
    ({ label, archived }) => label !== undefined || archived !== undefined,
  );

export function GET(request: Request) {
  return withAdmin(request, async ({ db, organization }) =>
    Response.json(await adminTaxonomy(db, organization), {
      headers: { "Cache-Control": "private, no-store" },
    }),
  );
}

export function POST(request: Request) {
  return withAdmin(request, async ({ db, organization }) => {
    const { kind, label } = createSchema.parse(await jsonBody(request));
    return Response.json(
      await editTaxonomy(db, organization, kind, { label }),
      { status: 201 },
    );
  });
}

export function PATCH(request: Request) {
  return withAdmin(request, async ({ db, organization }) => {
    const { kind, ...change } = updateSchema.parse(await jsonBody(request));
    return Response.json(await editTaxonomy(db, organization, kind, change));
  });
}
