import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { MongoClient } from "mongodb";
import type { ProductDocument } from "../../apps/web/lib/server/types";

const category = "coffrets-cadeaux";
const categoryPath = `/categories/${category}`;
const fixtureProductId = "11111111-1111-4111-8111-111111111111";
const collection = "Éditions de pagination";
const query = "serie paginee";
const priceSort = "price-down";
const campaign = { utm_source: "instagram", utm_medium: "paid_social" };

function hasCampaign(url: URL) {
  return Object.entries(campaign).every(
    ([key, value]) => url.searchParams.get(key) === value,
  );
}
const matches = Array.from({ length: 13 }, (_, i) => ({
  name: `Série paginée ${String(i + 1).padStart(2, "0")}`,
  storefrontCategory: category,
  collection,
  priceCents: 1000 + i,
}));

const fixtureProducts = [
  ...matches,
  {
    name: "Série paginée hors collection",
    storefrontCategory: category,
    collection: "Autre collection",
    priceCents: 2000,
  },
  {
    name: "Série paginée dans une autre catégorie",
    storefrontCategory: "vases-cache-pots",
    collection,
    priceCents: 2000,
  },
  {
    name: "Article sans rapport",
    storefrontCategory: category,
    collection,
    priceCents: 2000,
  },
].map((fixture) => ({ ...fixture, id: randomUUID() }));

function pagination(page: Page) {
  return page.getByRole("navigation", { name: "Pagination du catalogue" });
}

function titles(page: Page) {
  return page.locator(".store-product-card h3");
}

