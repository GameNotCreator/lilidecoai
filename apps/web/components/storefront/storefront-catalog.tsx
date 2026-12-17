"use client";
import Link, { useLinkStatus } from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { categoryPath, productPath, storeIdentity } from "@/lib/site";
import { useEffect, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowRight,
  Check,
  ImageIcon,
  Plus,
  Rotate3d,
  ScanLine,
  X,
} from "lucide-react";
import { useStorefrontCart } from "@/lib/storefront-cart";
import { storefrontHeroSlides } from "@/lib/storefront-hero";
import {
  productDimensions,
  productPrice,
  safeStorefrontUrl,
  type StorefrontProduct,
} from "@/lib/storefront";
import {
  defaultStorefrontCategories,
  resolveStorefrontCategory,
  storefrontCategoryLabel,
  type StorefrontCategoryOption,
} from "@/lib/storefront-categories";
import {
  storefrontListingHref,
  type StorefrontCampaign,
  type StorefrontListing,
  type StorefrontListingQuery,
} from "@/lib/storefront-listing";
import { ProductPhotoRotation } from "./product-photo-rotation";
import { StorefrontCatalogueView, useStorefrontMeasurement } from "./storefront-measurement";
import { measurementProductCategory } from "@/lib/storefront-measurement";
import { VisualizationLink } from "./visualization-link";
import { StorefrontPagination } from "./storefront-pagination";
import { StorefrontHeroCarousel } from "./storefront-hero-carousel";

const GIGGI_PRODUCT_ID = "4ddac0ec-47be-42f5-929d-4039252d6d33";
const hasHeroSlides = storefrontHeroSlides.length > 0;
type GalleryImageMode = "photo" | "staged" | "animation";

export function ProductImage({
  product,
  className = "",
  eager = false,
  mode = "photo",
}: {
  product: Pick<
    StorefrontProduct,
    "name" | "assetUrl" | "cutoutUrl" | "stagedPhotoUrl" | "animationUrl"
  >;
  className?: string;
  eager?: boolean;
  mode?: GalleryImageMode;
}) {
  const animation = mode === "animation";
  const stagedSrc =
    mode === "staged" ? safeStorefrontUrl(product.stagedPhotoUrl) : undefined;
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const sources = animation
    ? [safeStorefrontUrl(product.animationUrl)]
    : [
        stagedSrc,
        safeStorefrontUrl(product.assetUrl),
        safeStorefrontUrl(product.cutoutUrl),
      ];
  const src = sources.find((url) => url && !failedSources.includes(url));
  const alt = animation
    ? `Animation de ${product.name}`
    : src === stagedSrc
      ? `${product.name} en mise en scène`
      : product.name;
  function fail() {
    if (src) {
      setFailedSources((urls) => (urls.includes(src) ? urls : [...urls, src]));
    }
  }
  function readImageState(image: HTMLImageElement | null) {
    // A cached image may have finished before React attaches the load handler.
    if (!image?.complete || loadedSrc === src) return;
    if (image.naturalWidth > 0) setLoadedSrc(src);
    else fail();
  }

  return (
    <span className={`store-product-image ${className}`}>
      {src && loadedSrc !== src && (
        <span className="store-image-skeleton" aria-hidden="true" />
      )}
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          ref={readImageState}
          src={src}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          width={800}
          height={800}
          fetchPriority={eager ? "high" : undefined}
          onLoad={() => setLoadedSrc(src)}
          onError={fail}
        />
      ) : (
        <span className="store-image-placeholder">
          <ImageIcon size={30} aria-hidden="true" />
          <span>{animation ? "Animation indisponible" : "Photo à venir"}</span>
        </span>
      )}
    </span>
  );
}

