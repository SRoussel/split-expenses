// Categories by month: a grid with a row per category and a column per month, so a category's
// months read across and a month's categories read down. Each cell is shaded by where it sits
// between its row's smallest and biggest month, so a heavy month stands out in a small category
// as much as in a big one, and a steady one like rent stays light. The shading is one green in
// six steps: it shows how much, so it doesn't take the category's own colour.

import { categoryLabel, monthLabel, monthName, moneyRound } from "./format";
import type { CategoryRow } from "./analytics";
import CatDot from "./CatDot";

const STEPS = 6; // --heat-0 … --heat-5 in desktop.css

const dollars = (cents: number) => (cents < 0 ? "−" : "") + Math.round(Math.abs(cents) / 100).toLocaleString("en-US");

export default function CategoryMonths({
  rows,
  months,
  category,
  month,
  onPick,
}: {
  rows: CategoryRow[];
  months: string[];
  category: string | null;
  month: string | null;
  onPick: (category: string | null, month: string | null) => void;
}) {
  if (!rows.length) return <p className="empty">Nothing here.</p>;
  const columnTotals = months.map((_, i) => rows.reduce((n, r) => n + r.perMonth[i], 0));
  const all = columnTotals.reduce((a, b) => a + b, 0);
  const year = (m: string, i: number) => (i === 0 || m.endsWith("-01") ? m.slice(0, 4) : "");

  return (
    <div className="scroll-x">
      <table className="grid-table cat-months">
        <thead>
          <tr>
            <th scope="col">Category</th>
            {months.map((m, i) => (
              <th key={m} scope="col" className={`num${m === month ? " on" : ""}`}>
                <button
                  className="row-button"
                  onClick={() => onPick(category, m === month ? null : m)}
                  title={monthName(m)}
                >
                  {monthLabel(m)}
                </button>
                <span className="cell-sub">{year(m, i)}</span>
              </th>
            ))}
            <th scope="col" className="num">
              Total
            </th>
            <th scope="col" className="num">
              A month
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            // Shaded from the row's smallest month to its biggest: a steady row (rent) stays light.
            const spent = r.perMonth.filter((c) => c > 0);
            const low = Math.min(...spent);
            const range = Math.max(...spent) - low;
            return (
              <tr key={r.category} className={r.category === category ? "on" : ""}>
                <th scope="row">
                  <button
                    className="row-button"
                    onClick={() => onPick(r.category === category ? null : r.category, month)}
                  >
                    <CatDot category={r.category} />
                    {categoryLabel(r.category)}
                  </button>
                </th>
                {r.perMonth.map((c, i) => {
                  const m = months[i];
                  const picked = r.category === category && m === month;
                  const step = range > 0 ? Math.round(((c - low) / range) * (STEPS - 1)) : 0;
                  return (
                    <td
                      key={m}
                      className={`num cell${c ? "" : " zero"}${c > 0 && step >= 4 ? " deep" : ""}${m === month ? " col-on" : ""}${picked ? " picked" : ""}`}
                      style={c > 0 ? ({ "--heat": `var(--heat-${step})` } as React.CSSProperties) : undefined}
                      title={`${categoryLabel(r.category)}, ${monthName(m)}: ${moneyRound(c)}`}
                      onClick={() => onPick(picked ? null : r.category, picked ? null : m)}
                    >
                      {c ? dollars(c) : "–"}
                    </td>
                  );
                })}
                <td className="num strong">{dollars(r.total)}</td>
                <td className="num muted">{dollars(r.total / months.length)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            {columnTotals.map((c, i) => (
              <td key={months[i]} className={`num${months[i] === month ? " col-on" : ""}`}>
                {dollars(c)}
              </td>
            ))}
            <td className="num strong">{dollars(all)}</td>
            <td className="num muted">{dollars(all / months.length)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
