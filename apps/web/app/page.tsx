import { StorefrontCatalog } from "@/components/storefront/storefront-catalog";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { database } from "@/lib/server/mongodb";
import { getStorefrontListing } from "@/lib/server/storefront-listing";
import { jsonLd, siteOrigin, storeIdentity } from "@/lib/site";
import { storefrontHeroSlides } from "@/lib/storefront-hero";
import {
  storefrontCampaign,
  storefrontListingHref,
  storefrontListingQuery,
  type StorefrontSearchParams,
} from "@/lib/storefront-listing";

export const dynamic = "force-dynamic";
type Props = {
  searchParams: Promise<StorefrontSearchParams>;
};

export async function generateMetadata({
  searchParams,
}: Props): Promise<Metadata> {
  const params = await searchParams;
  const query = storefrontListingQuery(params);
  const filtered = params.q !== undefined || params.categorie !== undefined ||
    Boolean(query.collection) || query.sort !== "selection";
  const canonical = storefrontListingHref("/", filtered ? 1 : query.page);
  const title = !filtered && query.page > 1
    ? `${storeIdentity.title} — Page ${query.page}`
    : storeIdentity.title;
  const images = storefrontHeroSlides.slice(0, 1);
  return {
    title: { absolute: title },
    alternates: { canonical },
    ...(filtered && process.env.VERCEL_ENV !== "preview"
      ? { robots: { index: false, follow: true } }
      : {}),
    openGraph: {
      type: "website",
      url: canonical,
      locale: "fr_TN",
      siteName: storeIdentity.name,
      title,
      description: storeIdentity.description,
      images,
    },
    twitter: {
      card: images.length ? "summary_large_image" : "summary",
      title,
      description: storeIdentity.description,
      images,
    },
  };
}

export default async function HomePage({ searchParams }: Props) {
  const params = await searchParams;
  const query = storefrontListingQuery(params);
  // Keep the store shell and a retry available during a temporary database outage.
  const listing = await database().then((db) => getStorefrontListing(db, query)).catch(() => null);
  if (listing && listing.page > listing.pageCount) notFound();
  const home = `${siteOrigin()}/`;
  const organization = `${home}#organisation`;
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd({
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "WebSite",
                "@id": `${home}#site`,
                name: storeIdentity.name,
                url: home,
                inLanguage: "fr-TN",
                publisher: { "@id": organization },
              },
              {
                "@type": "Organization",
                "@id": organization,
                name: storeIdentity.name,
                url: home,
                logo: new URL(storeIdentity.logo.url, home).href,
                telephone: storeIdentity.telephone,
                sameAs: [storeIdentity.instagram, storeIdentity.facebook],
              },
            ],
          }),
        }}
      />
      <StorefrontCatalog
        listing={listing}
        query={query}
        campaign={storefrontCampaign(params)}
      />
    </>
  );
}