export function ProductGallery({
  product,
  eager = false,
  showStagedFirst = false,
}: {
  product: StorefrontProduct;
  eager?: boolean;
  showStagedFirst?: boolean;
}) {
  const [mode, setMode] = useState<GalleryImageMode | "rotation">(
    showStagedFirst ? "staged" : "photo",
  );
  const hasStaged = Boolean(safeStorefrontUrl(product.stagedPhotoUrl));
  const hasAnimation = Boolean(safeStorefrontUrl(product.animationUrl));
  const photos = product.id === GIGGI_PRODUCT_ID ? undefined : product.rotationPhotos;
  if (!hasStaged && !photos && !hasAnimation)
    return <ProductImage product={product} eager={eager} />;

  const imageMode =
    hasStaged && mode === "staged"
      ? "staged"
      : hasAnimation && mode === "animation"
        ? "animation"
        : "photo";
  const activeRotation = mode === "rotation" ? photos : undefined;
  const controlsFirst = Boolean(photos) || hasAnimation;
  const controls = (
    <div
      className="store-gallery-controls"
      data-staged={hasStaged || undefined}
      role="group"
      aria-label={hasAnimation ? "Vues de l’article" : "Photos de l’article"}
    >
      <button
        type="button"
        aria-pressed={imageMode === "photo" && !activeRotation}
        onClick={() => setMode("photo")}
      >
        Photo
      </button>
      {hasStaged && (
        <button type="button" aria-pressed={imageMode === "staged"} onClick={() => setMode("staged")}>
          Inspiration
        </button>
      )}
      {hasAnimation && (
        <button type="button" aria-pressed={imageMode === "animation"} onClick={() => setMode("animation")}>
          Visualiser l’objet
        </button>
      )}
      {photos && (
        <button type="button" aria-pressed={Boolean(activeRotation)} onClick={() => setMode("rotation")}>
          <Rotate3d size={17} aria-hidden="true" />
          <span>Vue interactive</span>
        </button>
      )}
    </div>
  );
  return (
    <div className={`store-product-gallery${controlsFirst ? " store-product-gallery-rotatable" : ""}${hasAnimation ? " store-product-gallery-animation" : ""}`}>
      {controlsFirst && controls}
      {activeRotation ? (
        <ProductPhotoRotation name={product.name} photos={activeRotation} />
      ) : (
        <ProductImage product={product} eager={eager} mode={imageMode} />
      )}
      {!controlsFirst && controls}
    </div>
  );
}
export function CatalogLoading() {
  return (
    <div
      className="store-skeleton-grid"
      role="status"
      aria-label="Chargement du catalogue"
    >
      {[1, 2, 3, 4].map((n) => (
        <div className="store-skeleton" key={n} />
      ))}
      <span className="store-sr-only">Chargement du catalogue…</span>
    </div>
  );
}
export function CatalogError({
  error,
  retry,
}: {
  error: string;
  retry: () => void;
}) {
  return (
    <div className="store-empty" role="alert">
      <h2>La boutique se fait attendre</h2>
      <p>{error}</p>
      <button className="store-button" onClick={retry}>
        Réessayer
      </button>
    </div>
  );
}

