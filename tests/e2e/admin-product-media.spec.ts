import { expect, test, type Page } from "@playwright/test";
import type { AdminProduct } from "../../apps/web/lib/admin-client";
import sharp from "sharp";

const origin = "http://127.0.0.1:3100";
const headers = { Origin: origin };

async function uploadThroughForm(
  page: Page,
  path: string,
  inputLabel: string,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<AdminProduct> {
  const input = page.getByLabel(inputLabel, { exact: true });
  await expect(input).toBeEnabled();
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        new URL(candidate.url()).pathname === path &&
        candidate.request().method() === "POST",
    ),
    input.setInputFiles(file),
  ]);
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

test.beforeAll(async ({ request }) => {
  // Establish the shared catalogue identity before creating the test product.
  const seed = await request.get("/v1/products", { timeout: 120_000 });
  expect(seed.ok(), await seed.text()).toBe(true);
});

test("publishes animated GIFs in the staged and animation views", async ({
  page,
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const login = await page.request.post("/api/admin/session", {
    headers,
    data: { username: "LiliDeco", password: "LiliDeco2026" },
  });
  expect(login.status(), await login.text()).toBe(201);

  const name = `Objet média de test ${testInfo.project.name}`;
  const created = await page.request.post("/api/admin/products", {
    headers,
    data: {
      name,
      objectType: "other",
      material: "Céramique",
      widthCm: 20,
      heightCm: 20,
      depthCm: 20,
      placementType: "table",
      priceCents: 4500,
      currency: "TND",
      stock: 6,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()) as AdminProduct;
  const productPath = `/api/admin/products/${id}`;
  const viewsPath = `${productPath}/views`;

  try {
    const photo = await sharp({
      create: {
        width: 400,
        height: 400,
        channels: 3,
        background: "#dfd8c4",
      },
    })
      .png()
      .toBuffer();
    const side = 400;
    const gif = await sharp(
      Buffer.concat([
        Buffer.alloc(side * side * 3, 50),
        Buffer.alloc(side * side * 3, 220),
      ]),
      { raw: { width: side, height: side * 2, pageHeight: side, channels: 3 } },
    )
      .gif({ delay: [120, 180], loop: 0 })
      .toBuffer();
    const gifFile = {
      name: "animation.gif",
      mimeType: "image/gif",
      buffer: gif,
    };

    const unauthorized = await request.post(viewsPath, {
      headers,
      multipart: { viewType: "animation", file: gifFile },
    });
    expect(unauthorized.status()).toBe(401);

    const front = await page.request.post(viewsPath, {
      headers,
      multipart: {
        viewType: "front",
        file: { name: "article.png", mimeType: "image/png", buffer: photo },
      },
    });
    expect(front.status(), await front.text()).toBe(201);
    const { assetUrl: photoUrl } = (await front.json()) as AdminProduct;

    if (testInfo.project.name === "mobile") {
      await page.setViewportSize({ width: 320, height: 740 });
    }
    await page.goto(`/admin/produits/${id}`);
    const mediaPanel = page.getByRole("group", {
      name: "Mise en scène et animation",
    });
    await expect(mediaPanel.locator('input[type="file"]')).toHaveCount(2);
    const stagedSlot = await mediaPanel
      .getByLabel("Vue Mise en scène", { exact: true })
      .boundingBox();
    const animationSlot = await mediaPanel
      .getByLabel("Animation GIF", { exact: true })
      .boundingBox();
    expect(animationSlot!.x).toBeGreaterThan(stagedSlot!.x);
    expect(animationSlot!.y).toBeCloseTo(stagedSlot!.y, 0);

    const staged = await uploadThroughForm(
      page,
      viewsPath,
      "Vue Mise en scène",
      gifFile,
    );
    const animated = await uploadThroughForm(
      page,
      viewsPath,
      "Animation GIF",
      gifFile,
    );
    expect(animated.stagedPhotoUrl).toBe(staged.stagedPhotoUrl);
    const gifUrls = [staged.stagedPhotoUrl!, animated.animationUrl!];
    expect(new Set(gifUrls).size).toBe(2);
    for (const url of gifUrls) {
      expect(url).toMatch(/^\/api\/assets\//);
      expect((await page.request.get(url)).status()).toBe(200);
      expect((await request.get(url)).status()).toBe(403);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);

    const published = await page.request.post(`${productPath}/actions`, {
      headers,
      data: { action: "publish" },
    });
    expect(published.status(), await published.text()).toBe(200);
    for (const url of gifUrls) {
      const response = await request.get(url);
      expect(response.status()).toBe(200);
      expect(response.headers()["content-type"]).toBe("image/gif");
      const servedBytes = await response.body();
      expect(servedBytes.equals(gif)).toBe(true);
      expect(await sharp(servedBytes).metadata()).toMatchObject({
        pages: 2,
        delay: [120, 180],
      });
    }

    await page.goto(`/produits/${id}`);
    await expect(page.getByRole("heading", { name })).toBeVisible();
    const gallery = page.locator(".store-product-gallery");
    const galleryModes = gallery
      .locator(".store-gallery-controls")
      .getByRole("button");
    await expect(galleryModes).toHaveText([
      "Photo",
      "Inspiration",
      "Visualiser l’objet",
    ]);
    const stagedImage = gallery.locator(`img[src="${staged.stagedPhotoUrl}"]`);
    const animatedImage = gallery.locator(
      `img[src="${animated.animationUrl}"]`,
    );
    const stageMode = gallery.getByRole("button", {
      name: "Inspiration",
      exact: true,
    });
    const animationMode = gallery.getByRole("button", {
      name: "Visualiser l’objet",
      exact: true,
    });
    const stageBounds = await stageMode.boundingBox();
    const animationBounds = await animationMode.boundingBox();
    expect(animationBounds!.x).toBeGreaterThan(stageBounds!.x);
    expect(animationBounds!.y).toBeCloseTo(stageBounds!.y, 0);
    await expect(animatedImage).toHaveCount(0);
    await stageMode.click();
    await expect(stagedImage).toBeVisible();
    await animationMode.click();
    await expect(animationMode).toHaveAttribute("aria-pressed", "true");
    await expect(animatedImage).toBeVisible();
    await expect(stagedImage).toHaveCount(0);

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);

    if (testInfo.project.name === "chromium") {
      await page.goto(`/?${new URLSearchParams({ q: name })}`);
      const discover = page.getByRole("button", { name: `Découvrir ${name}` });
      await discover.scrollIntoViewIfNeeded();
      const displayedImage = () =>
        discover.locator("img").evaluateAll((images) =>
          images
            .filter(
              (image) =>
                (image as HTMLImageElement).naturalWidth > 0 &&
                image.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                }),
            )
            .at(-1)
            ?.getAttribute("src"),
        );

      await expect.poll(displayedImage).toBe(photoUrl);
      await discover.hover();
      await expect.poll(displayedImage).toBe(staged.stagedPhotoUrl);
      await page.mouse.move(0, 0);
      await expect.poll(displayedImage).toBe(photoUrl);
      await page.getByRole("link", { name, exact: true }).focus();
      await page.keyboard.press("Shift+Tab");
      await expect(discover).toBeFocused();
      await expect.poll(displayedImage).toBe(staged.stagedPhotoUrl);

      // A broken staged image should leave the animation available.
      await page.route(staged.stagedPhotoUrl!, (route) => route.abort());
      await page.mouse.move(0, 0);
      await page.reload();
      await discover.scrollIntoViewIfNeeded();
      await expect.poll(displayedImage).toBe(photoUrl);
      await discover.hover();
      expect(
        await discover.evaluate((button) => button.matches(":hover")),
      ).toBe(true);
      await expect.poll(displayedImage).toBe(animated.animationUrl);
      await page.unroute(staged.stagedPhotoUrl!);

      const unstaged = await page.request.delete(`${viewsPath}?type=staged`, {
        headers,
      });
      expect(unstaged.ok(), await unstaged.text()).toBe(true);
      await page.mouse.move(0, 0);
      await page.reload();
      await expect(
        discover.locator(`img[src="${animated.animationUrl}"]`),
      ).toHaveCount(0);
      await discover.hover();
      await expect.poll(displayedImage).toBe(animated.animationUrl);
      await page.mouse.move(0, 0);
      await expect.poll(displayedImage).toBe(photoUrl);
      await page.getByRole("link", { name, exact: true }).focus();
      await page.keyboard.press("Shift+Tab");
      await expect(discover).toBeFocused();
      await expect.poll(displayedImage).toBe(animated.animationUrl);

      await page.route(animated.animationUrl!, (route) => route.abort());
      await page.mouse.move(0, 0);
      await page.reload();
      const failedPreview = page.waitForEvent("requestfailed", {
        predicate: (failure) =>
          new URL(failure.url()).pathname === animated.animationUrl,
        timeout: 10_000,
      });
      await discover.hover();
      await failedPreview;
      await expect.poll(displayedImage).toBe(photoUrl);
    }

    const archived = await page.request.post(`${productPath}/actions`, {
      headers,
      data: { action: "archive" },
    });
    expect(archived.status(), await archived.text()).toBe(200);
    for (const url of gifUrls) {
      expect((await request.get(url)).status()).toBe(403);
    }
  } finally {
    await page.request.delete(`${productPath}?permanent=true`, { headers });
  }
});
