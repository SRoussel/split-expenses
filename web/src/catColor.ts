// A category's colour: its --cat-* hue from styles.css (the desktop page's), Other's grey for
// anything without one ("No category" included). Set as --cat on a row, for its dot and bar.

import type { CSSProperties } from "react";

const HUES = new Set([
  "housing",
  "dining",
  "groceries",
  "entertainment",
  "travel",
  "utilities",
  "transport",
  "health",
  "household",
  "gift",
]);

export const catColor = (category: string) => (HUES.has(category) ? `var(--cat-${category})` : "var(--cat-other)");

/** Style for a row about one category: its dot and bar take the colour. */
export const catStyle = (category: string) => ({ "--cat": catColor(category) }) as CSSProperties;
