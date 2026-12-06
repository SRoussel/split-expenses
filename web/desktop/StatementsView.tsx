// Statements: what's in and what's due. Each account's newest statement, when the next one
// should be out, and the past year month by month: a month is covered when a statement runs
// to a day in it. Adding files happens in the Inbox, which goes through them.

import { useEffect, useState } from "react";
import * as api from "./api";
import { monthOf, monthRange, shiftMonth } from "./analytics";
import { type Data } from "./types";
import Lede, { Fig } from "./Lede";
import { dayLabel, longDay, monthLabel, monthName, personLabel, rangeLabel, todayLocal } from "./format";

/** The same day a month on ("2026-10-31" -> "2026-11-30"), when the next statement should be out. */
export function monthOn(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  const last = new Date(y, m + 1, 0).getDate();
  return `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Bank and card statements come monthly; investment downloads whenever you take one. */
export const isMonthly = (s: api.Statement) => s.kind === "bank" || s.kind === "card";

/** A monthly account with a newer statement out than the one you have. */
export const isDue = (s: api.Statement, today: string) => isMonthly(s) && monthOn(s.date) <= today;

export type Cell = "in" | "missing" | "due" | "none";

/**
 * The account's past twelve months, oldest first: "in" when a statement runs to a day in the
 * month, "missing" for a month between its first and newest statement that none covers, "due"
 * for each month after the newest whose statement day has come (so is out to download), and
 * "none" before its first statement or for a statement not out yet.
 */
export function coverage(s: api.Statement, months: string[], today: string): Cell[] {
  const covered = new Set(s.dates.map(monthOf));
  const first = monthOf(s.dates[0] ?? s.date);
  const newest = monthOf(s.date);
  const day = Number(s.date.slice(8, 10));
  /** The day the statement for month `m` runs to: the newest's day of the month, or the month's last. */
  const runsTo = (m: string) => {
    const [y, mo] = m.split("-").map(Number);
    return `${m}-${String(Math.min(day, new Date(y, mo, 0).getDate())).padStart(2, "0")}`;
  };
  return months.map((m) => {
    if (covered.has(m)) return "in";
    if (!isMonthly(s)) return "none";
    if (m > first && m < newest) return "missing";
    if (m > newest && runsTo(m) <= today) return "due";
    return "none";
  });
}

const CELL_LABEL: Record<Cell, string> = { in: "statement", missing: "missing", due: "next one's out", none: "" };

export default function StatementsView({
  data,
  changes,
  onInbox,
}: {
  data: Data;
  /** Goes up when statements are added, so the dates are read again. */
  changes: number;
  /** Open the Inbox, where files are added and gone through. */
  onInbox: () => void;
}) {
  const [list, setList] = useState<api.Statement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .getStatements()
      .then(setList)
      .catch((e: Error) => setError(e.message));
  }, [changes]);

  const today = todayLocal();
  const months = monthRange(shiftMonth(monthOf(today), -11), monthOf(today));
  const txns = data.transactions;
  const rows = (list ?? []).map((s) => ({ s, cells: coverage(s, months, today) }));
  // Most needing attention first: due, then with a gap, then the rest by name.
  rows.sort(
    (a, b) =>
      Number(isDue(b.s, today)) - Number(isDue(a.s, today)) ||
      Number(b.cells.includes("missing")) - Number(a.cells.includes("missing")) ||
      (a.s.name ?? a.s.ref).localeCompare(b.s.name ?? b.s.ref),
  );
  const due = rows.filter((r) => isDue(r.s, today)).length;
  const gaps = rows.filter((r) => r.cells.includes("missing")).length;

  return (
    <>
      <Lede
        eyebrow="Statements"
        stats={[
          `${rows.length} accounts`,
          gaps > 0 && `${gaps} with a month missing`,
          `transactions from ${rangeLabel(monthOf(txns[txns.length - 1].date), monthOf(txns[0].date))}`,
        ]}
        actions={
          <button className="btn primary" onClick={onInbox}>
            Add statements…
          </button>
        }
      >
        {list === null ? (
          <>Reading your statements…</>
        ) : due ? (
          <>
            <Fig>{due}</Fig> {due === 1 ? "account has" : "accounts have"} a new statement out.
          </>
        ) : (
          <>Every account is up to date.</>
        )}
      </Lede>

      {error && <p className="warn">Couldn't read the statements: {error}</p>}

      <section className="panel">
        <div className="panel-head">
          <h2>Accounts</h2>
          <div className="legend">
            <span>
              <span className="swatch cov-in" />
              Statement
            </span>
            <span>
              <span className="swatch cov-missing" />
              Missing
            </span>
            <span>
              <span className="swatch cov-due" />
              Next one's out
            </span>
          </div>
        </div>
        <div className="scroll-x">
          <table className="grid-table statements">
            <thead>
              <tr>
                <th>Account</th>
                <th>Newest runs to</th>
                <th>Next one</th>
                <th>
                  <span className="cov-months" aria-hidden="true">
                    {months.map((m) => (
                      <span key={m}>{monthLabel(m).slice(0, 1)}</span>
                    ))}
                  </span>
                  <span className="sr-only">The past 12 months</span>
                </th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, cells }) => {
                const late = isDue(s, today);
                const out = cells.filter((c) => c === "due").length;
                return (
                  <tr key={`${s.person}|${s.ref}`}>
                    <td>
                      <div className="strong">{s.name ?? `Account ••${s.ref}`}</div>
                      <div className="cell-sub">
                        {personLabel(s.person, data.me)} · {s.kind === "card" ? "card" : s.kind}
                        {s.name ? ` · ••${s.ref}` : ""}
                      </div>
                    </td>
                    <td className="nowrap">{longDay(s.date)}</td>
                    <td className="nowrap muted">
                      {isMonthly(s)
                        ? late
                          ? out > 1
                            ? `${out} out now`
                            : "out now"
                          : `about ${dayLabel(monthOn(s.date))}`
                        : "whenever you like"}
                    </td>
                    <td>
                      <span className="cov" role="img" aria-label={coverText(months, cells)}>
                        {cells.map((c, i) => (
                          <span
                            key={months[i]}
                            className={`cov-cell ${c}`}
                            title={`${monthName(months[i])}: ${CELL_LABEL[c] || "–"}`}
                          />
                        ))}
                      </span>
                    </td>
                    <td>
                      <span className={`status ${late ? "due" : cells.includes("missing") ? "gap" : "ok"}`}>
                        {late ? "Download" : cells.includes("missing") ? "Month missing" : "Up to date"}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {list !== null && rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty">
                    No statements yet. Add some in the Inbox.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Where the transactions come from</h2>
        </div>
        <ul className="sources">
          {data.sources.map((s) => (
            <li key={s.dir}>
              <code>{s.dir}</code>
              <span className="muted">
                {s.kept.toLocaleString()} used
                {s.rows > s.kept ? `, ${s.rows - s.kept} already in newer files` : ""}
                {s.skipped ? `, ${s.skipped} unreadable` : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** "Statements for Jan to Mar and May; missing Apr" for a screen reader. */
function coverText(months: string[], cells: Cell[]): string {
  const of = (c: Cell) => months.filter((_, i) => cells[i] === c).map(monthLabel);
  const parts = [
    of("in").length && `statements for ${of("in").join(", ")}`,
    of("missing").length && `missing ${of("missing").join(", ")}`,
    of("due").length && `next one out for ${of("due").join(", ")}`,
  ].filter(Boolean);
  return parts.join("; ") || "no statements in the past year";
}
