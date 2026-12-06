import { MongoClient, ServerApiVersion, type Db } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  addStorefrontCategory,
  adminProductSchema,
  assertStorefrontCategory,
  createProduct,
  duplicateProduct,
  listProducts,
  listQuerySchema,
  productsToCsv,
  resolveAdminOrganization,
  setProductStatus,
  updateProduct,
} from "../lib/server/admin-products";
import { adminProductDraftSchema } from "../lib/server/admin-product-schema";
import { adminTaxonomy, editTaxonomy, validateProductTaxonomy } from "../lib/server/admin-taxonomy";
import { suggestGroqProductTags } from "../lib/server/groq-product-tags";
import { collections } from "../lib/server/mongodb";
import { getStorefrontCatalog } from "../lib/server/storefront";
import { populatedStorefrontCategories } from "../lib/storefront-categories";

let mongo: MongoMemoryServer;
let client: MongoClient;
let db: Db;

const productInput = {
  name: "Vase peint",
  material: "Céramique",
  placementType: "table",
  widthCm: 18,
  heightCm: 22,
  depthCm: 18,
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  client = await new MongoClient(mongo.getUri(), {
    serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
  }).connect();
  db = client.db("admin_catalogue_options");
}, 60_000);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await client?.close();
  await mongo?.stop();
});

it("stores incomplete dimensions and original photos in a draft without admitting incomplete published products", async () => {
  const organization = await resolveAdminOrganization(db);
  const sourcePhotoUrls = ["https://photos.example.test/front.webp", "https://photos.example.test/side.webp"];
  const draft = await createProduct(db, organization.id, adminProductDraftSchema.parse({
    ...productInput, sku: "DRAFT-MEASUREMENTS", widthCm: null, sourcePhotoUrls,
  }));
  expect(draft).toMatchObject({ status: "draft", widthCm: 0, imageSourceUrl: sourcePhotoUrls[0], sourcePhotoUrls });
  await expect(setProductStatus(db, { ...draft, assetId: "main-photo" }, "ready")).rejects.toThrow("dimensions");

  await collections(db).products.updateOne({ id: draft.id }, { $set: { status: "ready", widthCm: 18 } });
  await expect(updateProduct(db, draft, { widthCm: 0 })).rejects.toMatchObject({ status: 409 });
  expect(await collections(db).products.findOne({ id: draft.id })).toMatchObject({ status: "ready", widthCm: 18 });
  await collections(db).products.deleteOne({ id: draft.id });
});

it("keeps existing categories and adds one selectable category through concurrent writes", async () => {
  const organization = await resolveAdminOrganization(db);
  const original = await getStorefrontCatalog(db);
  const attempts = await Promise.allSettled([
    addStorefrontCategory(db, organization, "Céramiques peintes"),
    addStorefrontCategory(db, organization, "Céramiques peintes"),
  ]);
  expect(attempts.filter(({ status }) => status === "fulfilled")).toHaveLength(
    1,
  );
  expect(attempts.find(({ status }) => status === "rejected")).toMatchObject({
    reason: { status: 409 },
  });
  const updated = await resolveAdminOrganization(db);
  assertStorefrontCategory(updated, "ceramiques-peintes");
  expect(() => assertStorefrontCategory(updated, "introuvable")).toThrow(
    "n’existe pas",
  );
  const item = await createProduct(
    db,
    updated.id,
    adminProductSchema.parse({
      ...productInput,
      sku: "DEMO-PAINT",
      storefrontCategory: "ceramiques-peintes",
    }),
  );
  await collections(db).products.updateOne(
    { id: item.id },
    { $set: { status: "ready" } },
  );
  const published = await getStorefrontCatalog(db);
  expect(published.categories).toEqual([
    ...original.categories,
    { id: "ceramiques-peintes", label: "Céramiques peintes" },
  ]);
  expect(published.products.find(({ id }) => id === item.id)).toMatchObject({
    storefrontCategory: "ceramiques-peintes",
    storefrontCategoryLabel: "Céramiques peintes",
  });
});

it("allocates distinct SKUs concurrently, avoiding existing references and preserving manual values", async () => {
  const organization = await resolveAdminOrganization(db);
  const manual = await createProduct(
    db,
    organization.id,
    adminProductSchema.parse({
      ...productInput,
      sku: "bld-0001",
      variants: [{ label: "Petite", sku: "BLD-0002" }],
    }),
  );
  expect(manual.sku).toBe("bld-0001");
  const generated = await Promise.all(
    Array.from({ length: 4 }, () =>
      createProduct(
        db,
        organization.id,
        adminProductSchema.parse(productInput),
      ),
    ),
  );
  expect(generated.map(({ sku }) => sku).sort()).toEqual([
    "BLD-0003",
    "BLD-0004",
    "BLD-0005",
    "BLD-0006",
  ]);
  const source = generated[0]!;
  expect((await updateProduct(db, source, { name: "Vase sable" })).sku).toBe(
    source.sku,
  );
  expect((await duplicateProduct(db, source)).sku).toBe("BLD-0007");
});

