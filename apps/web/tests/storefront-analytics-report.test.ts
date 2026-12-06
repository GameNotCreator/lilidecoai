import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  statisticsPeriod,
  storefrontAudienceReport,
} from "../lib/server/storefront-analytics-report";

const currentTime = new Date("2026-12-06T13:20:30.000Z");
const productId = "11111111-1111-4111-8111-111111111111";

function configure() {
  vi.stubEnv("STOREFRONT_ANALYTICS_ACCOUNT_ID", "f".repeat(32));
  vi.stubEnv("STOREFRONT_ANALYTICS_READ_TOKEN", "read-token-for-test");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("storefront analytics report", () => {
  it("bounds the period to allowed UTC dates", () => {
    const week = statisticsPeriod("7", currentTime);
    expect(week.start.toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(week.end.toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(week.dates).toHaveLength(7);
    expect(statisticsPeriod("7; DROP TABLE", currentTime).days).toBe(30);
    expect(statisticsPeriod(["7", "60"], currentTime).days).toBe(30);
  });

  it("uses a server-only bearer token and reads bounded aggregates", async () => {
    configure();
    const outbound = vi.fn(async (_url: string, { body }: RequestInit) => {
      const statement = String(body);
      let data: unknown[];
      if (statement.includes("AS sampleInterval")) {
        data = [
          { event: "product_viewed", visits: "3", sampleInterval: "2" },
          { event: "visualizer_opened", visits: 1, sampleInterval: 1 },
        ];
      } else if (statement.includes("AS day")) {
        data = [{ day: "2026-12-06", visits: "3" }];
      } else if (statement.includes("AS screen")) {
        data = [
          { channel: "organic", screen: "small", visits: "2" },
          { channel: "direct", screen: "wide", visits: 1 },
        ];
      } else if (statement.includes("AS categoryId")) {
        data = [{ categoryId: "coffrets-cadeaux", visits: "1" }];
      } else {
        data = [
          { productId, visits: statement.includes("product_viewed") ? 3 : 1 },
        ];
      }
      return Response.json({ data });
    });
    vi.stubGlobal("fetch", outbound);

    const result = await storefrontAudienceReport(
      statisticsPeriod("7", currentTime),
    );

    expect(result).toMatchObject({
      status: "available",
      report: {
        visits: 3,
        smallScreen: 2,
        sampled: true,
        products: [{ productId, visits: 3 }],
        cartProducts: [{ productId, visits: 1 }],
        categories: [{ categoryId: "coffrets-cadeaux", visits: 1 }],
        sources: [
          { label: "Recherche naturelle", visits: 2 },
          { label: "Accès direct", visits: 1 },
        ],
      },
    });
    if (result.status !== "available")
      throw new Error("Expected an audience report");
    expect(result.report.funnel).toContainEqual({
      label: "Visualiseur ouvert",
      visits: 1,
    });
    expect(result.report.daily).toHaveLength(7);
    expect(result.report.daily[0]).toEqual({ day: "2026-11-30", visits: 0 });
    expect(result.report.daily.at(-1)).toEqual({
      day: "2026-12-06",
      visits: 3,
    });
    expect(outbound).toHaveBeenCalledTimes(6);
    for (const [url, options] of outbound.mock.calls) {
      expect(url).toBe(
        `https://api.cloudflare.com/client/v4/accounts/${"f".repeat(32)}/analytics_engine/sql`,
      );
      expect(options).toMatchObject({
        method: "POST",
        cache: "no-store",
        redirect: "error",
      });
      expect(new Headers(options.headers).get("authorization")).toBe(
        "Bearer read-token-for-test",
      );
      expect(options.body).toContain("WHERE timestamp >= toDateTime(");
    }
  });

  it("separates missing settings, a new dataset, and upstream errors", async () => {
    const period = statisticsPeriod("7", currentTime);
    vi.stubEnv("STOREFRONT_ANALYTICS_ACCOUNT_ID", "");
    vi.stubEnv("STOREFRONT_ANALYTICS_READ_TOKEN", "");
    const outbound = vi.fn(async (_url: string, { body }: RequestInit) =>
      String(body).startsWith("SHOW TABLES")
        ? Response.json({ data: [{ name: "another_dataset" }] })
        : new Response(null, { status: 400 }),
    );
    vi.stubGlobal("fetch", outbound);

    expect((await storefrontAudienceReport(period)).status).toBe(
      "unconfigured",
    );
    expect(outbound).not.toHaveBeenCalled();
    configure();
    expect((await storefrontAudienceReport(period)).status).toBe("empty");
    expect(
      outbound.mock.calls.some(
        ([, request]) => request.body === "SHOW TABLES\nFORMAT JSON",
      ),
    ).toBe(true);
    outbound.mockImplementation(
      async () => new Response(null, { status: 403 }),
    );
    expect((await storefrontAudienceReport(period)).status).toBe("unavailable");
    outbound.mockImplementation(async () => Response.json({ data: [] }));
    expect((await storefrontAudienceReport(period)).status).toBe("empty");
  });
});
