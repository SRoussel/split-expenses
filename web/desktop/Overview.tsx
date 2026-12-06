// Reports, Where it went: the charts for the months, person and type picked in the filters.
// Clicking a month, category or merchant narrows everything; the transactions are in the register.

import { useMemo, useState } from "react";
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
import CatDot from "./CatDot";
import CategoryMonths from "./CategoryMonths";
import FlowChart from "./FlowChart";
import Lede, { Fig } from "./Lede";
import MerchantsPanel from "./MerchantsPanel";
import MonthChart, { kindLayers, layers } from "./MonthChart";
import FilterChips from "./FilterChips";

/** "Where it went": the filtered months, categories and merchants. */
export default function Overview({
  txns,
  income,
  me,
  f,
  set,
  preset,
  autosByMerchant,
  onRename,
  onRegister,
}: {
  txns: Txn[];
  income: string;
  me: string;
  f: Filters;
  set: (patch: Partial<Filters>) => void;
  preset: Preset | null;
  /** Every merchant name on the page, and the cleaned-up names each one covers. */
  autosByMerchant: Map<string, Set<string>>;
  onRename: (names: string[], to: string | null) => Promise<void>;
  /** Open the register with these filters. */
  onRegister: () => void;
}) {
  const first = monthOf(txns[txns.length - 1].date);
  const months = useMemo(() => monthRange(f.from, f.to), [f.from, f.to]);
  const now = useMemo(() => totals(applyFilters(txns, f), income), [txns, f, income]);
  // Only compare with a period the files fully cover; a half-loaded one makes every change look huge.
  const before = useMemo(() => {
    const prev = previousPeriod(f);
    return prev.from < first ? null : totals(applyFilters(txns, prev), income);
  }, [txns, f, income, first]);
  const delta = (key: "spent" | "shared" | "personal" | "income") => (before ? change(now[key], before[key]) : null);
  // The month chart stacks by category, or by shared and personal.
  const [stackBy, setStackBy] = useState<"category" | "kind">("category");
  const monthLayers = useMemo(() => {
    const inRange = applyFilters(txns, f, "month");
    return stackBy === "kind"
      ? kindLayers(byMonth(inRange, months, income))
      : layers(byCategory(inRange, months, income));
  }, [txns, f, months, income, stackBy]);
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

      <FilterChips f={f} set={set} me={me} />

      <section className="panel">
        <div className="panel-head">
          <h2>{what} by month</h2>
          <div className="seg-toggle" role="group" aria-label="Stack the months by">
            {(
              [
                ["category", "By category"],
                ["kind", "Shared and personal"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                className={stackBy === k ? "on" : ""}
                aria-pressed={stackBy === k}
                onClick={() => setStackBy(k)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="legend">
            {[...monthLayers].reverse().map((l) => (
              <span key={l.id}>
                <span className="swatch" style={{ background: l.color }} />
                {l.label}
              </span>
            ))}
          </div>
        </div>
        <MonthChart months={months} layers={monthLayers} selected={f.month} onSelect={(month) => set({ month })} />
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Where it went</h2>
          <span className="muted">money in, split into shared, personal and kept, then by category</span>
        </div>
        <div className="scroll-x">
          <FlowChart txns={flowTxns} income={income} selected={f.category} onSelect={(category) => set({ category })} />
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Categories by month</h2>
          <span className="muted">
            dollars; a stronger colour is further over that category's average month. Click one to see its transactions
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
                  <span className="ledger-name">
                    <CatDot category={c.category} />
                    {categoryLabel(c.category)}
                  </span>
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

      <p className="to-register">
        <button className="btn" onClick={onRegister}>
          See these {now.count.toLocaleString()} purchases in the register →
        </button>
      </p>
    </>
  );
}
