// The transactions list on the overview: sorting, refiling (category, shared or personal, a
// split of its own), and offering to remember a refiling for next time.

import { useMemo, useRef, useState } from "react";
import { type Kind, type Txn } from "./types";
import { categoryLabel, dayLabel, money, personLabel } from "./format";
import CatDot from "./CatDot";

type SortKey = "date" | "merchant" | "amount";
export type Change = { id: string; category: string; kind: Kind; share: number | null };
export type Rule = { vendor: string; person: string; category: string; kind: Kind };
type Notice = { text: string; undo?: Change[]; offer?: { text: string; rules: Rule[] } };

const kindLabel = (k: Kind) => (k === "shared" ? "shared" : "personal");
/** "70/30": a split as the share of whoever paid, then the other person's. */
const splitText = (share: number) => `${share}/${Math.round((100 - share) * 100) / 100}`;
/** A typed split: 1 to 99 percent, at most two decimals; null otherwise. */
function parseShare(text: string): number | null {
  const n = Number(text.replace(/[%\s]/g, ""));
  return text.trim() && Number.isFinite(n) && n >= 1 && n <= 99 && Math.round(n * 100) === n * 100 ? n : null;
}

export default function TransactionsPanel({
  txns,
  all,
  me,
  income,
  categories,
  onMerchant,
  onAdd,
  onClassify,
  onRemember,
}: {
  txns: Txn[];
  all: Txn[];
  me: string;
  income: string;
  categories: string[];
  onMerchant: (m: string) => void;
  onAdd: (txn: Txn | null) => void;
  onClassify: (changes: Change[]) => Promise<void>;
  onRemember: (rules: Rule[]) => Promise<void>;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "date", desc: true });
  const [limit, setLimit] = useState(100);
  // The entry being refiled: only it shows the category and type pickers.
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastClicked = useRef<number | null>(null);

  const sorted = useMemo(() => {
    const out = [...txns];
    const dir = sort.desc ? -1 : 1;
    out.sort((a, b) => {
      if (sort.key === "amount") return (a.cents - b.cents) * dir;
      if (sort.key === "merchant") return a.merchant.localeCompare(b.merchant) * dir;
      return a.date.localeCompare(b.date) * dir;
    });
    return out;
  }, [txns, sort]);
  const net = txns.reduce((n, t) => n + (t.category === income ? 0 : t.cents), 0);
  const picked = sorted.filter((t) => selected.has(t.id));
  const allPicked = sorted.length > 0 && picked.length === sorted.length;

  function toggle(index: number, shift: boolean) {
    const id = sorted[index].id;
    // Shift-click picks everything between this row and the last one clicked.
    const anchor = shift && lastClicked.current !== null ? lastClicked.current : index;
    const range = sorted.slice(Math.min(anchor, index), Math.max(anchor, index) + 1).map((t) => t.id);
    lastClicked.current = index;
    setSelected((prev) => {
      const next = new Set(prev);
      const on = !prev.has(id);
      for (const r of range) {
        if (on) next.add(r);
        else next.delete(r);
      }
      return next;
    });
  }

  /** Refile transactions; then offer to undo, and to teach split-statements if it was one merchant. */
  type Patch = { category?: string; kind?: Kind; share?: number | null };
  async function refile(targets: Txn[], patch: Patch | ((t: Txn) => Patch), label: string) {
    const changes: Change[] = [];
    const before: Change[] = [];
    for (const t of targets) {
      const p = typeof patch === "function" ? patch(t) : patch;
      const kind = p.kind ?? t.kind;
      // Only shared ones have a split; otherwise a change keeps the one it had.
      const share = kind === "personal" ? null : p.share !== undefined ? p.share : (t.share ?? null);
      const next = { id: t.id, category: p.category ?? t.category, kind, share };
      if (next.category === income && next.kind === "shared") continue; // income is never shared
      if (next.category === t.category && next.kind === t.kind && next.share === (t.share ?? null)) continue;
      changes.push(next);
      before.push({ id: t.id, category: t.category, kind: t.kind, share: t.share ?? null });
    }
    if (!changes.length) {
      setNotice({ text: "Nothing to change." });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onClassify(changes);
      const n = changes.length === 1 ? "1 transaction" : `${changes.length} transactions`;
      setNotice({ text: `${label}: ${n}.`, undo: before, offer: offerFor(targets, changes) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  /** "Always file Freshway as Groceries, shared?" when everything changed is one merchant's spending, filed one way. */
  function offerFor(targets: Txn[], changes: Change[]): Notice["offer"] {
    const merchants = new Set(targets.map((t) => t.merchant));
    const filings = new Set(changes.map((c) => `${c.category}|${c.kind}`));
    if (merchants.size !== 1 || filings.size !== 1) return undefined;
    const { category, kind, share } = changes[0];
    // A rule files future statements shared or personal; it can't hold a split of its own.
    if (share !== null || changes.some((c) => c.share !== null)) return undefined;
    if (category === income || targets.some((t) => t.cents < 0)) return undefined;
    const merchant = [...merchants][0];
    // Every spelling of the merchant, for whoever's transactions you changed.
    const people = new Set(targets.map((t) => t.person));
    const rules = new Map<string, Rule>();
    for (const t of all) {
      if (t.merchant === merchant && people.has(t.person) && t.cents > 0 && t.category !== income) {
        rules.set(`${t.person}|${t.vendor}`, { vendor: t.vendor, person: t.person, category, kind });
      }
    }
    return {
      text: `Always file ${merchant} as ${categoryLabel(category)}, ${kindLabel(kind)}, in future statements?`,
      rules: [...rules.values()],
    };
  }

  async function undo(changes: Change[]) {
    setBusy(true);
    try {
      await onClassify(changes);
      setNotice({ text: "Undone." });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't undo.");
    } finally {
      setBusy(false);
    }
  }

  async function remember(offer: NonNullable<Notice["offer"]>) {
    setBusy(true);
    try {
      await onRemember(offer.rules);
      setNotice({ text: "Saved. split-statements will file it this way from now on." });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the rule.");
    } finally {
      setBusy(false);
    }
  }

  const putBack = (targets: Txn[]) =>
    refile(
      targets.filter((t) => t.original),
      (t) => ({ ...(t.original ?? {}), share: null }),
      "Put back",
    );

  const header = (key: SortKey, label: string, className = "") => (
    <th className={className} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button
        className="sort"
        onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "merchant" }))}
      >
        {label}
        {sort.key === key && <span aria-hidden="true">{sort.desc ? " ↓" : " ↑"}</span>}
      </button>
    </th>
  );

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Transactions</h2>
        <span className="muted">
          {txns.length.toLocaleString()} · {money(net)} spent
        </span>
        <button className="btn add-txn" onClick={() => onAdd(null)}>
          + Add transaction
        </button>
      </div>

      {picked.length > 0 && (
        <div className="bulk" role="toolbar" aria-label="Change the selected transactions">
          <strong>{picked.length} selected</strong>
          <select
            aria-label="Set category"
            value=""
            disabled={busy}
            onChange={(e) =>
              e.target.value &&
              void refile(picked, { category: e.target.value }, `Filed as ${categoryLabel(e.target.value)}`)
            }
          >
            <option value="">Set category…</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
          <button
            className="btn"
            disabled={busy}
            onClick={() => void refile(picked, { kind: "shared" }, "Made shared")}
          >
            <span className="swatch shared" />
            Shared
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() => void refile(picked, { kind: "personal" }, "Made personal")}
          >
            <span className="swatch personal" />
            Personal
          </button>
          <form
            className="split-at"
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.elements.namedItem("split") as HTMLInputElement;
              const share = parseShare(input.value);
              if (share === null) return setError("A split is the payer's share, from 1 to 99 (like 70).");
              void refile(picked, { kind: "shared", share }, `Split ${splitText(share)}`);
            }}
          >
            <input
              name="split"
              inputMode="decimal"
              placeholder="70"
              aria-label="Split: the share of whoever paid, in percent"
              title="The share of whoever paid (whoever's statement it is), in percent"
            />
            <button className="btn" disabled={busy}>
              Split at %
            </button>
          </form>
          {picked.some((t) => t.original) && (
            <button className="link" disabled={busy} onClick={() => void putBack(picked)}>
              Put back as the statement had it
            </button>
          )}
          <button className="link" onClick={() => setSelected(new Set())}>
            Clear selection
          </button>
        </div>
      )}

      {(notice || error) && (
        <div className={`notice${error ? " bad" : ""}`} role="status">
          <span>{error ?? notice?.text}</span>
          {!error && notice?.undo && (
            <button className="link" disabled={busy} onClick={() => void undo(notice.undo!)}>
              Undo
            </button>
          )}
          {!error && notice?.offer && (
            <span className="offer">
              {notice.offer.text}
              <button className="btn" disabled={busy} onClick={() => void remember(notice.offer!)}>
                Yes, always
              </button>
              <button className="link" onClick={() => setNotice({ ...notice, offer: undefined })}>
                Not now
              </button>
            </span>
          )}
          <button className="link dismiss" aria-label="Dismiss" onClick={() => (setNotice(null), setError(null))}>
            ×
          </button>
        </div>
      )}

      <div className="scroll-x">
        <table className="grid-table txns">
          <thead>
            <tr>
              <th className="check">
                <input
                  type="checkbox"
                  aria-label={`Select all ${sorted.length}`}
                  title={`Select all ${sorted.length}`}
                  checked={allPicked}
                  onChange={() => setSelected(allPicked ? new Set() : new Set(sorted.map((t) => t.id)))}
                />
              </th>
              {header("date", "Date")}
              {header("merchant", "Merchant")}
              <th>Category</th>
              <th>Split</th>
              {header("amount", "Amount", "num")}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, limit).map((t, i) => (
              <tr key={t.id} className={`${selected.has(t.id) ? "picked" : ""}${active === t.id ? " active" : ""}`}>
                <td className="check">
                  <input
                    type="checkbox"
                    aria-label={`Select ${t.merchant}, ${dayLabel(t.date)}`}
                    checked={selected.has(t.id)}
                    onChange={() => {}}
                    onClick={(e) => toggle(i, e.shiftKey)}
                  />
                </td>
                <td className="muted nowrap">{dayLabel(t.date)}</td>
                <td title={t.vendor}>
                  <button className="row-button" onClick={() => onMerchant(t.merchant)}>
                    {t.merchant}
                  </button>
                  {t.added && (
                    <button
                      className="edited"
                      title="You typed this one in. Click to change or delete it."
                      onClick={() => onAdd(t)}
                    >
                      added
                    </button>
                  )}
                </td>
                <td className="nowrap">
                  {active !== t.id ? (
                    <button
                      className="row-button muted"
                      aria-label={`${categoryLabel(t.category)}: change how ${t.merchant} on ${dayLabel(t.date)} is filed`}
                      onClick={() => setActive(t.id)}
                    >
                      <CatDot category={t.category} />
                      {categoryLabel(t.category)}
                    </button>
                  ) : (
                    <select
                      className="cell-select"
                      autoFocus
                      aria-label={`Category for ${t.merchant}`}
                      value={t.category}
                      disabled={busy}
                      onChange={(e) =>
                        void refile([t], { category: e.target.value }, `Filed as ${categoryLabel(e.target.value)}`)
                      }
                    >
                      {categories.map((c) => (
                        <option key={c} value={c}>
                          {categoryLabel(c)}
                        </option>
                      ))}
                      {(t.kind === "personal" || t.category === income) && (
                        <option value={income}>{categoryLabel(income)}</option>
                      )}
                    </select>
                  )}
                  {t.original && (
                    <button
                      className="edited"
                      disabled={busy}
                      title={`The statement had ${categoryLabel(t.original.category)}, ${kindLabel(t.original.kind)}. Click to put it back.`}
                      onClick={() => void putBack([t])}
                    >
                      edited
                    </button>
                  )}
                </td>
                <td className="nowrap">
                  <span className={`swatch ${t.kind}`} />
                  {active !== t.id ? (
                    <button className="row-button muted" onClick={() => setActive(t.id)}>
                      {t.kind === "personal" ? "Personal" : t.share != null ? `Shared ${splitText(t.share)}` : "Shared"}
                    </button>
                  ) : (
                    <SplitPicker
                      txn={t}
                      payer={personLabel(t.person, me)}
                      busy={busy}
                      income={income}
                      onPick={(patch, label) => void refile([t], patch, label)}
                      onBad={() => setError("A split is the payer's share, from 1 to 99 (like 70).")}
                    />
                  )}
                  {t.person !== me && <span className="muted"> · {personLabel(t.person, me)}</span>}
                </td>
                <td className={`num${t.cents < 0 || t.category === income ? " credit" : ""}`}>
                  {t.category === income ? `+${money(t.cents)}` : money(t.cents)}
                </td>
              </tr>
            ))}
            {txns.length === 0 && (
              <tr>
                <td colSpan={6} className="empty">
                  No transactions match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {txns.length > limit && (
        <button className="link more" onClick={() => setLimit(txns.length)}>
          Show all {txns.length.toLocaleString()}
        </button>
      )}
    </section>
  );
}