export function StorefrontCatalog({
  listing,
  query,
  campaign = {},
}: {
  listing: StorefrontListing | null;
  query: StorefrontListingQuery;
  campaign: StorefrontCampaign;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [filters, setFilters] = useOptimistic(query);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const submittedSearch = useRef(query.search);
  const categories = listing?.categories ?? defaultStorefrontCategories;
  const activeCategory = categories.some(({ id }) => id === query.category)
    ? query.category
    : "";
  const collections = listing?.collections ?? [];
  const missingCollection = filters.collection && !collections.includes(filters.collection);
  const campaignInputs = Object.entries(campaign).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));

  useEffect(() => {
    // Preserve characters typed after a submitted search while it was loading.
    if (query.search === submittedSearch.current) return;
    clearTimeout(searchTimer.current);
    submittedSearch.current = query.search;
    if (searchInput.current) searchInput.current.value = query.search;
  }, [query.search]);

  useEffect(() => {
    function restoreSearch() {
      clearTimeout(searchTimer.current);
      const restored = new URLSearchParams(window.location.search).get("q") ?? "";
      submittedSearch.current = restored;
      if (searchInput.current) searchInput.current.value = restored;
    }
    window.addEventListener("popstate", restoreSearch);
    return () => {
      clearTimeout(searchTimer.current);
      window.removeEventListener("popstate", restoreSearch);
    };
  }, []);

  function updateFilters(overrides: Partial<StorefrontListingQuery> = {}) {
    clearTimeout(searchTimer.current);
    const search = overrides.search ?? searchInput.current?.value ?? filters.search;
    const next = { ...filters, ...overrides, search: search.trim() ? search : "", page: 1 };
    const href = storefrontListingHref("/", 1, next, campaign);
    if (href === storefrontListingHref("/", filters.page, filters, campaign))
      return;
    submittedSearch.current = next.search;
    startTransition(() => {
      setFilters(next);
      router.push(href, { scroll: false });
    });
  }
  return (
    <main className="storefront">
      <StorefrontCatalogueView categoryId={activeCategory || undefined} />
      <section className={`store-shell store-hero${hasHeroSlides ? "" : " store-hero-copy-only"}`}>
        <div className="store-hero-copy">
          <h1>
            L’art de choisir.
            <br />
            Le plaisir d’offrir.
            <span className="store-hero-last-line">ou de se l’offrir</span>
          </h1>
          <p className="store-hero-description">
            Art · Artisanat · Design · Décoration
          </p>
          <a className="store-button" href="#collection">
            Explorer la collection <ArrowDown size={17} />
          </a>
        </div>
        {hasHeroSlides && <StorefrontHeroCarousel slides={storefrontHeroSlides} />}
      </section>
      <section
        className="store-shell store-collection"
        id="collection"
        aria-labelledby="collection-title"
      >
        <div className="store-section-heading">
          <div>
            <p className="store-kicker">LA SÉLECTION {storeIdentity.name}</p>
            <h2 id="collection-title">La collection.</h2>
          </div>
          <p aria-live="polite" aria-atomic="true">
            {pending ? "Actualisation du catalogue…" : listing
              ? `${listing.total} pièce${listing.total > 1 ? "s" : ""} à découvrir`
              : "Objets, matières et inspirations"}
          </p>
        </div>
        {!!listing?.categoryLinks.length && (
          <nav className="store-category-links" aria-label="Parcourir les catégories">
            {listing.categoryLinks.map(({ id, label }) => (
              <Link
                key={id}
                href={storefrontListingHref(categoryPath(id), 1, undefined, campaign)}
                prefetch={false}
              >
                <span>{label}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            ))}
          </nav>
        )}
        <div className="store-filters">
          <form
            id="store-catalog-search"
            className="store-search-form"
            action="/"
            method="get"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              updateFilters();
            }}
          >
            {campaignInputs}
            <label htmlFor="store-search">Rechercher un article</label>
            <div className="join w-full">
              <input
                id="store-search"
                name="q"
                className="input join-item min-w-0 flex-1"
                autoComplete="off"
                ref={searchInput}
                defaultValue={query.search}
                maxLength={200}
                onChange={() => {
                  clearTimeout(searchTimer.current);
                  searchTimer.current = setTimeout(updateFilters, 250);
                }}
                placeholder="Vase, céramique, panier…"
                type="search"
              />
              <button
                type="submit"
                className="btn btn-primary join-item shrink-0"
              >
                Rechercher
              </button>
            </div>
          </form>
          <label className="store-sort">
            <span>Catégorie</span>
            <select
              form="store-catalog-search"
              name="categorie"
              value={categories.some(({ id }) => id === filters.category) ? filters.category : ""}
              onChange={(event) => updateFilters({ category: event.target.value })}
            >
              <option value="">Toutes les catégories</option>
              {categories.map(({ id, label }) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>
          <label className="store-sort">
            <span>Trier les articles</span>
            <select
              form="store-catalog-search"
              name="tri"
              value={filters.sort}
              onChange={(event) => updateFilters({ sort: event.target.value as StorefrontListingQuery["sort"] })}
            >
              <option value="selection">Notre sélection</option>
              <option value="price-up">Prix croissant</option>
              <option value="price-down">Prix décroissant</option>
              <option value="name">Nom de l’article</option>
            </select>
          </label>
          {(collections.length > 0 || missingCollection) && (
            <label className="store-sort">
              <span>Collection</span>
              <select
                form="store-catalog-search"
                name="collection"
                value={filters.collection}
                onChange={(event) => updateFilters({ collection: event.target.value })}
              >
                <option value="">Toutes les collections</option>
                {missingCollection && <option>{filters.collection}</option>}
                {collections.map((name) => <option key={name}>{name}</option>)}
              </select>
            </label>
          )}
        </div>
        <div aria-busy={pending}>
        {!listing ? (
          <CatalogError
            error="Le catalogue n’a pas pu être chargé."
            retry={() => startTransition(() => router.refresh())}
          />
        ) : !listing.products.length ? (
          <div className="store-empty">
            <h3>
              {listing.catalogSize
                ? "Pas encore de coup de cœur ici."
                : "La sélection prend forme."}
            </h3>
            <p>
              {listing.catalogSize
                ? "Essayez une autre recherche ou découvrez toute la collection."
                : "Nos articles apparaîtront ici dès qu’ils seront disponibles."}
            </p>
            {!!listing.catalogSize && (
              <form action="/" method="get" onSubmit={(event) => {
                  event.preventDefault();
                  if (searchInput.current) searchInput.current.value = "";
                  updateFilters({ search: "", category: "", collection: "" });
              }}>
                {campaignInputs}
                {filters.sort !== "selection" && <input type="hidden" name="tri" value={filters.sort} />}
                <button type="submit" className="store-button secondary">Voir toute la collection</button>
              </form>
            )}
          </div>
        ) : (
          <>
            <StorefrontProductGrid
              products={listing.products}
              categories={categories}
              visualizationAvailable={listing.visualizationAvailable}
            />
            <StorefrontPagination
              path="/"
              page={listing.page}
              pageCount={listing.pageCount}
              filters={query}
              campaign={campaign}
            />
          </>
        )}
        </div>
      </section>
      <section
        className="store-shell store-brand-story"
        id="maison"
        aria-labelledby="maison-title"
      >
        <div className="store-signature">
          {/* Use the original ink as a transparent mask over the page. */}
          <svg className="absolute" width="0" height="0" aria-hidden="true">
            <defs>
              <filter id="store-signature-cutout" colorInterpolationFilters="sRGB">
                <feColorMatrix
                  type="matrix"
                  values="0 0 0 0 0
                          0 0 0 0 0
                          0 0 0 0 0
                          -0.2126 -0.7152 -0.0722 1 0"
                />
                <feComponentTransfer>
                  <feFuncA type="linear" slope="1.04" intercept="-0.04" />
                </feComponentTransfer>
              </filter>
            </defs>
          </svg>
          <Image
            src="/brand/lilideco-signature.png"
            width={1280}
            height={1280}
            alt="Passions et envies… by Lili"
            unoptimized
          />
        </div>
        <div>
          <p className="store-kicker">L’ESPRIT BY LILI</p>
          <h2 id="maison-title">
            Des passions.
            <br />
            Des envies.
          </h2>
          <p>
            {storeIdentity.name} réunit des pièces à
            découvrir au fil des envies. Retrouvez l’univers de la boutique et
            ses dernières nouveautés sur Instagram.
          </p>
          <a
            className="store-text-link"
            href={storeIdentity.instagram}
            target="_blank"
            rel="noopener noreferrer"
          >
            Découvrir @bylilideco <ArrowRight size={18} aria-hidden="true" />
          </a>
        </div>
      </section>
      {listing?.visualizationAvailable && (
        <section className="store-shell store-inspiration">
          <div>
            <p className="store-kicker">FAITES-LEUR UNE PLACE</p>
            <h2>Une place chez vous.</h2>
          </div>
          <div>
            <p>
              Retrouvez vos coups de cœur dans le panier. Pour visualiser les
              articles compatibles ensemble, sélectionnez jusqu’à trois articles,
              puis prenez une photo de votre intérieur et indiquez où les placer.
              Découvrez une proposition visuelle à échelle approximative.
            </p>
            <Link href="/panier" className="store-text-link">
              Composer mon intérieur <ArrowRight size={19} />
            </Link>
          </div>
        </section>
      )}
    </main>
  );
}

