import {
  adminProductResponse,
  createProduct,
  listProducts,
  listQuerySchema,
} from "@/lib/server/admin-products";
import { adminProductDraftSchema } from "@/lib/server/admin-product-schema";
import { jsonBody, withAdmin } from "@/lib/server/admin-route";
import { validateProductTaxonomy } from "@/lib/server/admin-taxonomy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, async ({ db, organization }) => {
    const params = new URL(request.url).searchParams;
    const query = listQuerySchema.parse(Object.fromEntries(params.entries()));
    return Response.json(await listProducts(db, organization.id, query, organization.storefrontCollections));
  });
}

export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, async ({ db, organization }) => {
    const input = adminProductDraftSchema.parse(await jsonBody(request));
    await validateProductTaxonomy(db, organization, input);
    const product = await createProduct(db, organization.id, input);
    return Response.json(adminProductResponse(product), { status: 201 });
  });
}
