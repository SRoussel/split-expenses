// The filters above most views.

import { type RefObject } from "react";
import { type Filters, type Preset } from "./analytics";
import { type Kind } from "./types";
import { categoryLabel, personLabel, rangeLabel } from "./format";

export const PRESETS: { id: Preset; label: string }[] = [
  { id: "12m", label: "Last 12 months" },
  { id: "ytd", label: "This year" },
  { id: "last-year", label: "Last year" },
  { id: "all", label: "All time" },
];

/** Which months, whose, which type, which category, and a search; "Export for the phone" at the end. */
export default function FilterBar({
  overview,
  f,
  set,
  preset,
  onPreset,
  people,
  me,
  searchRef,
  onExport,
  categories,
}: {
  /** The period and search are only on the register and the charts; the other views pick their own months. */
  overview: boolean;
  f: Filters;
  set: (patch: Partial<Filters>) => void;
  preset: Preset | null;
  onPreset: (p: Preset) => void;
  people: string[];
  me: string;
  searchRef: RefObject<HTMLInputElement | null>;
  onExport: () => void;
  /** Offer a category to narrow to (the register). */
  categories?: string[];
}) {
  return (
    <form className="filterbar" aria-label="Filters" onSubmit={(e) => e.preventDefault()}>
      {overview && (
        <label>
          Period
          <select
            value={preset ?? "custom"}
            onChange={(e) => e.target.value !== "custom" && onPreset(e.target.value as Preset)}
          >
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            {preset === null && <option value="custom">{rangeLabel(f.from, f.to)}</option>}
          </select>
        </label>
      )}
      {people.length > 1 && (
        <label>
          Whose
          <select value={f.person ?? ""} onChange={(e) => set({ person: e.target.value || null })}>
            <option value="">Both of you</option>
            {people.map((p) => (
              <option key={p} value={p}>
                {personLabel(p, me)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Type
        <select value={f.kind ?? ""} onChange={(e) => set({ kind: (e.target.value || null) as Kind | null })}>
          <option value="">Shared and personal</option>
          <option value="shared">Shared</option>
          <option value="personal">Personal</option>
        </select>
      </label>
      {categories && (
        <label>
          Category
          <select value={f.category ?? ""} onChange={(e) => set({ category: e.target.value || null })}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </label>
      )}
      {overview && (
        <label className="grow">
          Search
          <span className="search">
            <input
              ref={searchRef}
              type="search"
              placeholder="merchant, category or amount"
              value={f.query}
              onChange={(e) => set({ query: e.target.value })}
            />
            <kbd>/</kbd>
          </span>
        </label>
      )}
      <button type="button" className="btn primary" onClick={onExport}>
        Export for the phone
      </button>
    </form>
  );
}
