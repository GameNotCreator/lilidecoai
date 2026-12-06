import { expect, it, vi } from "vitest";
import { productSchema, productViewTypeSchema } from "@lili/types";
vi.mock("server-only", () => ({}));
import { productResponse } from "../lib/server/serializers";
import { storefrontProductResponse } from "../lib/server/storefront";
import type { ProductDocument } from "../lib/server/types";

it("serializes a newly created catalogue product without optional Mongo null metadata", () => {
  const product = {
    id: "11111111-1111-4111-8111-111111111111", name: "Vase", description: "", objectType: "vase", sku: null,
    widthCm: 20, heightCm: 30, depthCm: 20, material: "Grès", placementType: "table", generationInstructions: "", lightingProfile: {},
    status: "draft", buyUrl: null, spatialMetadata: null, createdAt: new Date(), updatedAt: new Date(),
  } as unknown as ProductDocument;
  const response = JSON.parse(JSON.stringify(productResponse(product)));
  expect(response).not.toHaveProperty("spatialMetadata");
  expect(productSchema.safeParse(response).success).toBe(true);
});

it("publishes the rotation only when every angle has a distinct valid photo", () => {
  const now = new Date();
  const views = productViewTypeSchema.options.map((type) => ({
    type,
    id: crypto.randomUUID(),
    assetId: crypto.randomUUID(),
    widthPx: 600,
    heightPx: 600,
    validationStatus: "valid" as const,
    createdAt: now,
  }));
  const product: ProductDocument = {
    id: crypto.randomUUID(),
    organizationId: crypto.randomUUID(),
    name: "Vase",
    description: "",
    objectType: "vase",
    sku: null,
    widthCm: 20,
    heightCm: 30,
    depthCm: 20,
    material: "Grès",
    placementType: "table",
    generationInstructions: "",
    lightingProfile: {},
    status: "ready",
    buyUrl: null,
    createdAt: now,
    updatedAt: now,
    views,
  };

  expect(storefrontProductResponse(product).rotationPhotos).toEqual(Object.fromEntries(
    views.map(({ type, assetId }) => [type, `/api/assets/${assetId}`]),
  ));
  expect(storefrontProductResponse({ ...product, views: views.slice(1) }).rotationPhotos).toBeUndefined();
  expect(storefrontProductResponse({
    ...product, views: [{ ...views[0]!, validationStatus: "rejected" }, ...views.slice(1)],
  }).rotationPhotos).toBeUndefined();
  expect(storefrontProductResponse({
    ...product, views: [{ ...views[0]!, assetId: views[1]!.assetId }, ...views.slice(1)],
  }).rotationPhotos).toBeUndefined();
});
