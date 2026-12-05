// Top merchants on the overview, and renaming or merging one (kept in desktop-data/).

import { useMemo, useState } from "react";
import { byMerchant, similarNames } from "./analytics";
import { categoryLabel, moneyRound } from "./format";

export default function MerchantsPanel({
  rows,
  selected,
  onSelect,
  autosByMerchant,
  onRename,
}: {
  rows: ReturnType<typeof byMerchant>;
  selected: string | null;
  onSelect: (m: string | null) => void;
  autosByMerchant: Map<string, Set<string>>;
  onRename: (names: string[], to: string | null) => Promise<void>;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 12);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Top merchants</h2>
        <span className="muted">{selected ? "" : "select one to rename or merge it"}</span>
      </div>
      {selected && autosByMerchant.has(selected) && (
        <MerchantEditor key={selected} name={selected} autosByMerchant={autosByMerchant} onRename={onRename} />
      )}
      <ul className="ledger">
        {shown.map((m) => (
          <li
            key={m.merchant}
            className={`${selected === m.merchant ? "on" : ""}${selected && selected !== m.merchant ? " dim" : ""}`}
          >
            <button
              className="ledger-row"
              aria-pressed={selected === m.merchant}
              onClick={() => onSelect(selected === m.merchant ? null : m.merchant)}
            >
              <span className="ledger-name">
                {m.merchant}
                <span className="ledger-sub">{categoryLabel(m.category)}</span>
              </span>
              <span className="leader" aria-hidden="true" />
              <span className="ledger-meta">×{m.count}</span>
              <span className="ledger-amount">{moneyRound(m.total)}</span>
            </button>
          </li>
        ))}
        {rows.length === 0 && <li className="empty">Nothing here.</li>}
      </ul>
      {rows.length > 12 && (
        <button className="link more" onClick={() => setAll(!all)}>
          {all ? "Show top 12" : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}

function MerchantEditor({
  name,
  autosByMerchant,
  onRename,
}: {
  name: string;
  autosByMerchant: Map<string, Set<string>>;
  onRename: (names: string[], to: string | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autos = [...(autosByMerchant.get(name) ?? [])].sort();
  const renamed = autos.some((a) => a !== name);
  const similar = useMemo(() => similarNames(name, autosByMerchant.keys()), [name, autosByMerchant]);
  const next = draft.trim().replace(/\s+/g, " ");
  const merging = next !== name && autosByMerchant.has(next);

  async function run(names: string[], to: string | null) {
    setBusy(true);
    setError(null);
    try {
      await onRename(names, to);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      // A merge keeps this merchant selected, so the editor stays and must be usable again.
      setBusy(false);
    }
  }

  return (
    <div className="merchant-edit">
      <form
        className="edit-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (next && next !== name) void run(autos, next);
        }}
      >
        <label htmlFor="merchant-name">Call it</label>
        <input
          id="merchant-name"
          list="merchant-names"
          value={draft}
          maxLength={80}
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
        />
        <datalist id="merchant-names">
          {[...autosByMerchant.keys()].sort().map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <button className="btn" disabled={busy || !next || next === name}>
          {merging ? "Merge" : "Rename"}
        </button>
      </form>
      <p className="edit-hint">
        {merging
          ? `“${next}” already exists, so these become one merchant.`
          : "Type an existing merchant's name to merge the two."}
      </p>
      {similar.length > 0 && (
        <div className="edit-similar">
          <span className="muted">Looks similar:</span>
          {similar.map((m) => (
            <button
              key={m}
              className="chip"
              disabled={busy}
              title={`Merge “${m}” into “${name}”`}
              onClick={() => void run([...(autosByMerchant.get(m) ?? [])], name)}
            >
              + {m}
            </button>
          ))}
        </div>
      )}
      {renamed && (
        <p className="edit-hint">
          Covers {autos.map((a) => `“${a}”`).join(", ")}.{" "}
          <button className="link" disabled={busy} onClick={() => void run(autos, null)}>
            Undo rename
          </button>
        </p>
      )}
      {error && <p className="edit-error">{error}</p>}
    </div>
  );
}
