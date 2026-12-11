"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Check } from "lucide-react";
import {
  formatDinarAmount,
  ORDER_DELIVERY_FEE_CENTS,
  orderRequestSchema,
  type CheckoutAvailability,
  type OrderReceipt,
} from "@/lib/checkout";
import { useStorefrontCart } from "@/lib/storefront-cart";
import { cartQuantity, productPrice } from "@/lib/storefront";
import { storeIdentity } from "@/lib/site";
import { useStorefrontCatalog } from "./catalog-state";
import { CatalogError, CatalogLoading } from "./storefront-catalog";
import { useStorefrontMeasurement } from "./storefront-measurement";
import styles from "./storefront-checkout.module.css";

const fields = [
  {
    name: "fullName",
    label: "Nom et prénom",
    placeholder: "Ex. Amel Ben Ali",
    autocomplete: "name",
    type: "text",
    max: 100,
    required: true,
  },
  {
    name: "phone",
    label: "Téléphone",
    placeholder: "Ex. +216 22 000 000",
    autocomplete: "tel",
    type: "tel",
    max: 30,
    required: true,
  },
  {
    name: "city",
    label: "Ville",
    placeholder: "Ex. Tunis",
    autocomplete: "address-level2",
    type: "text",
    max: 100,
    required: true,
  },
  {
    name: "email",
    label: "Email (facultatif)",
    placeholder: "nom@exemple.tn",
    autocomplete: "email",
    type: "email",
    max: 254,
    required: false,
  },
  {
    name: "address",
    label: "Adresse (facultatif)",
    placeholder: "Rue, numéro, code postal",
    autocomplete: "street-address",
    type: "text",
    max: 400,
    required: false,
  },
] as const;

