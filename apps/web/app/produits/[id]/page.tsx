import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { readStorefrontProductPage } from "@/lib/server/storefront-page";
import {
  breadcrumbStructuredData,
  categoryPath,
  jsonLd,
  productPath,
  siteOrigin,
  storeIdentity,
} from "@/lib/site";
import {
  productSeoDescription,
  productSeoImages,
  productStructuredData,
} from "@/lib/product-seo";
import {
  productDimensions,
  productPrice,
  safeStorefrontUrl,
} from "@/lib/storefront";
import { ProductGallery } from "@/components/storefront/storefront-catalog";
import { ProductActions } from "@/components/storefront/product-actions";
import { ProductDescription } from "@/components/product-description";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }> };
async function getProduct(params: Props["params"]) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const page = await readStorefrontProductPage(id);
  if (!page) notFound();
  return page;
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { product } = await getProduct(params);
  const description = productSeoDescription(product);
  const images = productSeoImages(product, siteOrigin()).map((url) => ({
    url,
    alt: product.name,
  }));
  return {
    title: product.name,
    description,
    alternates: { canonical: productPath(product.id) },
    openGraph: {
      type: "website",
      locale: "fr_TN",
      siteName: storeIdentity.name,
      title: product.name,
      description,
      url: productPath(product.id),
      images,
    },
    twitter: {
      card: images.length ? "summary_large_image" : "summary",
      title: product.name,
      description,
      images,
    },
  };
}
export default async function ProductPage({ params }: Props) {
  const { product, available, categories } = await getProduct(params);
  const buyUrl = safeStorefrontUrl(product.buyUrl);
  const origin = siteOrigin();
  const category = product.storefrontCategory && product.storefrontCategoryLabel
    ? { name: product.storefrontCategoryLabel, path: categoryPath(product.storefrontCategory) }
    : null;
  const productCategories = (product.storefrontCategories ?? []).flatMap((id) => {
    const option = categories.find((entry) => entry.id === id);
    return option ? [option] : [];
  });
  return (
    <main className="storefront store-product-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd([
            productStructuredData(product, origin),
            breadcrumbStructuredData(origin, [
              { name: "Boutique", path: "/" },
              ...(category ? [category] : []),
              { name: product.name, path: productPath(product.id) },
            ]),
          ]),
        }}
      />
      <div className="store-shell">
        <Link href={category?.path ?? "/#collection"} className="store-back" prefetch={false}>
          <ArrowLeft size={16} aria-hidden="true" />
          {category?.name ?? "Retour à la collection"}
        </Link>
        <div className="store-product-page-grid">
          <ProductGallery product={product} eager />
          <div className="store-product-page-copy">
            <p className="store-kicker">{product.brand || storeIdentity.name}</p>
            <h1>{product.name}</h1>
            <p className="store-product-page-price">{productPrice(product)}</p>
            {product.description && (
              <ProductDescription
                description={product.description}
                className="store-product-description"
              />
            )}
            <dl className="store-specs">
              <div>
                <dt>Dimensions</dt>
                <dd>{productDimensions(product)}</dd>
              </div>
              {product.material && (
                <div>
                  <dt>Matière</dt>
                  <dd>{product.material}</dd>
                </div>
              )}
              {productCategories.length > 1 && (
                <div>
                  <dt>Catégories</dt>
                  <dd>
                    {productCategories.map(({ id, label }, index) => (
                      <span key={id}>
                        {index > 0 && ", "}
                        <Link href={categoryPath(id)} className="underline" prefetch={false}>{label}</Link>
                      </span>
                    ))}
                  </dd>
                </div>
              )}
              {product.sku && (
                <div>
                  <dt>Référence</dt>
                  <dd>{product.sku}</dd>
                </div>
              )}
              <div>
                <dt>Disponibilité</dt>
                <dd>
                  {product.stock === null
                    ? "À confirmer auprès de la boutique"
                    : product.stock === 0
                      ? "Épuisé"
                      : `${product.stock} disponible${product.stock > 1 ? "s" : ""}`}
                </dd>
              </div>
            </dl>
            <ProductActions product={product} available={available} />
            <p className="store-small-note">
              Votre panier permet de préparer votre sélection. Il ne constitue
              ni une commande ni une réservation.
            </p>
            {buyUrl && (
              <a
                href={buyUrl}
                className="store-text-link"
                target="_blank"
                rel="noopener noreferrer"
              >
                Voir le produit sur la boutique partenaire{" "}
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