/** Personal, shared at your usual split, or shared at its own: the share of whoever paid. */
function SplitPicker({
  txn: t,
  payer,
  busy,
  income,
  onPick,
  onBad,
}: {
  txn: Txn;
  payer: string;
  busy: boolean;
  income: string;
  onPick: (patch: { kind: Kind; share: number | null }, label: string) => void;
  onBad: () => void;
}) {
  const current = t.kind === "personal" ? "personal" : t.share != null ? "custom" : "shared";
  const [choice, setChoice] = useState(current);
  const [draft, setDraft] = useState(String(t.share ?? 50));
  const set = () => {
    const share = parseShare(draft);
    if (share === null) return onBad();
    onPick({ kind: "shared", share }, `Split ${splitText(share)}`);
  };
  return (
    <span className="split-picker">
      <select
        className="cell-select"
        autoFocus
        aria-label={`Split for ${t.merchant}`}
        value={choice}
        disabled={busy}
        onChange={(e) => {
          const v = e.target.value;
          setChoice(v);
          if (v === "personal") onPick({ kind: "personal", share: null }, "Made personal");
          if (v === "shared") onPick({ kind: "shared", share: null }, "Made shared");
        }}
      >
        <option value="shared" disabled={t.category === income}>
          Shared, usual split
        </option>
        <option value="custom" disabled={t.category === income}>
          Shared at…
        </option>
        <option value="personal">Personal</option>
      </select>
      {choice === "custom" && (
        <form
          className="split-at"
          onSubmit={(e) => {
            e.preventDefault();
            set();
          }}
        >
          <input
            inputMode="decimal"
            value={draft}
            aria-label={`${payer === "You" ? "Your" : `${payer}'s`} share, in percent`}
            title={`${payer === "You" ? "Your" : `${payer}'s`} share: they paid`}
            onChange={(e) => setDraft(e.target.value)}
          />
          <span className="muted">% {payer === "You" ? "yours" : payer}</span>
          <button className="btn" disabled={busy}>
            Set
          </button>
        </form>
      )}
    </span>
  );
}