export function StorefrontCheckout({
  availability,
}: {
  availability: CheckoutAvailability;
}) {
  const cart = useStorefrontCart();
  const track = useStorefrontMeasurement();
  const { catalog, error: catalogueError, retry } = useStorefrontCatalog();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (receipt) successRef.current?.focus();
  }, [receipt]);
  const submission = useRef<{ fingerprint: string; key: string } | null>(null);
  const items = cart.lines.map((line) => ({
    ...line,
    product: catalog?.products.find((product) => product.id === line.productId),
  }));
  const pricesKnown = items.every(
    (item) =>
      item.product?.currency === "TND" &&
      item.product.priceCents !== null &&
      Number.isSafeInteger(item.product.priceCents) &&
      item.product.priceCents >= 0,
  );
  const subtotal = items.reduce(
    (sum, item) => sum + (item.product?.priceCents ?? 0) * item.quantity,
    0,
  );
  const total = subtotal + ORDER_DELIVERY_FEE_CENTS;
  const canShowTotal = pricesKnown && Number.isSafeInteger(total);
  const invalidSelection = items.some(
    (item) =>
      !item.product ||
      (item.product.stock !== null && item.quantity > item.product.stock),
  );
  const count = cartQuantity(cart.lines);
  const canMeasureCheckout = Boolean(
    availability.available &&
    cart.ready &&
    catalog &&
    !catalogueError &&
    !invalidSelection &&
    !receipt,
  );
  useEffect(() => {
    if (!canMeasureCheckout || !count) return;
    track({
      name: "checkout_started",
      size: count === 1 ? "1" : count <= 3 ? "2-3" : "4+",
    });
  }, [track, canMeasureCheckout, count]);

  function report(message: string, errors: Record<string, string> = {}) {
    setError(message);
    setFieldErrors(errors);
    requestAnimationFrame(() => errorRef.current?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !availability.available) return;
    const data = new FormData(event.currentTarget);
    const payload = {
      ...Object.fromEntries(
        fields.map((field) => [
          field.name,
          String(data.get(field.name) ?? "").trim(),
        ]),
      ),
      note: String(data.get("note") ?? "").trim(),
      consent: data.get("consent") === "on",
      website: String(data.get("website") ?? ""),
      items: cart.lines,
    };
    const fingerprint = JSON.stringify(payload);
    if (submission.current?.fingerprint !== fingerprint) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6]! & 15) | 64;
      bytes[8] = (bytes[8]! & 63) | 128;
      const hex = Array.from(bytes, (value) =>
        value.toString(16).padStart(2, "0"),
      ).join("");
      submission.current = {
        fingerprint,
        key: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
      };
    }
    const parsed = orderRequestSchema.safeParse({
      ...payload,
      idempotencyKey: submission.current.key,
    });
    if (!parsed.success) {
      report(
        "Vérifiez les champs indiqués avant de continuer.",
        Object.fromEntries(
          parsed.error.issues.map((issue) => [
            String(issue.path[0]),
            issue.message,
          ]),
        ),
      );
      return;
    }
    setSending(true);
    setError("");
    setFieldErrors({});
    try {
      const response = await fetch("/api/storefront/orders", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const result = (await response.json()) as OrderReceipt & {
        detail?: string;
        fields?: Record<string, string>;
      };
      if (!response.ok || !result.recorded || !result.reference) {
        report(
          result.detail ?? "La demande n’a pas abouti. Réessayez.",
          result.fields,
        );
        return;
      }
      setReceipt(result);
      track({ name: "order_request_recorded" }, parsed.data.idempotencyKey);
    } catch {
      report(
        "La connexion a été interrompue. Réessayez sans fermer cette page : votre demande ne sera pas créée en double.",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <main className={`storefront store-page ${styles.page}`}>
      <div className={`store-shell ${styles.shell}`}>
        <Link href="/panier" className={`store-back ${styles.back}`}>
          <ArrowLeft size={16} aria-hidden="true" /> Revenir à mon panier
        </Link>
        <div className={styles.layout}>
          <div className={styles.intro}>
            <p className="store-kicker">{storeIdentity.name}</p>
            <h1>Demander une commande</h1>
            <p>
              La boutique vous recontactera pour confirmer votre sélection et
              organiser la livraison.
            </p>
            <Image
              className={styles.image}
              src={storeIdentity.heroImage.url}
              alt=""
              width={storeIdentity.heroImage.width}
              height={storeIdentity.heroImage.height}
              sizes="(max-width: 799px) 0px, 320px"
            />
          </div>
          {receipt ? (
            <section className={styles.panel} role="status">
              <Check size={25} aria-hidden="true" />
              <h2 ref={successRef} tabIndex={-1} className="mt-3">
                Votre demande est enregistrée.
              </h2>
              <p className="mt-3">
                Référence <strong>{receipt.reference}</strong>
              </p>
              <p className="mt-3">
                {storeIdentity.name} vous recontactera pour confirmer les
                articles, le montant final et les modalités. Aucun paiement n’a
                été effectué et les articles ne sont pas encore réservés.
              </p>
              <p className="mt-3">Votre sélection reste dans votre panier.</p>
              <Link className="store-button mt-6" href="/#collection">
                Continuer ma découverte
              </Link>
            </section>
          ) : catalogueError ? (
            <CatalogError error={catalogueError} retry={retry} />
          ) : !catalog || !cart.ready ? (
            <CatalogLoading />
          ) : !cart.lines.length ? (
            <section className={styles.panel}>
              <h2>Votre panier est encore vide.</h2>
              <Link href="/#collection" className="store-button mt-6">
                Découvrir la collection
              </Link>
            </section>
          ) : (
            <form
              onSubmit={submit}
              noValidate
              className={styles.panel}
              aria-labelledby="checkout-heading"
            >
              <h2 id="checkout-heading">Vos coordonnées</h2>
              <p className={`mt-2 ${styles.hint}`}>
                Les champs marqués d’un * sont obligatoires.
              </p>
              {error && (
                <div
                  ref={errorRef}
                  tabIndex={-1}
                  role="alert"
                  className="mt-4 rounded-md border border-error p-4 text-error"
                >
                  <p>{error}</p>
                  {Object.keys(fieldErrors).length > 0 && (
                    <ul className="mt-2 list-disc pl-5">
                      {Object.entries(fieldErrors).map(([field, message]) => (
                        <li key={field}>
                          {[
                            ...fields.map((item) => item.name),
                            "note",
                            "consent",
                            "items",
                          ].includes(field) ? (
                            <a className="link" href={`#checkout-${field}`}>
                              {message}
                            </a>
                          ) : (
                            message
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {!availability.available && (
                <div className={styles.notice} role="status">
                  <p>{availability.reason}</p>
                  <a
                    className="link mt-2 inline-block py-2"
                    href={`tel:${storeIdentity.telephone}`}
                  >
                    Appeler {storeIdentity.name} au +216 22 300 600
                  </a>
                </div>
              )}
              <fieldset
                disabled={sending || !availability.available}
                className={styles.fieldset}
              >
                <legend className="sr-only">Coordonnées pour la demande</legend>
                <div className={styles.fields}>
                  {fields.map((field) => (
                    <div
                      key={field.name}
                      className={
                        field.name === "address" ? styles.fullField : undefined
                      }
                    >
                      <label htmlFor={`checkout-${field.name}`}>
                        {field.label}
                        {field.required && <span aria-hidden="true"> *</span>}
                      </label>
                      <input
                        id={`checkout-${field.name}`}
                        name={field.name}
                        type={field.type}
                        autoComplete={field.autocomplete}
                        maxLength={field.max}
                        placeholder={field.placeholder}
                        required={field.required}
                        aria-invalid={Boolean(fieldErrors[field.name])}
                        aria-describedby={
                          fieldErrors[field.name]
                            ? `checkout-error-${field.name}`
                            : undefined
                        }
                      />
                      {fieldErrors[field.name] && (
                        <p
                          id={`checkout-error-${field.name}`}
                          className={styles.fieldError}
                        >
                          {fieldErrors[field.name]}
                        </p>
                      )}
                    </div>
                  ))}
                  <div className={styles.fullField}>
                    <label htmlFor="checkout-note">
                      Une précision ? (facultatif)
                    </label>
                    <textarea
                      id="checkout-note"
                      name="note"
                      rows={2}
                      maxLength={1000}
                      placeholder="Informations utiles pour la livraison…"
                      aria-invalid={Boolean(fieldErrors.note)}
                      aria-describedby={
                        fieldErrors.note ? "checkout-error-note" : undefined
                      }
                    />
                    {fieldErrors.note && (
                      <p id="checkout-error-note" className={styles.fieldError}>
                        {fieldErrors.note}
                      </p>
                    )}
                  </div>
                  <div hidden aria-hidden="true">
                    <label htmlFor="checkout-website">Site web</label>
                    <input
                      id="checkout-website"
                      name="website"
                      tabIndex={-1}
                      autoComplete="off"
                    />
                  </div>
                </div>
                <aside
                  className={styles.summary}
                  aria-label="Récapitulatif de votre demande"
                  id="checkout-items"
                  tabIndex={-1}
                >
                  <h3>Votre sélection</h3>
                  <ul className={styles.items}>
                    {items.map(({ productId, product, quantity }) => (
                      <li key={productId} className={styles.summaryRow}>
                        <div>
                          <p>{product?.name ?? "Article indisponible"}</p>
                          <p className={styles.hint}>
                            Quantité · {quantity}
                            {product?.stock === null
                              ? " · Disponibilité à confirmer"
                              : ""}
                          </p>
                        </div>
                        <strong>
                          {product ? productPrice(product, quantity) : "—"}
                        </strong>
                      </li>
                    ))}
                  </ul>
                  <dl className={styles.totals}>
                    <div className={styles.summaryRow}>
                      <dt>Sous-total des articles</dt>
                      <dd>
                        {pricesKnown && Number.isSafeInteger(subtotal)
                          ? productPrice({
                              priceCents: subtotal,
                              currency: "TND",
                            })
                          : "À confirmer"}
                      </dd>
                    </div>
                    <div className={styles.summaryRow}>
                      <dt>Frais de livraison</dt>
                      <dd>{formatDinarAmount(ORDER_DELIVERY_FEE_CENTS)}</dd>
                    </div>
                    <div className={`${styles.summaryRow} ${styles.total}`}>
                      <dt>Total indicatif, livraison incluse</dt>
                      <dd>
                        {canShowTotal
                          ? productPrice({ priceCents: total, currency: "TND" })
                          : "À confirmer"}
                      </dd>
                    </div>
                  </dl>
                  {invalidSelection && (
                    <p className={styles.fieldError} role="alert">
                      Votre sélection a changé.{" "}
                      <Link href="/panier" className="link">
                        Actualisez votre panier
                      </Link>{" "}
                      avant de continuer.
                    </p>
                  )}
                </aside>
                <div>
                  <label className={styles.consent} htmlFor="checkout-consent">
                    <input
                      type="checkbox"
                      id="checkout-consent"
                      name="consent"
                      required
                      aria-invalid={Boolean(fieldErrors.consent)}
                      aria-describedby={
                        fieldErrors.consent
                          ? "checkout-error-consent"
                          : undefined
                      }
                    />
                    <span>
                      J’ai lu les{" "}
                      <Link
                        className="link"
                        href="/terms"
                        target="_blank"
                        rel="noreferrer"
                      >
                        conditions d’utilisation
                      </Link>{" "}
                      et la{" "}
                      <Link
                        className="link"
                        href="/privacy"
                        target="_blank"
                        rel="noreferrer"
                      >
                        politique de confidentialité
                      </Link>
                      .
                    </span>
                  </label>
                  {fieldErrors.consent && (
                    <p
                      id="checkout-error-consent"
                      className={styles.fieldError}
                    >
                      {fieldErrors.consent}
                    </p>
                  )}
                </div>
                <button
                  className={styles.submit}
                  type="submit"
                  disabled={
                    sending || invalidSelection || !availability.available
                  }
                >
                  {sending
                    ? "Enregistrement en cours…"
                    : "Transmettre ma demande"}
                  <ArrowUpRight size={18} aria-hidden="true" />
                </button>
              </fieldset>
              <p className={`mt-3 ${styles.hint}`}>
                Vos coordonnées servent au traitement de cette demande. Aucun
                paiement ne vous sera demandé à cette étape.
              </p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
