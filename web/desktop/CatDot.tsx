// A category's colour, as a small square beside its name. The seven biggest categories have a hue
// of their own (--cat-* in desktop.css); the rest share Other's grey, and income takes the credit
// green. Charts fold the grey ones together: past seven hues, colours blur.

import { INCOME_CATEGORY } from "../shared/categories";

/** The categories with a hue of their own, biggest first (the order the hues were checked in). */
export const HUED = ["housing", "dining", "groceries", "entertainment", "travel", "utilities", "transport"];
export const hasHue = (category: string) => HUED.includes(category);

/** The CSS colour for a category: its own --cat-* hue, else Other's grey. */
export function categoryColor(category: string): string {
  if (category === INCOME_CATEGORY) return "var(--credit)";
  return hasHue(category) ? `var(--cat-${category})` : "var(--cat-other)";
}

export default function CatDot({ category }: { category: string }) {
  return <span className="cat-dot" style={{ background: categoryColor(category) }} aria-hidden="true" />;
}
