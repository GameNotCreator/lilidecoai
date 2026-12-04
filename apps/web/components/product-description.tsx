import { splitProductDescription } from "@/lib/product-description";

export function ProductDescription({
  description,
  className = "",
}: {
  description: string;
  className?: string;
}) {
  return (
    <p className={`whitespace-pre-wrap wrap-anywhere ${className}`}>
      {splitProductDescription(description).map((part, index) =>
        index % 2 ? <strong key={index}>{part}</strong> : part,
      )}
    </p>
  );
}