function ProductLinkLabel({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  return (
    <>
      <span className={pending ? "opacity-70 underline decoration-dotted underline-offset-4" : undefined}>
        {children}
      </span>
      <span className="store-sr-only" aria-live="polite">
        {pending ? "Ouverture de la fiche produit…" : ""}
      </span>
    </>
  );
}

function ProductCardPhoto({
  product,
  onOpen,
}: {
  product: StorefrontProduct;
  onOpen: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [failedPreviews, setFailedPreviews] = useState<string[]>([]);
  const staged = safeStorefrontUrl(product.stagedPhotoUrl);
  const animation = safeStorefrontUrl(product.animationUrl);
  const preview = [
    staged,
    hovered || focused ? animation : undefined,
  ].find((url) => url && !failedPreviews.includes(url));

  function failPreview(url: string) {
    setFailedPreviews((previous) =>
      previous.includes(url) ? previous : [...previous, url],
    );
  }

  return (
    <button
      type="button"
      className="store-product-photo-button"
      aria-label={`Découvrir ${product.name}`}
      onPointerEnter={(event) => setHovered(event.pointerType !== "touch")}
      onPointerLeave={() => setHovered(false)}
      onFocus={(event) =>
        setFocused(
          event.currentTarget.matches(":focus-visible") &&
            window.matchMedia("(hover: hover) and (pointer: fine)").matches,
        )
      }
      onBlur={() => setFocused(false)}
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onOpen();
      }}
    >
      <ProductImage product={product} />
      {preview && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={preview}
          ref={(image) => {
            // A broken staged image may have finished before hydration.
            if (image?.complete && !image.naturalWidth) failPreview(preview);
          }}
          className="store-product-preview"
          src={preview}
          alt=""
          loading={preview === staged ? "lazy" : "eager"}
          onError={() => failPreview(preview)}
        />
      )}
      {product.stock === 0 && (
        <span className="store-stock-badge">Épuisé</span>
      )}
    </button>
  );
}

