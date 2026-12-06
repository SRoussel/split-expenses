// A category's colour, as a small square beside its name. Seven categories have a hue of their
// own (palette B in desktop.css); the rest share Other's grey, and income takes the credit green.

import { INCOME_CATEGORY } from "../shared/categories";

/** The CSS colour for a category: its own --cat-* hue, else Other's grey. */
export function categoryColor(category: string): string {
  if (category === INCOME_CATEGORY) return "var(--credit)";
  return category ? `var(--cat-${category}, var(--cat-other))` : "var(--cat-other)";
}

export default function CatDot({ category }: { category: string }) {
  return <span className="cat-dot" style={{ background: categoryColor(category) }} aria-hidden="true" />;
}
