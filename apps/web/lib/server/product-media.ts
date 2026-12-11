import "server-only";

import type { Db } from "mongodb";
import sharp from "sharp";
import { PRODUCT_MEDIA_MAX_BYTES } from "../product-media";
import { ApiInputError, storeAsset, type ImageAssetInput } from "./assets";
import { serverConfig } from "./config";

const gifMaxPixels = 40_000_000;
const gifMaxFrames = 200;

async function validateGif(buffer: Buffer) {
  const signature = buffer.toString("ascii", 0, 6);
  if (
    (signature !== "GIF87a" && signature !== "GIF89a") ||
    buffer[buffer.length - 1] !== 0x3b
  ) {
    throw new ApiInputError("Choisissez un fichier GIF valide.");
  }

  try {
    const image = sharp(buffer, {
      animated: true,
      limitInputPixels: gifMaxPixels,
    });
    const {
      format,
      width,
      height,
      pages = 1,
      pageHeight = height,
    } = await image.metadata();
    if (format !== "gif" || !width || !pageHeight)
      throw new ApiInputError("Choisissez un fichier GIF valide.");
    if (pages > gifMaxFrames || width * pageHeight * pages > gifMaxPixels) {
      throw new ApiInputError("Réduisez les dimensions ou la durée du GIF.");
    }
    // Decode every frame to reject damaged animations, without storing a transcode.
    await image.resize(1, 1).raw().toBuffer();
  } catch (reason) {
    if (reason instanceof ApiInputError) throw reason;
    throw new ApiInputError("Impossible de lire ce fichier GIF.");
  }
}

export async function storeUploadedProductGif(
  db: Db,
  input: Omit<ImageAssetInput, "contentType"> & { kind: "product_view" },
) {
  const maxBytes = Math.min(
    PRODUCT_MEDIA_MAX_BYTES,
    serverConfig.maxUploadBytes,
  );
  if (input.buffer.length > maxBytes) {
    const size = (maxBytes / 1_000_000).toLocaleString("fr-FR");
    throw new ApiInputError(
      `Le fichier dépasse la taille maximale de ${size} Mo.`,
    );
  }
  await validateGif(input.buffer);
  return storeAsset(db, {
    ...input,
    contentType: "image/gif",
  });
}
