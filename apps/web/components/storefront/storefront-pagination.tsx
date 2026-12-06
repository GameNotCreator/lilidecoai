"use client";

import Link, { useLinkStatus } from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  storefrontListingHref,
  type StorefrontCampaign,
  type StorefrontListingQuery,
} from "@/lib/storefront-listing";
import styles from "./storefront-pagination.module.css";

export function StorefrontPagination({
  path,
  page,
  pageCount,
  filters,
  campaign,
}: {
  path: string;
  page: number;
  pageCount: number;
  filters?: StorefrontListingQuery;
  campaign?: StorefrontCampaign;
}) {
  if (pageCount < 2) return null;
  const numbers =
    pageCount <= 5
      ? Array.from({ length: pageCount }, (_, index) => index + 1)
      : [
          ...new Set([
            1,
            Math.max(1, page - 1),
            page,
            Math.min(page + 1, pageCount),
            pageCount,
          ]),
        ];
  const href = (number: number) =>
    storefrontListingHref(path, number, filters, campaign) +
    (path === "/" ? "#collection" : "");

  return (
    <nav
      className={
        pageCount > 3
          ? `${styles.pagination} ${styles.compact}`
          : styles.pagination
      }
      aria-label="Pagination du catalogue"
    >
      {page > 1 && (
        <Link
          href={href(page - 1)}
          prefetch={false}
          aria-label="Page précédente"
          className={styles.previous}
        >
          <ChevronLeft size={18} aria-hidden="true" />
          <span className={styles.directionLabel}>Précédente</span>
          <PendingPage />
        </Link>
      )}
      <ul className={styles.pages}>
        {numbers.map((number, index) => (
          <li className={styles.page} key={number}>
            {index > 0 && number - numbers[index - 1]! > 1 && (
              <span className={styles.ellipsis} aria-hidden="true">
                …
              </span>
            )}
            {number === page ? (
              <span aria-current="page" aria-label={`Page ${number}`}>
                {number}
              </span>
            ) : (
              <Link
                href={href(number)}
                prefetch={false}
                aria-label={`Page ${number}`}
              >
                {number}
                <PendingPage />
              </Link>
            )}
          </li>
        ))}
      </ul>
      {page < pageCount && (
        <Link
          href={href(page + 1)}
          prefetch={false}
          aria-label="Page suivante"
          className={styles.next}
        >
          <span className={styles.directionLabel}>Suivante</span>
          <ChevronRight size={18} aria-hidden="true" />
          <PendingPage />
        </Link>
      )}
    </nav>
  );
}

function PendingPage() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span className={styles.pending} aria-hidden="true" />
  ) : null;
}
