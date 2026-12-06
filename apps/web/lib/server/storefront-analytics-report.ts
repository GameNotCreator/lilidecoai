import "server-only";

import { z } from "zod";
import { measurementChannelSchema } from "../storefront-measurement";
import { storefrontCategorySchema } from "../storefront-categories";

const dataset = "lilideco_storefront_events";
const millisecondsPerDay = 86_400_000;
const dayKey = (date: Date) => date.toISOString().slice(0, 10);
const epochSeconds = (date: Date) => Math.floor(date.valueOf() / 1000);

export const statisticsDays = [7, 30, 60] as const;
export type StatisticsDays = (typeof statisticsDays)[number];

export function statisticsPeriod(value?: string | string[], now = new Date()) {
  const days = statisticsDays.find((days) => String(days) === value) ?? 30;
  const today = new Date(`${dayKey(now)}T00:00:00.000Z`);
  const start = new Date(today.valueOf() - (days - 1) * millisecondsPerDay);
  const end = new Date(today.valueOf() + millisecondsPerDay);
  return {
    days,
    start,
    end,
    now,
    dates: Array.from({ length: days }, (_, offset) =>
      dayKey(new Date(start.valueOf() + offset * millisecondsPerDay)),
    ),
  };
}

export type StatisticsPeriod = ReturnType<typeof statisticsPeriod>;

export const funnelLabels = {
  product_viewed: "Fiches consultées",
  visualizer_opened: "Visualiseur ouvert",
  cart_item_added: "Ajouts au panier",
  checkout_started: "Formulaires ouverts",
  order_request_recorded: "Demandes envoyées",
} as const;

export const channelLabels = {
  direct: "Accès direct",
  organic: "Recherche naturelle",
  social: "Réseaux sociaux",
  "paid-social": "Publicités sur les réseaux sociaux",
  other: "Autres sources",
} as const;

function readConfiguration() {
  const account = process.env.STOREFRONT_ANALYTICS_ACCOUNT_ID?.trim();
  const token = process.env.STOREFRONT_ANALYTICS_READ_TOKEN?.trim();
  if (!account || !token) return null;
  if (!/^[a-f0-9]{32}$/i.test(account) || /\s/.test(token)) return null;
  return { account, token };
}

class AnalyticsQueryError extends Error {
  constructor(readonly status: number) {
    super("La source de statistiques ne répond pas à cette requête.");
  }
}

async function analyticsQuery<T>(
  configuration: NonNullable<ReturnType<typeof readConfiguration>>,
  query: string,
  row: z.ZodType<T>,
) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${configuration.account}/analytics_engine/sql`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${configuration.token}`,
        "Content-Type": "text/plain; charset=utf-8",
      },
      body: `${query}\nFORMAT JSON`,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    },
  );
  if (!response.ok) throw new AnalyticsQueryError(response.status);
  return z.object({ data: z.array(row) }).parse(await response.json()).data;
}

const count = z
  .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().nonnegative());
const totals = { visits: count };
const distinctVisits = "count(DISTINCT index1) AS visits";

async function queryReport(
  configuration: NonNullable<ReturnType<typeof readConfiguration>>,
  period: StatisticsPeriod,
) {
  const window = `FROM ${dataset}
    WHERE timestamp >= toDateTime(${epochSeconds(period.start)})
      AND timestamp < toDateTime(${epochSeconds(period.end)})`;
  const productRow = z.object({ productId: z.uuid(), ...totals });
  const productRanking = (event: "product_viewed" | "cart_item_added") =>
    analyticsQuery(
      configuration,
      `SELECT blob4 AS productId, ${distinctVisits} ${window}
        AND blob1 = '${event}' AND blob4 != ''
        GROUP BY blob4 ORDER BY visits DESC, blob4 ASC LIMIT 8`,
      productRow,
    );
  const [funnel, daily, sources, products, cartProducts, categories] =
    await Promise.all([
      analyticsQuery(
        configuration,
        `SELECT blob1 AS event, ${distinctVisits}, max(_sample_interval) AS sampleInterval
          ${window} GROUP BY blob1`,
        z.object({ event: z.string(), ...totals, sampleInterval: count }),
      ),
      analyticsQuery(
        configuration,
        `SELECT formatDateTime(timestamp, '%Y-%m-%d') AS day, ${distinctVisits}
          ${window} GROUP BY day ORDER BY day`,
        z.object({ day: z.iso.date(), ...totals }),
      ),
      analyticsQuery(
        configuration,
        `SELECT blob2 AS channel, blob5 AS screen, ${distinctVisits}
          ${window} GROUP BY blob2, blob5`,
        z.object({
          channel: measurementChannelSchema,
          screen: z.enum(["small", "wide"]),
          ...totals,
        }),
      ),
      productRanking("product_viewed"),
      productRanking("cart_item_added"),
      analyticsQuery(
        configuration,
        `SELECT blob3 AS categoryId, ${distinctVisits} ${window}
          AND blob1 = 'category_selected' AND blob3 != ''
          GROUP BY blob3 ORDER BY visits DESC, blob3 ASC LIMIT 8`,
        z.object({ categoryId: storefrontCategorySchema, ...totals }),
      ),
    ]);

  const visits = sources.reduce((sum, source) => sum + source.visits, 0);
  const smallScreen = sources.reduce(
    (sum, source) => sum + (source.screen === "small" ? source.visits : 0),
    0,
  );
  const sourceCounts = Object.entries(channelLabels)
    .map(([channel, label]) => ({
      label,
      visits: sources
        .filter((source) => source.channel === channel)
        .reduce((sum, source) => sum + source.visits, 0),
    }))
    .filter((source) => source.visits > 0)
    .sort((a, b) => b.visits - a.visits);
  const byDay = new Map(daily.map((entry) => [entry.day, entry.visits]));

  return {
    visits,
    smallScreen,
    sampled: funnel.some(({ sampleInterval }) => sampleInterval > 1),
    funnel: Object.entries(funnelLabels).map(([event, label]) => ({
      label,
      visits: funnel.find((row) => row.event === event)?.visits ?? 0,
    })),
    daily: period.dates.map((day) => ({ day, visits: byDay.get(day) ?? 0 })),
    sources: sourceCounts,
    products,
    cartProducts,
    categories,
  };
}

export type AudienceReport = Awaited<ReturnType<typeof queryReport>>;

export async function storefrontAudienceReport(period: StatisticsPeriod) {
  const configuration = readConfiguration();
  if (!configuration) return { status: "unconfigured" } as const;

  try {
    const report = await queryReport(configuration, period);
    return report.visits
      ? ({ status: "available", report } as const)
      : ({ status: "empty" } as const);
  } catch (error) {
    if (
      error instanceof AnalyticsQueryError &&
      [400, 404].includes(error.status)
    ) {
      // Analytics Engine creates the dataset when the first event is written.
      try {
        const tables = await analyticsQuery(
          configuration,
          "SHOW TABLES",
          z.record(z.string(), z.unknown()),
        );
        if (!tables.some((table) => Object.values(table).includes(dataset)))
          return { status: "empty" } as const;
      } catch {
        // Report an unavailable source if its tables cannot be checked.
      }
    }
    return { status: "unavailable" } as const;
  }
}
