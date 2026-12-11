import type { Db } from "mongodb";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_MEDIA_MAX_BYTES } from "../lib/product-media";
import { readAssetContent } from "../lib/server/assets";
import { storeUploadedProductGif } from "../lib/server/product-media";

vi.mock("server-only", () => ({}));
vi.mock("../lib/server/config", async (original) => ({
  ...(await original<object>()),
  cloudinaryStorageConfigured: () => false,
}));

describe("product GIF uploads", () => {
  const updateAsset = vi.fn(async () => null);
  const db = {
    collection: () => ({ findOneAndUpdate: updateAsset }),
  } as unknown as Db;
  const upload = (buffer: Buffer) =>
    storeUploadedProductGif(db, {
      organizationId: "organization",
      kind: "product_view",
      visibility: "organization",
      buffer,
    });

  beforeEach(() => {
    vi.stubEnv("R2_UPLOADS_ENABLED", "false");
    updateAsset.mockClear();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("stores the original animation with all frames and GIF content type", async () => {
    const gif = await sharp(
      Buffer.concat([Buffer.alloc(27), Buffer.alloc(27, 255)]),
      {
        raw: { width: 3, height: 6, channels: 3, pageHeight: 3 },
      },
    )
      .gif()
      .toBuffer();
    const asset = await upload(gif);
    const result = await readAssetContent(asset);

    expect(asset.contentType).toBe("image/gif");
    expect(result?.buffer).toEqual(gif);
    expect(
      (await sharp(result!.buffer, { animated: true }).metadata()).pages,
    ).toBe(2);
    await expect(upload(gif.subarray(0, -1))).rejects.toThrow("GIF");
    expect(updateAsset).toHaveBeenCalledTimes(1);
  });

  it("rejects mislabeled, undecodable, and oversized GIFs", async () => {
    const notGif = await sharp({
      create: { width: 3, height: 3, channels: 3, background: "#000" },
    })
      .png()
      .toBuffer();
    await expect(upload(notGif)).rejects.toThrow("GIF");
    await expect(upload(Buffer.from("GIF89a;"))).rejects.toThrow("GIF");
    await expect(
      upload(Buffer.alloc(PRODUCT_MEDIA_MAX_BYTES + 1)),
    ).rejects.toThrow("4 Mo");
    expect(updateAsset).not.toHaveBeenCalled();
  });
});