test.describe("storefront catalogue pagination", () => {
  let database: MongoClient | undefined;

  test.beforeAll(async ({ request }) => {
    const uri =
      process.env.E2E_MONGODB_URI ?? "mongodb://127.0.0.1:27017/lilidecoai_e2e";
    const endpoint = new URL(uri);
    if (endpoint.protocol !== "mongodb:" || endpoint.hostname !== "127.0.0.1") {
      throw new Error(
        "The storefront pagination fixture requires the local e2e database.",
      );
    }
    const seeded = await request.get("/v1/products", { timeout: 120_000 });
    expect(seeded.ok(), await seeded.text()).toBe(true);
    database = new MongoClient(uri);
    const products = database
      .db("lilidecoai_e2e")
      .collection<ProductDocument>("products");
    const source = await products.findOne({ id: fixtureProductId });
    if (!source?.assetId)
      throw new Error("The e2e storefront product is missing its demo photo.");

    // Reuse one published demo photo and seed only catalogue rows in the e2e database.
    const now = Date.now();
    await products.insertMany(
      fixtureProducts.map((fixture, index) => ({
        ...fixture,
        organizationId: source.organizationId,
        createdByUserId: source.createdByUserId,
        storefrontCategories: [fixture.storefrontCategory],
        status: "ready",
        description: "",
        objectType: source.objectType,
        material: source.material,
        placementType: source.placementType,
        sku: null,
        widthCm: source.widthCm,
        heightCm: source.heightCm,
        depthCm: source.depthCm,
        generationInstructions: "",
        lightingProfile: source.lightingProfile,
        buyUrl: null,
        stock: 2,
        assetId: source.assetId,
        createdAt: new Date(now - index),
        updatedAt: new Date(now - index),
      })),
    );
  });

  test.afterAll(async () => {
    if (!database) return;
    try {
      await database
        .db("lilidecoai_e2e")
        .collection("products")
        .deleteMany({
          id: { $in: fixtureProducts.map(({ id }) => id) },
        });
    } finally {
      await database.close();
    }
  });

  test("serves crawlable catalogue and category pages with JavaScript disabled", async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      reducedMotion: "reduce",
    });
    try {
      const page = await context.newPage();
      await page.goto("/");
      await expect(titles(page)).toHaveCount(12);
      const firstPage = await titles(page).allTextContents();
      await pagination(page)
        .getByRole("link", { name: "Page suivante" })
        .click();
      await expect(page).toHaveURL(/\?page=2(?:#collection)?$/);
      await expect(titles(page).first()).toBeVisible();
      expect(
        (await titles(page).allTextContents()).some((title) =>
          firstPage.includes(title),
        ),
      ).toBe(false);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        "href",
        /\/\?page=2$/,
      );
      await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

      await page.goto(`${categoryPath}?${new URLSearchParams(campaign)}`);
      await expect(titles(page)).toHaveText(
        matches.slice(0, 12).map(({ name }) => name),
      );
      await pagination(page)
        .getByRole("link", { name: "Page 2", exact: true })
        .click();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === categoryPath &&
          url.searchParams.get("page") === "2" &&
          hasCampaign(url),
      );
      await expect(titles(page)).toHaveText([
        matches.at(-1)!.name,
        "Série paginée hors collection",
        "Article sans rapport",
      ]);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        "href",
        /\/categories\/coffrets-cadeaux\?page=2$/,
      );
      await expect(
        pagination(page).getByRole("link", { name: "Page suivante" }),
      ).toHaveCount(0);
      await pagination(page)
        .getByRole("link", { name: "Page précédente" })
        .click();
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === categoryPath &&
          !url.searchParams.has("page") &&
          hasCampaign(url),
      );
      await expect(titles(page)).toHaveCount(12);
      expect((await page.request.get("/?page=999")).status()).toBe(404);
      expect(
        (await page.request.get(`${categoryPath}?page=999`)).status(),
      ).toBe(404);

      await page.goto(`/?${new URLSearchParams(campaign)}`);
      const unmatchedSearch = "aucun article de pagination";
      const search = page.getByRole("searchbox", {
        name: "Rechercher un article",
      });
      await search.fill(unmatchedSearch);
      await search.press("Enter");
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get("q") === unmatchedSearch && hasCampaign(url),
      );
      await page
        .getByRole("button", { name: "Voir toute la collection" })
        .press("Enter");
      await expect(page).toHaveURL(
        (url) => !url.searchParams.has("q") && hasCampaign(url),
      );
    } finally {
      await context.close();
    }
  });

  test("keeps combined filters, sorting and the cart across catalogue pages", async ({
    page,
  }) => {
    const filters = new URLSearchParams({
      q: query,
      categorie: category,
      collection,
      tri: priceSort,
      ...campaign,
    });
    const descendingNames = [...matches].reverse().map(({ name }) => name);
    const finalName = descendingNames.at(-1)!;

    await page.goto(`/?${filters}`);
    await expect(titles(page)).toHaveText(descendingNames.slice(0, 12));
    await pagination(page).getByRole("link", { name: "Page suivante" }).click();
    await expect(titles(page)).toHaveText([finalName]);
    const current = new URL(page.url());
    expect(current.searchParams.get("page")).toBe("2");
    for (const [key, value] of filters)
      expect(current.searchParams.get(key)).toBe(value);
    await expect(
      page.getByRole("searchbox", { name: "Rechercher un article" }),
    ).toHaveValue(query);
    await expect(
      page.getByRole("combobox", { name: "Catégorie", exact: true }),
    ).toHaveValue(category);
    await expect(
      page.getByRole("combobox", { name: "Collection", exact: true }),
    ).toHaveValue(collection);
    await expect(
      page.getByRole("combobox", { name: "Trier les articles" }),
    ).toHaveValue(priceSort);
    const filteredPage = await page.request.get(current.toString());
    expect(filteredPage.ok()).toBe(true);
    expect(await filteredPage.text()).toContain(
      '<meta name="robots" content="noindex, follow"',
    );
    await expect(page.locator('head link[rel="canonical"]')).toHaveAttribute(
      "href",
      /\/$/,
    );

    await page
      .getByRole("button", {
        name: `Ajouter ${finalName} au panier`,
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: finalName }),
    ).toContainText(`${finalName} a été ajouté`);
    await pagination(page)
      .getByRole("link", { name: "Page précédente" })
      .click();
    await expect(titles(page)).toHaveText(descendingNames.slice(0, 12));
    await page
      .getByRole("combobox", { name: "Trier les articles" })
      .selectOption("name");
    await expect(page).toHaveURL(
      (url) => url.searchParams.get("tri") === "name" && hasCampaign(url),
    );
    await expect(titles(page)).toHaveText(
      matches.slice(0, 12).map(({ name }) => name),
    );
    await page.goto("/panier");
    await expect(
      page.getByRole("heading", { name: finalName, exact: true }),
    ).toBeVisible();
  });
});
