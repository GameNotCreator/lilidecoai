"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { adminApi, type AdminTaxonomy } from "@/lib/admin-client";
import type { StorefrontTaxonomyOption } from "@/lib/storefront-categories";

type Kind = keyof AdminTaxonomy;
type Edit = { kind: Kind; id?: string; label?: string; archived?: boolean };

export function CatalogTaxonomy({
  initialTaxonomy,
}: {
  initialTaxonomy: AdminTaxonomy;
}) {
  const [taxonomy, setTaxonomy] = useState(initialTaxonomy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const inFlight = useRef(false);

  async function save(change: Edit) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await adminApi<{ taxonomy: AdminTaxonomy }>(
        "/products/taxonomy",
        {
          method: change.id ? "PATCH" : "POST",
          body: JSON.stringify(change),
        },
      );
      setTaxonomy(result.taxonomy);
      setNotice("Catalogue mis à jour.");
      return true;
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Impossible de mettre à jour le catalogue.",
      );
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <header className="bo-head">
        <div>
          <span className="bo-eyebrow">Catalogue</span>
          <h1>Catégories et collections</h1>
          <p>
            Les éléments archivés disparaissent de la boutique. Leurs produits
            restent associés et les retrouvent à la réactivation.
          </p>
        </div>
        <Link
          className="bo-button bo-button-secondary"
          href="/admin/produits/ordre"
        >
          Modifier l’ordre du catalogue
        </Link>
      </header>
      {error && (
        <p className="bo-alert bo-alert-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="bo-alert bo-alert-ok" role="status">
          {notice}
        </p>
      )}
      <div className="bo-grid-2">
        <TaxonomySection
          kind="categories"
          options={taxonomy.categories}
          disabled={busy}
          save={save}
        />
        <TaxonomySection
          kind="collections"
          options={taxonomy.collections}
          disabled={busy}
          save={save}
        />
      </div>
    </>
  );
}

function TaxonomySection({
  kind,
  options,
  disabled,
  save,
}: {
  kind: Kind;
  options: StorefrontTaxonomyOption[];
  disabled: boolean;
  save: (change: Edit) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState("");
  const [label, setLabel] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const categories = kind === "categories";
  const title = categories ? "Catégories" : "Collections";
  const formLabel = categories ? "Nom de la catégorie" : "Nom de la collection";

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await save({ kind, label: newLabel.trim() })) setNewLabel("");
  }

  async function rename(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (await save({ kind, id, label: label.trim() })) setEditing("");
  }

  return (
    <section className="bo-panel" aria-labelledby={kind}>
      <div className="bo-panel-head">
        <h2 id={kind}>{title}</h2>
      </div>
      <form className="bo-field mb-4" onSubmit={(event) => void create(event)}>
        <label htmlFor={`new-${kind}`}>{formLabel}</label>
        <input
          id={`new-${kind}`}
          value={newLabel}
          onChange={(event) => setNewLabel(event.target.value)}
          maxLength={80}
          disabled={disabled}
          required
        />
        <button
          className="bo-button bo-button-primary justify-self-start"
          disabled={disabled || newLabel.trim().length < 2}
        >
          {categories ? "Ajouter une catégorie" : "Ajouter une collection"}
        </button>
      </form>
      {options.length ? (
        <ul className="divide-y divide-neutral-200">
          {options.map(({ id, label: current, archived }) => (
            <li key={id} className="py-3">
              {editing === id ? (
                <form
                  className="bo-field"
                  onSubmit={(event) => void rename(event, id)}
                >
                  <label htmlFor={`edit-${kind}-${id}`}>{formLabel}</label>
                  <input
                    id={`edit-${kind}-${id}`}
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                    maxLength={80}
                    disabled={disabled}
                    required
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      className="bo-button bo-button-primary"
                      disabled={disabled || label.trim().length < 2}
                    >
                      Enregistrer
                    </button>
                    <button
                      className="bo-button bo-button-ghost"
                      type="button"
                      onClick={() => setEditing("")}
                    >
                      Annuler
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 break-words text-sm font-semibold">
                    {current}
                    {archived && (
                      <small className="ml-2 text-neutral-600">Archivée</small>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button
                      className="bo-button bo-button-ghost"
                      type="button"
                      aria-label={`Renommer ${current}`}
                      disabled={disabled}
                      onClick={() => {
                        setLabel(current);
                        setEditing(id);
                      }}
                    >
                      Renommer
                    </button>
                    <button
                      className="bo-button bo-button-ghost"
                      type="button"
                      aria-label={`${archived ? "Réactiver" : "Archiver"} ${current}`}
                      disabled={disabled}
                      onClick={() =>
                        void save({ kind, id, archived: !archived })
                      }
                    >
                      {archived ? "Réactiver" : "Archiver"}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="bo-empty">Aucune collection n’a encore été ajoutée.</p>
      )}
    </section>
  );
}
