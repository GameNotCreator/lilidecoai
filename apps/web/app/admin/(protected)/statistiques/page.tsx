import type { Metadata } from "next";
import Link from "next/link";
import { Activity, ClipboardList, MonitorSmartphone } from "lucide-react";

import { requireAdminPage } from "@/lib/server/admin-auth";
import {
  statisticsOrganization,
  storefrontOrderStatistics,
  storefrontStatisticsLabels,
} from "@/lib/server/admin-storefront-statistics";
import {
  statisticsDays,
  statisticsPeriod,
  storefrontAudienceReport,
  type AudienceReport,
} from "@/lib/server/storefront-analytics-report";
import { storefrontAnalyticsDestination } from "@/lib/server/storefront-measurement-config";
import styles from "./statistics.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Statistiques" };

const numberFormat = new Intl.NumberFormat("fr-FR");
const percentFormat = new Intl.NumberFormat("fr-FR", { style: "percent" });
const dateFormat = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function formatDay(day: string) {
  return dateFormat.format(new Date(`${day}T00:00:00.000Z`));
}

export default async function StatisticsPage({
  searchParams,
}: {
  searchParams: Promise<{ jours?: string | string[] }>;
}) {
  await requireAdminPage("/admin/statistiques");
  const period = statisticsPeriod((await searchParams).jours);
  const collecting = Boolean(storefrontAnalyticsDestination());
  const organization = statisticsOrganization();
  const [orders, audience] = await Promise.all([
    storefrontOrderStatistics(organization, period).catch(() => null),
    storefrontAudienceReport(period),
  ]);
  const labels =
    audience.status === "available"
      ? await storefrontStatisticsLabels(organization, audience.report).catch(
          () => null,
        )
      : null;
  const report = audience.status === "available" ? audience.report : null;

  return (
    <>
      <header className="bo-head">
        <div>
          <h1>Statistiques de la boutique</h1>
          <p>
            Du {formatDay(period.dates[0]!)} au{" "}
            {formatDay(period.dates.at(-1)!)}
            {" · "}Jours UTC
          </p>
        </div>
        <nav className={styles.period} aria-label="Période des statistiques">
          {statisticsDays.map((days) => (
            <Link
              key={days}
              href={`/admin/statistiques?jours=${days}`}
              className={`bo-button ${days === period.days ? "bo-button-primary" : "bo-button-ghost"}`}
              aria-current={days === period.days ? "page" : undefined}
              prefetch={false}
              replace
            >
              {days} jours
            </Link>
          ))}
        </nav>
      </header>

      <div className="bo-stat-grid">
        <article className="bo-stat">
          <span className="bo-stat-icon">
            <Activity size={18} aria-hidden="true" />
          </span>
          <strong>
            {report
              ? numberFormat.format(report.visits)
              : audience.status === "empty"
                ? "0"
                : "—"}
          </strong>
          <span className="bo-stat-label">Visites mesurées</span>
          <small>Avec accord de mesure d’audience</small>
        </article>
        <article className="bo-stat">
          <span className="bo-stat-icon">
            <MonitorSmartphone size={18} aria-hidden="true" />
          </span>
          <strong>
            {report
              ? percentFormat.format(report.smallScreen / report.visits)
              : "—"}
          </strong>
          <span className="bo-stat-label">Visites sur petit écran</span>
          <small>Sur les visites mesurées</small>
        </article>
        <article className="bo-stat">
          <span className="bo-stat-icon">
            <ClipboardList size={18} aria-hidden="true" />
          </span>
          <strong>{orders ? numberFormat.format(orders.total) : "—"}</strong>
          <span className="bo-stat-label">Demandes de commande</span>
          <small>Toutes les demandes encore conservées</small>
        </article>
      </div>

      {audience.status === "unconfigured" && (
        <section
          className="bo-alert bo-alert-warning"
          aria-label="Configuration de la fréquentation"
        >
          <p>
            {collecting
              ? "La collecte est configurée. Renseignez l’identifiant du compte Cloudflare et le jeton de lecture Analytics pour afficher la fréquentation."
              : "La mesure d’audience est désactivée. Configurez le Worker Cloudflare et l’accès en lecture à Analytics Engine pour afficher la fréquentation."}
          </p>
        </section>
      )}
      {audience.status === "empty" && (
        <section className="bo-alert" aria-label="Fréquentation">
          <p>
            {collecting
              ? "Aucune visite mesurée sur cette période. Les données apparaissent après les premières visites ayant accepté la mesure."
              : "Aucune visite mesurée sur cette période. La collecte est désactivée."}
          </p>
        </section>
      )}
      {audience.status === "unavailable" && (
        <section
          className="bo-alert bo-alert-warning"
          aria-label="Fréquentation"
        >
          <p>
            La fréquentation est momentanément indisponible. Rechargez la page
            pour réessayer.
          </p>
        </section>
      )}

      {report && (
        <>
          {!collecting && (
            <div className="bo-alert bo-alert-warning">
              <p>
                La collecte est désactivée. Les chiffres proviennent des visites
                déjà enregistrées.
              </p>
            </div>
          )}
          {report.sampled && (
            <div className="bo-alert bo-alert-warning">
              <p>
                Cloudflare a échantillonné des événements sur cette période. Les
                nombres de visites sont partiels.
              </p>
            </div>
          )}
          <DailyVisits days={report.daily} />
          <div className={styles.columns}>
            <Ranking
              title="Étapes du parcours"
              description="Une même visite peut apparaître à plusieurs étapes."
              items={report.funnel}
            />
            <Ranking
              title="Canaux d’arrivée"
              description="Origine des visites mesurées."
              items={report.sources}
            />
          </div>
          <div className={styles.columns}>
            <Ranking
              title="Articles les plus consultés"
              items={report.products.map(({ productId, visits }) => ({
                label:
                  labels?.products.get(productId) ??
                  `Article ${productId.slice(0, 8)}`,
                href: labels?.products.has(productId)
                  ? `/admin/produits/${productId}`
                  : undefined,
                visits,
              }))}
            />
            <Ranking
              title="Articles les plus ajoutés au panier"
              items={report.cartProducts.map(({ productId, visits }) => ({
                label:
                  labels?.products.get(productId) ??
                  `Article ${productId.slice(0, 8)}`,
                href: labels?.products.has(productId)
                  ? `/admin/produits/${productId}`
                  : undefined,
                visits,
              }))}
            />
          </div>
          <Ranking
            title="Catégories les plus consultées"
            items={report.categories.map(({ categoryId, visits }) => ({
              label: labels?.categories.get(categoryId) ?? categoryId,
              visits,
            }))}
          />
        </>
      )}

      <section className="bo-panel">
        <div className="bo-panel-head">
          <div>
            <h2>Suivi des demandes de commande</h2>
            <p>Statuts actuels des demandes reçues sur la période.</p>
          </div>
          <Link className="bo-button bo-button-ghost" href="/admin/commandes">
            Voir les demandes
          </Link>
        </div>
        {orders ? (
          <dl className={styles.orders}>
            {orders.statuses.map(({ label, count }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{numberFormat.format(count)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="bo-empty">
            Les demandes sont momentanément indisponibles.
          </p>
        )}
      </section>
    </>
  );
}

function Ranking({
  title,
  description,
  items,
}: {
  title: string;
  description?: string;
  items: { label: string; visits: number; href?: string }[];
}) {
  const maximum = Math.max(1, ...items.map(({ visits }) => visits));
  return (
    <section className="bo-panel">
      <div className="bo-panel-head">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
      </div>
      {items.length ? (
        <ul className={styles.ranking}>
          {items.map(({ label, visits, href }, index) => (
            <li key={href ?? `${index}:${label}`}>
              <span>{href ? <Link href={href}>{label}</Link> : label}</span>
              <strong>
                {numberFormat.format(visits)}{" "}
                <span>{visits > 1 ? "visites" : "visite"}</span>
              </strong>
              <span className={styles.track} aria-hidden="true">
                <span style={{ width: `${(visits / maximum) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="bo-empty">Aucune activité mesurée sur cette période.</p>
      )}
    </section>
  );
}

function DailyVisits({ days }: { days: AudienceReport["daily"] }) {
  const maximum = Math.max(1, ...days.map(({ visits }) => visits));
  return (
    <section className="bo-panel">
      <div className="bo-panel-head">
        <div>
          <h2>Fréquentation par jour</h2>
          <p>Visites mesurées chaque jour, en UTC.</p>
        </div>
      </div>
      <div className={styles.chart} aria-hidden="true">
        <div className={styles.chartAxis}>
          <span>{numberFormat.format(maximum)}</span>
          <span>0</span>
        </div>
        <div className={styles.chartPlot}>
          <div className={styles.chartBars}>
            {days.map(({ day, visits }) => (
              <span
                key={day}
                title={`${formatDay(day)} · ${numberFormat.format(visits)}`}
                style={{ height: `${(visits / maximum) * 100}%` }}
              />
            ))}
          </div>
          <div className={styles.chartDates}>
            <span>{formatDay(days[0]!.day)}</span>
            <span>{formatDay(days[Math.floor(days.length / 2)]!.day)}</span>
            <span>{formatDay(days.at(-1)!.day)}</span>
          </div>
        </div>
      </div>
      <details className={styles.dailyDetails}>
        <summary>Afficher les chiffres par jour</summary>
        <table className="bo-table">
          <thead>
            <tr>
              <th scope="col">Jour (UTC)</th>
              <th scope="col" className="bo-numeric">
                Visites
              </th>
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map(({ day, visits }) => (
              <tr key={day}>
                <td>
                  <time dateTime={day}>{formatDay(day)}</time>
                </td>
                <td className="bo-numeric">{numberFormat.format(visits)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