it("resolves renamed legacy collections and retains selections when taxonomy is archived and restored", async () => {
  const database = client.db("admin_taxonomy_management");
  const organization = await resolveAdminOrganization(database);
  const product = await createProduct(database, organization.id, adminProductSchema.parse({
    ...productInput, collection: "Terre cuite", storefrontCategory: "vases-cache-pots",
  }));
  // Simulate a document saved before collections had IDs.
  await collections(database).products.updateOne({ id: product.id }, {
    $set: { status: "ready" }, $unset: { storefrontCollectionId: "" },
  });
  const legacy = (await adminTaxonomy(database, organization)).collections.find(
    ({ label }) => label === "Terre cuite",
  );
  expect(legacy).toBeDefined();
  await editTaxonomy(database, organization, "collections", { id: legacy!.id, label: "Terres du Sud" });
  await editTaxonomy(database, organization, "categories", { id: "vases-cache-pots", label: "Vases et pots" });

  const settings = await resolveAdminOrganization(database);
  const patch = await validateProductTaxonomy(database, settings, {
    storefrontCollectionId: legacy!.id,
    storefrontCategories: ["vases-cache-pots", "art-de-la-table", "coffrets-cadeaux"],
  }, product);
  expect((await getStorefrontCatalog(database)).products[0]?.collection).toBe("Terres du Sud");
  const found = await listProducts(
    database, organization.id, listQuerySchema.parse({ q: "Terres du Sud" }), settings.storefrontCollections,
  );
  expect(found.items.map(({ id }) => id)).toEqual([product.id]);
  expect(productsToCsv([product], settings.storefrontCollections)).toContain("Terres du Sud");
  await updateProduct(database, product, patch);
  expect((await adminTaxonomy(database, settings)).collections).toEqual([
    { id: legacy!.id, label: "Terres du Sud" },
  ]);
  const catalog = await getStorefrontCatalog(database);
  expect(catalog.products[0]).toMatchObject({
    storefrontCategory: "vases-cache-pots",
    storefrontCategoryLabel: "Vases et pots",
    storefrontCategories: ["vases-cache-pots", "art-de-la-table", "coffrets-cadeaux"],
    collection: "Terres du Sud",
  });
  expect(populatedStorefrontCategories(catalog).map(({ id }) => id)).toEqual(
    expect.arrayContaining(["vases-cache-pots", "art-de-la-table", "coffrets-cadeaux"]),
  );

  await editTaxonomy(database, settings, "categories", { id: "vases-cache-pots", archived: true });
  await editTaxonomy(database, settings, "collections", { id: legacy!.id, archived: true });
  expect((await getStorefrontCatalog(database)).products[0]).toMatchObject({
    storefrontCategory: "art-de-la-table",
    storefrontCategories: ["art-de-la-table", "coffrets-cadeaux"],
    collection: "",
  });
  const archived = await resolveAdminOrganization(database);
  await expect(validateProductTaxonomy(database, archived, { storefrontCollectionId: legacy!.id })).rejects.toThrow("collection");
  await editTaxonomy(database, archived, "collections", { id: legacy!.id, archived: false });
  expect((await getStorefrontCatalog(database)).products[0]?.collection).toBe("Terres du Sud");
});

it("sends only the product description to Groq and normalizes validated tags", async () => {
  vi.stubEnv("GROQ_API_KEY", "synthetic-key");
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                tags: [" Céramique ", "céramique", "vase", "bleu, blanc"],
              }),
            },
          },
        ],
      }),
  );
  vi.stubGlobal("fetch", fetcher);
  const description = "Un vase en céramique bleue.";
  expect(await suggestGroqProductTags(description)).toEqual([
    "céramique",
    "vase",
  ]);
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
  const body = JSON.parse(String(init.body));
  expect(body.model).toBe("openai/gpt-oss-20b");
  expect(
    body.messages.filter(({ role }: { role: string }) => role === "user"),
  ).toEqual([{ role: "user", content: description }]);
  expect(init.redirect).toBe("error");
  expect(String(init.body)).not.toContain("synthetic-key");
});
