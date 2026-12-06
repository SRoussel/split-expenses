// A category's colour, as a small square beside its name. Every category but Other has a hue of
// its own (--cat-* in desktop.css), and income takes the credit green. Charts give a band only to
// the seven biggest (HUED) and fold the rest into a grey "Everything else": past seven, colours
// blur. In a table each row carries its name, so the smaller ones can show their own colour.

import { INCOME_CATEGORY } from "../shared/categories";

/** The categories with a hue of their own, biggest first (the order the hues were checked in). */
export const HUED = ["housing", "dining", "groceries", "entertainment", "travel", "utilities", "transport"];
/** Whether a chart gives the category a band of its own. */
export const hasHue = (category: string) => HUED.includes(category);
/** The smaller categories' colours: only beside their names, never as chart bands. */
const LABELLED = ["health", "household", "gift"];

/** The CSS colour for a category: its own --cat-* hue, else Other's grey. */
export function categoryColor(category: string): string {
  if (category === INCOME_CATEGORY) return "var(--credit)";
  return hasHue(category) || LABELLED.includes(category) ? `var(--cat-${category})` : "var(--cat-other)";
}

/** How much of the category's colour each of six emphasis steps takes, faint to full. */
const MIX = [8, 18, 30, 46, 68, 90];
/**
 * A table cell shaded in its category's colour by an emphasis step (0–5, see analytics'
 * `emphasis`). The figures keep the text colour except on the strongest step, where each
 * category takes whichever of white or near-black reads better on it (--on-* in desktop.css).
 */
export function heatCell(category: string, cents: number, step: number): React.CSSProperties | undefined {
  if (cents <= 0) return undefined;
  return {
    "--heat": `color-mix(in srgb, ${categoryColor(category)} ${MIX[step]}%, var(--panel))`,
    ...(step >= 5 && { color: `var(--on-${category}, var(--text))` }),
  } as React.CSSProperties;
}

export default function CatDot({ category }: { category: string }) {
  return <span className="cat-dot" style={{ background: categoryColor(category) }} aria-hidden="true" />;
}