export function StorefrontProductGrid({
  products,
  categories,
  visualizationAvailable,
}: {
  products: StorefrontProduct[];
  categories: StorefrontCategoryOption[];
  visualizationAvailable: boolean;
}) {
  const cart = useStorefrontCart();
  const track = useStorefrontMeasurement();
  const [selected, setSelected] = useState<StorefrontProduct | null>(null);
  const [notice, setNotice] = useState("");
  function add(product: StorefrontProduct) {
    const current =
      cart.lines.find((row) => row.productId === product.id)?.quantity ?? 0;
    if (current >= Math.min(99, product.stock ?? 99)) {
      setNotice("Vous avez déjà sélectionné toute la quantité disponible.");
      return;
    }
    cart.add(product.id, Math.min(99, product.stock ?? 99));
    track({ name: "cart_item_added", productId: product.id, categoryId: measurementProductCategory(product) });
    setNotice(`${product.name} a été ajouté à votre panier.`);
  }
  return (
    <>
      <div className="store-product-grid">
        {products.map((product) => (
          <article className="store-product-card" key={product.id}>
            <ProductCardPhoto
              product={product}
              onOpen={() => {
                setSelected(product);
                track({ name: "product_viewed", productId: product.id, categoryId: measurementProductCategory(product) });
              }}
            />
            <div className="store-product-info">
              <p className="store-product-category">
                {product.collection ||
                  storefrontCategoryLabel(resolveStorefrontCategory(product), categories)}
              </p>
              <h3 className="store-product-title">
                <Link href={productPath(product.id)} prefetch={false}>
                  <ProductLinkLabel>{product.name}</ProductLinkLabel>
                </Link>
              </h3>
              <p className="store-product-price">{productPrice(product)}</p>
              <p className="store-product-material">
                {product.material || productDimensions(product)}
              </p>
              <div className="store-product-actions">
                <button
                  className="store-add"
                  disabled={product.stock !== null && product.stock <= 0}
                  onClick={() => add(product)}
                  aria-label={`Ajouter ${product.name} au panier`}
                >
                  <Plus size={17} />
                  Panier
                </button>
                {visualizationAvailable && (
                  product.visualizationAvailable && product.stock !== 0 ? (
                    <VisualizationLink
                      className="store-visual-link"
                      productIds={[product.id]}
                    >
                      <ScanLine size={16} />
                      Visualiser
                    </VisualizationLink>
                  ) : (
                    <span className="store-unavailable-action">
                      <button
                        className="store-visual-link"
                        disabled
                        aria-describedby={`unavailable-${product.id}`}
                      >
                        <ScanLine size={16} />
                        Visualiser
                      </button>
                      <small id={`unavailable-${product.id}`}>
                        Indisponible actuellement
                      </small>
                    </span>
                  )
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
      <div
        className={`store-toast ${notice ? "visible" : ""}`}
        role="status"
        aria-live="polite"
      >
        {notice && (
          <>
            <Check size={17} />
            <span>{notice}</span>
            <Link href="/panier">Voir le panier</Link>
            <button
              aria-label="Fermer la notification"
              onClick={() => setNotice("")}
            >
              <X size={16} />
            </button>
          </>
        )}
      </div>
      {selected && (
        <ProductDialog
          key={selected.id}
          product={selected}
          available={visualizationAvailable}
          onClose={() => setSelected(null)}
          onAdd={() => add(selected)}
        />
      )}
    </>
  );
}

function ProductDialog({
  product,
  available,
  onClose,
  onAdd,
}: {
  product: StorefrontProduct;
  available: boolean;
  onClose: () => void;
  onAdd: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  const buyUrl = safeStorefrontUrl(product.buyUrl);
  return (
    <dialog
      ref={dialog}
      className="store-dialog"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      aria-labelledby="store-detail-title"
    >
      <div className="store-dialog-toolbar">
        <button
          type="button"
          className="store-dialog-close"
          onClick={() => dialog.current?.close()}
          aria-label="Fermer les détails"
        >
          <X size={22} aria-hidden="true" />
        </button>
      </div>
      <div className="store-dialog-content">
        <div className="store-dialog-media">
          <ProductGallery product={product} eager showStagedFirst />
        </div>
        <div className="store-detail-copy">
          <h2 id="store-detail-title">{product.name}</h2>
          <p className="store-detail-price">{productPrice(product)}</p>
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
            <div>
              <dt>Disponibilité</dt>
              <dd>
                {product.stock === null
                  ? "À confirmer auprès de la boutique"
                  : product.stock <= 0
                    ? "Épuisé"
                    : `${product.stock} disponible${product.stock > 1 ? "s" : ""}`}
              </dd>
            </div>
          </dl>
          <button
            type="button"
            className="store-button"
            onClick={() => {
              onAdd();
              dialog.current?.close();
            }}
            disabled={product.stock !== null && product.stock <= 0}
          >
            <Plus size={18} aria-hidden="true" />
            Ajouter au panier
          </button>
          {available && (
            product.visualizationAvailable && product.stock !== 0 ? (
              <VisualizationLink
                className="store-button secondary"
                productIds={[product.id]}
              >
                <ScanLine size={18} aria-hidden="true" />
                Visualiser chez moi
              </VisualizationLink>
            ) : (
              <p className="store-muted">
                La visualisation n’est pas disponible pour cet article actuellement.
              </p>
            )
          )}
          <Link className="store-text-link" href={productPath(product.id)} prefetch={false}>
            <ProductLinkLabel>Ouvrir la fiche produit</ProductLinkLabel>
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {buyUrl && (
            <a
              className="store-text-link"
              href={buyUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Voir chez la boutique partenaire <ArrowRight size={16} aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </dialog>
  );
}
