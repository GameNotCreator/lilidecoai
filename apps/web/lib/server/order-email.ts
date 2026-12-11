import "server-only";
import { z } from "zod";
import { formatDinarAmount } from "../checkout";
import { productPrice } from "../storefront";
import { replaceLegacyStoreName, storeIdentity } from "../site";
import type { OrderRequestDocument } from "./order-requests";

export function orderEmailConfiguration() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();
  const to = process.env.ORDER_EMAIL_TO?.trim();
  const senderEmail = from?.match(/<([^<>]+)>$/)?.[1] ?? from;
  if (
    !apiKey ||
    !from ||
    /[\r\n]/.test(from) ||
    !z.email().safeParse(senderEmail).success ||
    !z.email().safeParse(to).success
  )
    return null;
  const senderNameEnd = from.lastIndexOf("<");
  const brandedSender =
    senderNameEnd > 0
      ? replaceLegacyStoreName(from.slice(0, senderNameEnd)) +
        from.slice(senderNameEnd)
      : from;
  return { apiKey, from: brandedSender, to: to! };
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );

const emailDate = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeZone: "Africa/Tunis",
});
const wrapText =
  "overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";

function renderOrderEmail(order: OrderRequestDocument) {
  const { customer } = order;
  const amount = (
    value: number | null | undefined,
    fallback = "À confirmer",
  ) => (value == null ? fallback : escapeHtml(formatDinarAmount(value)));
  const multiline = (value: string) =>
    escapeHtml(value).replace(/\r\n?|\n/g, "<br>");
  const itemCell = `padding:12px 8px;border-bottom:1px solid #dfddd5;vertical-align:top;${wrapText}`;
  const articleRows = order.items
    .map(
      (item) => `
        <tr>
          <td style="${itemCell}">
            <strong>${escapeHtml(item.name)}</strong>
            <div style="margin-top:4px;color:#555e5a;font-size:13px">
              ${item.unitPriceCents == null ? "Prix unitaire sur demande" : `${amount(item.unitPriceCents)} / unité`}
            </div>
            ${item.stockToConfirm ? '<div style="color:#555e5a;font-size:13px">Stock à confirmer</div>' : ""}
          </td>
          <td align="center" style="${itemCell}">${item.quantity}</td>
          <td align="right" style="${itemCell}"><strong>
            ${amount(item.unitPriceCents == null ? null : item.unitPriceCents * item.quantity, "Sur demande")}
          </strong></td>
        </tr>`,
    )
    .join("");
  const contactLink = "color:#17443f;text-decoration:underline";
  const phone = escapeHtml(customer.phone);
  const email = escapeHtml(customer.email);
  const detailsHeading =
    "margin:0 0 8px;font:700 20px/1.2 Georgia,serif;color:#17443f";

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Nouvelle demande de commande</title>
</head>
<body style="margin:0;padding:0;background:#f7f6f2;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f7f6f2">
    <tr>
      <td align="center" style="padding:20px 8px">
        <!--[if mso]><table role="presentation" width="640" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"
          style="max-width:640px;border:1px solid #dfddd5;background:#fffefa;color:#202b28;font:15px/1.45 Arial,sans-serif">
          <tr>
            <td bgcolor="#17443f" style="padding:26px 20px;color:#fffefa">
              <p style="margin:0 0 8px;color:#e4cb99;font-size:12px;font-weight:bold;letter-spacing:1.5px">${escapeHtml(storeIdentity.name)}</p>
              <h1 style="margin:0;font:400 32px/1.15 Georgia,serif">Nouvelle demande de commande</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:20px">
              <p style="margin:0 0 3px;font-size:17px;font-weight:bold;color:#17443f;${wrapText}">${escapeHtml(order.reference)}</p>
              <p style="margin:0;color:#555e5a;font-size:14px">Reçue le ${emailDate.format(order.createdAt)}</p>
              <p style="margin:12px 0 22px;color:#555e5a;font-size:14px">Confirmez la disponibilité et les modalités avec le client. Aucun paiement ni réservation de stock.</p>

              <h2 style="${detailsHeading}">Articles</h2>
              <table aria-label="Articles demandés" width="100%" cellspacing="0" cellpadding="0" border="0"
                style="table-layout:fixed;border-collapse:collapse;font:14px/1.4 Arial,sans-serif">
                <thead style="background:#f2f0e9">
                  <tr>
                    <th scope="col" width="52%" align="left" style="padding:8px">Article</th>
                    <th scope="col" width="14%" align="center" style="padding:8px">Qté</th>
                    <th scope="col" width="34%" align="right" style="padding:8px">Montant</th>
                  </tr>
                </thead>
                <tbody>${articleRows}</tbody>
              </table>

              <table aria-label="Récapitulatif des montants" width="100%" cellspacing="0" cellpadding="0" border="0"
                style="table-layout:fixed;margin-top:12px;border-collapse:collapse;font:14px/1.4 Arial,sans-serif">
                <tr>
                  <th scope="row" width="66%" align="left" style="padding:6px 8px;font-weight:normal">Sous-total des articles</th>
                  <td align="right" style="padding:6px 8px;${wrapText}">${amount(order.subtotalCents)}</td>
                </tr>
                <tr>
                  <th scope="row" align="left" style="padding:6px 8px;font-weight:normal">Frais de livraison</th>
                  <td align="right" style="padding:6px 8px;${wrapText}">${amount(order.deliveryFeeCents)}</td>
                </tr>
                <tr style="background:#e8efeb;color:#17443f">
                  <th scope="row" align="left" style="padding:10px 8px">Total indicatif</th>
                  <td align="right" style="padding:10px 8px;${wrapText}"><strong>${amount(order.totalCents)}</strong></td>
                </tr>
              </table>

              <h2 style="${detailsHeading};margin-top:24px">Coordonnées du client</h2>
              <p style="margin:0 0 4px;${wrapText}"><strong>${escapeHtml(customer.fullName)}</strong></p>
              <p style="margin:0 0 4px;${wrapText}">Téléphone · <a href="tel:${customer.phone.replace(/[^+\d]/g, "")}" style="${contactLink}">${phone}</a></p>
              <p style="margin:0;${wrapText}">Email · ${email ? `<a href="mailto:${email}" style="${contactLink}">${email}</a>` : "Non renseigné"}</p>

              <h2 style="${detailsHeading};margin-top:20px">Adresse de livraison</h2>
              <p style="margin:0;padding:12px;background:#f7f6f2;${wrapText}">
                ${customer.address ? multiline(customer.address) : "Adresse à préciser"}<br>${escapeHtml(customer.city)}
              </p>
              ${
                customer.note
                  ? `
                <h2 style="${detailsHeading};margin-top:20px">Message du client</h2>
                <p style="margin:0;${wrapText}">${multiline(customer.note)}</p>
              `
                  : ""
              }
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildOrderNotification(order: OrderRequestDocument) {
  const lines = order.items.map(
    (item) =>
      `${item.quantity} × ${item.name} — ${productPrice({ priceCents: item.unitPriceCents, currency: "TND" }, item.quantity)}`,
  );
  const summary =
    order.subtotalCents === null
      ? "À confirmer"
      : productPrice({ priceCents: order.subtotalCents, currency: "TND" });
  const total =
    order.totalCents == null
      ? "À confirmer"
      : productPrice({ priceCents: order.totalCents, currency: "TND" });
  const text = [
    `Nouvelle demande ${storeIdentity.name} — ${order.reference}`,
    "À confirmer avec le client. Aucun paiement ni réservation de stock.",
    "",
    `Nom : ${order.customer.fullName}`,
    `Téléphone : ${order.customer.phone}`,
    `Ville : ${order.customer.city}`,
    `Email : ${order.customer.email || "Non renseigné"}`,
    `Adresse : ${order.customer.address || "À préciser"}`,
    "",
    ...lines,
    "",
    `Montant indicatif des articles : ${summary}`,
    ...(order.deliveryFeeCents === undefined
      ? [
          "Disponibilité, livraison, frais éventuels et mode de paiement à confirmer.",
        ]
      : [
          `Frais de livraison : ${formatDinarAmount(order.deliveryFeeCents)}`,
          `Total indicatif avec livraison : ${total}`,
          "Disponibilité, modalités de livraison et mode de paiement à confirmer.",
        ]),
    ...(order.customer.note
      ? ["", `Commentaire : ${order.customer.note}`]
      : []),
  ].join("\n");
  return {
    subject: `${storeIdentity.name} — Demande ${order.reference}`,
    text,
    html:
      order.notification.templateVersion === 1
        ? `<div style="font-family:Arial,sans-serif;color:#171717;line-height:1.6;max-width:680px"><h1 style="font-size:24px">Nouvelle demande ${escapeHtml(storeIdentity.name)}</h1><p style="white-space:pre-wrap">${escapeHtml(text)}</p></div>`
        : renderOrderEmail(order),
  };
}

export async function sendOrderNotification(
  order: OrderRequestDocument,
): Promise<string> {
  const config = orderEmailConfiguration();
  if (!config) throw new Error("order-email-not-configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `bylilideco-order/${order.id}`,
    },
    body: JSON.stringify({
      from: config.from,
      to: [config.to],
      ...buildOrderNotification(order),
      ...(order.customer.email ? { reply_to: order.customer.email } : {}),
    }),
    signal: AbortSignal.timeout(12_000),
    redirect: "error",
  });
  // Do not persist or log provider bodies: they can contain personal data.
  if (!response.ok) throw new Error("order-email-provider-error");
  const body = (await response.json()) as { id?: unknown };
  if (typeof body.id !== "string" || !body.id)
    throw new Error("order-email-invalid-response");
  return body.id;
}
