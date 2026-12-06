// The filters picked beyond the bar's own, as chips to take off one at a time.

import { type Filters } from "./analytics";
import { categoryLabel, monthName, personLabel } from "./format";

export default function FilterChips({
  f,
  set,
  me,
}: {
  f: Filters;
  set: (patch: Partial<Filters>) => void;
  me: string;
}) {
  const chips: { label: string; clear: () => void }[] = [
    f.month && { label: monthName(f.month), clear: () => set({ month: null }) },
    f.category && { label: categoryLabel(f.category), clear: () => set({ category: null }) },
    f.merchant && { label: f.merchant, clear: () => set({ merchant: null }) },
    f.person && { label: personLabel(f.person, me), clear: () => set({ person: null }) },
    f.kind && { label: f.kind === "shared" ? "Shared only" : "Personal only", clear: () => set({ kind: null }) },
    f.query && { label: `“${f.query}”`, clear: () => set({ query: "" }) },
  ].filter((c): c is { label: string; clear: () => void } => !!c);
  if (!chips.length) return null;
  return (
    <div className="chips">
      {chips.map((c) => (
        <button key={c.label} className="chip" onClick={c.clear} title="Remove this filter">
          {c.label} <span aria-hidden="true">×</span>
        </button>
      ))}
      <button
        className="link"
        onClick={() => set({ month: null, category: null, merchant: null, person: null, kind: null, query: "" })}
      >
        Clear all <kbd>Esc</kbd>
      </button>
    </div>
  );
}
