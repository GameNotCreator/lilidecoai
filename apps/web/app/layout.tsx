import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { siteOrigin, storeIdentity } from "@/lib/site";
import { storefrontMeasurementOptions } from "@/lib/server/storefront-measurement-config";
import { StorefrontMeasurementProvider } from "@/components/storefront/storefront-measurement";
import {
  StorefrontHeader,
  StorefrontFooter,
} from "@/components/storefront/storefront-header";
import "./globals.css";
import "@/components/storefront/storefront-theme.css";

const sans = Geist({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  ...(process.env.VERCEL_ENV === "preview"
    ? { robots: { index: false, follow: false } }
    : {}),
  title: {
    default: storeIdentity.title,
    template: `%s — ${storeIdentity.name}`,
  },
  description: storeIdentity.description,
  icons: {
    icon: [
      { url: "/brand/lilideco-icon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/lilideco-sigle.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: {
      url: "/brand/lilideco-apple-touch-icon.png",
      sizes: "180x180",
      type: "image/png",
    },
  },
  openGraph: {
    type: "website",
    locale: "fr_TN",
    siteName: storeIdentity.name,
    title: storeIdentity.title,
    description: storeIdentity.description,
    images: [storeIdentity.socialLogo],
  },
  twitter: {
    card: "summary",
    title: storeIdentity.name,
    description: storeIdentity.description,
    images: [storeIdentity.socialLogo.url],
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const measurement = storefrontMeasurementOptions();
  return (
    <html lang="fr-TN" data-theme="lilideco" data-scroll-behavior="smooth">
      <body className={sans.variable}>
        <a className="store-skip-link" href="#page-content">
          Aller au contenu
        </a>
        <StorefrontMeasurementProvider {...measurement}>
          <StorefrontHeader />
          <div id="page-content" tabIndex={-1}>
            {children}
          </div>
          <StorefrontFooter measurement={measurement} />
        </StorefrontMeasurementProvider>
      </body>
    </html>
  );
}
