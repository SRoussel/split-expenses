// Where the money goes: the overview, for the months, person and type picked in the filters.

import { useMemo } from "react";
import {
  applyFilters,
  byCategory,
  byMerchant,
  byMonth,
  change,
  monthOf,
  monthRange,
  previousPeriod,
  totals,
  type Filters,
  type Preset,
} from "./analytics";
import { type Txn } from "./types";
import { categoryLabel, moneyRound, monthName, percent, personLabel, rangeLabel } from "./format";
import CategoryMonths from "./CategoryMonths";
import FlowChart from "./FlowChart";
import Lede, { Fig } from "./Lede";
import MerchantsPanel from "./MerchantsPanel";
import MonthChart from "./MonthChart";
import TransactionsPanel, { type Change, type Rule } from "./TransactionsPanel";

/** "Where the money goes": the filtered months, categories, merchants and transactions. */
export default function Overview({
  txns,
  income,
  me,
  allCategories,
  f,
  set,
  preset,
  autosByMerchant,
  onRename,
  onAdd,
  onClassify,
  onRemember,
}: {
  txns: Txn[];
  income: string;
  me: string;
  /** Every category there is, for refiling. */
  allCategories: string[];
  f: Filters;
  set: (patch: Partial<Filters>) => void;
  preset: Preset | null;
  /** Every merchant name on the page, and the cleaned-up names each one covers. */
  autosByMerchant: Map<string, Set<string>>;
  onRename: (names: string[], to: string | null) => Promise<void>;
  onAdd: (txn: Txn | null) => void;
  onClassify: (changes: Change[]) => Promise<void>;
  onRemember: (rules: Rule[]) => Promise<void>;
}) {
  const first = monthOf(txns[txns.length - 1].date);
  const months = useMemo(() => monthRange(f.from, f.to), [f.from, f.to]);
  const view = useMemo(() => applyFilters(txns, f), [txns, f]);
  const now = useMemo(() => totals(view, income), [view, income]);
  // Only compare with a period the files fully cover; a half-loaded one makes every change look huge.
  const before = useMemo(() => {
    const prev = previousPeriod(f);
    return prev.from < first ? null : totals(applyFilters(txns, prev), income);
  }, [txns, f, income, first]);
  const delta = (key: "spent" | "shared" | "personal" | "income") => (before ? change(now[key], before[key]) : null);
  const monthRows = useMemo(() => byMonth(applyFilters(txns, f, "month"), months, income), [txns, f, months, income]);
  const categories = useMemo(
    () => byCategory(applyFilters(txns, f, "category"), months, income),
    [txns, f, months, income],
  );
  // The grid shows every category and month, with the picked ones marked.
  const grid = useMemo(
    () => byCategory(applyFilters(txns, { ...f, month: null, category: null }), months, income),
    [txns, f, months, income],
  );
  // The flow shows every category, so a picked category only highlights its line.
  const flowTxns = useMemo(() => applyFilters(txns, f, "category"), [txns, f]);
  const merchants = useMemo(() => byMerchant(applyFilters(txns, f, "merchant"), income), [txns, f, income]);

  const scope = f.month ? monthName(f.month) : rangeLabel(f.from, f.to);
  const what = f.category ? categoryLabel(f.category) : f.merchant ? f.merchant : "Spending";
  const when = f.month
    ? `in ${monthName(f.month)}`
    : preset === "12m"
      ? "in the last 12 months"
      : preset === "ytd"
        ? "so far this year"
        : preset === "last-year"
          ? "last year"
          : preset === "all"
            ? "in all"
            : `from ${rangeLabel(f.from, f.to)}`;
  const spentChange = delta("spent");
  const chips: { label: string; clear: () => void }[] = [
    f.month && { label: monthName(f.month), clear: () => set({ month: null }) },
    f.category && { label: categoryLabel(f.category), clear: () => set({ category: null }) },
    f.merchant && { label: f.merchant, clear: () => set({ merchant: null }) },
    f.person && { label: personLabel(f.person, me), clear: () => set({ person: null }) },
    f.kind && { label: f.kind === "shared" ? "Shared only" : "Personal only", clear: () => set({ kind: null }) },
    f.query && { label: `“${f.query}”`, clear: () => set({ query: "" }) },
  ].filter((c): c is { label: string; clear: () => void } => !!c);

  return (
    <>
      <Lede
        eyebrow={`${scope} · ${f.person ? personLabel(f.person, me) : "both of you"}`}
        stats={[
          !f.kind && `shared ${moneyRound(now.shared)}`,
          !f.kind && `personal ${moneyRound(now.personal)}`,
          now.income > 0 && `money in ${moneyRound(now.income)}`,
          now.income > 0 && !f.category && !f.merchant && `kept ${percent((now.income - now.spent) / now.income)}`,
          `${now.count.toLocaleString()} purchases`,
        ]}
      >
        {f.person && f.person !== me ? personLabel(f.person, me) : "You"} spent <Fig>{moneyRound(now.spent)}</Fig>
        {f.category ? ` on ${categoryLabel(f.category).toLowerCase()}` : f.merchant ? ` at ${f.merchant}` : ""} {when}
        {!f.month && months.length > 1 && (
          <>
            , <Fig>{moneyRound(now.spent / months.length)}</Fig> a month
          </>
        )}
        {spentChange !== null && (
          <>
            , <Fig>{percent(Math.abs(spentChange))}</Fig> {spentChange >= 0 ? "more" : "less"} than the{" "}
            {f.month ? "month" : "period"} before
          </>
        )}
        .
      </Lede>

      {chips.length > 0 && (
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
      )}

      <section className="panel">
        <div className="panel-head">
          <h2>{what} by month</h2>
          <div className="legend">
            <span>
              <span className="swatch shared" />
              Shared
            </span>
            <span>
              <span className="swatch personal" />
              Personal
            </span>
          </div>
        </div>
        <MonthChart rows={monthRows} selected={f.month} onSelect={(month) => set({ month })} />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Where it went</h2>
          <div className="legend">
            <span>
              <span className="swatch shared" />
              Shared
            </span>
            <span>
              <span className="swatch personal" />
              Personal
            </span>
            <span>
              <span className="swatch kept" />
              Kept
            </span>
          </div>
        </div>
        <div className="scroll-x">
          <FlowChart txns={flowTxns} income={income} selected={f.category} onSelect={(category) => set({ category })} />
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Categories by month</h2>
          <span className="muted">
            dollars; darker is a bigger month for that category. Click one to see its transactions
          </span>
        </div>
        <CategoryMonths
          rows={grid}
          months={months}
          category={f.category}
          month={f.month}
          onPick={(category, month) => set({ category, month })}
        />
      </section>

      <div className="split">
        <section className="panel">
          <div className="panel-head">
            <h2>By category</h2>
          </div>
          <ul className="ledger">
            {categories.map((c) => (
              <li
                key={c.category}
                className={`${f.category === c.category ? "on" : ""}${f.category && f.category !== c.category ? " dim" : ""}`}
              >
                <button
                  className="ledger-row"
                  aria-pressed={f.category === c.category}
                  onClick={() => set({ category: f.category === c.category ? null : c.category })}
                >
                  <span className="ledger-name">{categoryLabel(c.category)}</span>
                  <span className="leader" aria-hidden="true" />
                  <span className="ledger-meta">{percent(c.share)}</span>
                  <span className="ledger-amount">{moneyRound(c.total)}</span>
                </button>
              </li>
            ))}
            {categories.length === 0 && <li className="empty">Nothing here.</li>}
          </ul>
          {categories.length > 0 && (
            <div className="ledger-total">
              <span>Total</span>
              <span>{moneyRound(categories.reduce((n, c) => n + c.total, 0))}</span>
            </div>
          )}
        </section>

        <MerchantsPanel
          rows={merchants}
          selected={f.merchant}
          onSelect={(merchant) => set({ merchant })}
          autosByMerchant={autosByMerchant}
          onRename={onRename}
        />
      </div>

      <TransactionsPanel
        txns={view}
        all={txns}
        me={me}
        income={income}
        categories={allCategories}
        onMerchant={(merchant) => set({ merchant })}
        onAdd={onAdd}
        onClassify={onClassify}
        onRemember={onRemember}
      />
    </>
  );
}
