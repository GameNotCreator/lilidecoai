import "server-only";

import { orderStatusLabels, type OrderRequestStatus } from "../checkout";
import { managedStorefrontCategories } from "../storefront-categories";
import { resolveAdminOrganization } from "./admin-products";
import { collections, database } from "./mongodb";
import { orderRequests } from "./order-requests";
import type {
  AudienceReport,
  StatisticsPeriod,
} from "./storefront-analytics-report";
import type { OrganizationDocument } from "./types";

export async function storefrontOrderStatistics(
  store: Promise<OrganizationDocument>,
  period: StatisticsPeriod,
) {
  const organization = await store;
  const db = await database();
  const rows = await orderRequests(db)
    .aggregate<{ _id: OrderRequestStatus; count: number }>([
      {
        $match: {
          organizationId: organization.id,
          createdAt: { $gte: period.start, $lt: period.end },
          expiresAt: { $gt: period.now },
        },
      },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ])
    .toArray();

  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    statuses: Object.entries(orderStatusLabels).map(([status, label]) => ({
      label,
      count: rows.find((row) => row._id === status)?.count ?? 0,
    })),
  };
}

export async function statisticsOrganization() {
  return resolveAdminOrganization(await database());
}

export async function storefrontStatisticsLabels(
  store: Promise<OrganizationDocument>,
  report: AudienceReport,
) {
  const organization = await store;
  const db = await database();
  const ids = [
    ...new Set(
      [...report.products, ...report.cartProducts].map(
        ({ productId }) => productId,
      ),
    ),
  ];
  const products = await collections(db)
    .products.find({ organizationId: organization.id, id: { $in: ids } })
    .project<{ id: string; name: string }>({ _id: 0, id: 1, name: 1 })
    .toArray();
  return {
    products: new Map(products.map(({ id, name }) => [id, name])),
    categories: new Map(
      managedStorefrontCategories(
        organization.storefrontCategories,
        organization.storefrontCategoryOrder?.ids,
      ).map(({ id, label }) => [id, label]),
    ),
  };
}
