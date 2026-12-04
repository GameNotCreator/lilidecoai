"use client";

import { useRef, useState } from "react";
import { Bold } from "lucide-react";
import {
  boldMarker,
  boldTextAt,
  productDescriptionLimit,
} from "@/lib/product-description";
import { ProductDescription } from "../product-description";

export function ProductDescriptionField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState("");

  function toggleBold() {
    const textarea = editor.current;
    if (!textarea) return;
    const { value: text, selectionStart, selectionEnd } = textarea;
    const hasSelection = selectionStart !== selectionEnd;
    const start = hasSelection
      ? selectionStart
      : text.slice(0, selectionStart).lastIndexOf("\n") + 1;
    const lineBreak = text.indexOf("\n", selectionEnd);
    const lineEnd = lineBreak < 0 ? text.length : lineBreak;
    const end = hasSelection ? selectionEnd : lineEnd;
    const selection = text.slice(start, end);
    const label = selection.trim();
    const markerLength = boldMarker.length;
    const from = start + selection.length - selection.trimStart().length;
    const to = from + label.length;
    const bold = boldTextAt(text, from, to);

    if (
      !label ||
      (bold ? from < bold.from || to > bold.to : /[\r\n*]/.test(label))
    ) {
      setFeedback("Sélectionnez du texte sur une seule ligne.");
      textarea.focus();
      return;
    }
    if (!bold && text.length + markerLength * 2 > productDescriptionLimit) {
      setFeedback("La description a atteint la longueur maximale.");
      textarea.focus();
      return;
    }

    const replacement = bold?.text ?? `${boldMarker}${label}${boldMarker}`;
    textarea.setRangeText(replacement, bold?.from ?? from, bold?.to ?? to);
    onChange(textarea.value);
    setFeedback("");
    textarea.focus();
    const nextStart = bold?.from ?? from + markerLength;
    textarea.setSelectionRange(
      nextStart,
      nextStart + (bold?.text ?? label).length,
    );
  }

  return (
    <div className="bo-field">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="description">Description</label>
        <button
          type="button"
          className="bo-button bo-button-ghost"
          aria-controls="description"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggleBold}
        >
          <Bold size={15} aria-hidden="true" /> Gras
        </button>
      </div>
      <textarea
        ref={editor}
        id="description"
        aria-describedby="description-format-hint"
        rows={6}
        maxLength={productDescriptionLimit}
        value={value}
        onChange={(event) => {
          setFeedback("");
          onChange(event.target.value);
        }}
        placeholder="Quelques phrases sur la pièce, sa fabrication, ses finitions…"
      />
      <small id="description-format-hint">
        Sélectionnez un texte ou placez le curseur sur un sous-titre, puis
        cliquez sur Gras.
      </small>
      {feedback && <small role="status">{feedback}</small>}
      {value.trim() && (
        <details className="bo-description-preview">
          <summary>Aperçu de la description</summary>
          <ProductDescription description={value.trim()} />
        </details>
      )}
    </div>
  );
}
