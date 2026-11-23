// The sidebar: the views, where the transactions came from, statement dates, and the theme.

import * as api from "./api";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { monthOf } from "./analytics";
import { type Data } from "./types";
import { dayLabel, longDay, personLabel, rangeLabel, todayLocal } from "./format";

type Theme = "system" | "light" | "dark";
export type Screen = "overview" | "changes" | "budgets" | "recurring" | "prices" | "year" | "worth" | "review";

export const SCREENS: { id: Screen; label: string }[] = [
  { id: "overview", label: "Where the money goes" },
  { id: "changes", label: "What changed" },
  { id: "budgets", label: "Budgets" },
  { id: "recurring", label: "Recurring charges" },
  { id: "prices", label: "What things cost" },
  { id: "year", label: "Year in review" },
  { id: "worth", label: "Net worth" },
  { id: "review", label: "Go through statements" },
];

function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem("insights-theme") as Theme) || "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") delete root.dataset.theme;
    else root.dataset.theme = theme;
    try {
      localStorage.setItem("insights-theme", theme);
    } catch {
      /* private window: the choice just isn't remembered */
    }
  }, [theme]);
  return [theme, setTheme];
}

export default function Sidebar({
  data,
  screen,
  onScreen,
  toGo,
  changes,
}: {
  data: Data;
  screen: Screen;
  onScreen: (s: Screen) => void;
  /** Statement transactions left to go through. */
  toGo: number | null;
  /** Goes up when statements are added, so their dates are read again. */
  changes: number;
}) {
  const txns = data.transactions;
  const first = monthOf(txns[txns.length - 1].date);
  const last = monthOf(txns[0].date);
  const refiled = useMemo(() => txns.filter((t) => t.original).length, [txns]);
  const [theme, setTheme] = useTheme();
  return (
    <aside className="side">
      <div className="brand">
        <span className="logo" aria-hidden="true">
          S
        </span>
        SPLIT
      </div>

      <nav className="nav-group" aria-label="Views">
        {SCREENS.map((v) => (
          <NavItem key={v.id} on={screen === v.id} onClick={() => onScreen(v.id)}>
            {v.label}
            {v.id === "review" && toGo ? (
              <span className="nav-count" aria-label={`${toGo} to go through`}>
                {toGo.toLocaleString()}
              </span>
            ) : null}
          </NavItem>
        ))}
      </nav>

      <div className="side-foot">
        {refiled > 0 && (
          <div>
            {refiled} refiled here (kept in <code>desktop-data/</code>)
          </div>
        )}
        <details>
          <summary>
            {txns.length.toLocaleString()} transactions · {rangeLabel(first, last)}
          </summary>
          <ul>
            {data.sources.map((s) => (
              <li key={s.dir}>
                <code>{s.dir}</code>
                <span>
                  {s.kept} used{s.rows > s.kept ? `, ${s.rows - s.kept} already in newer files` : ""}
                  {s.skipped ? `, ${s.skipped} unreadable` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
        <StatementDates me={data.me} changes={changes} />
        <div className="theme" role="group" aria-label="Theme">
          {(["system", "light", "dark"] as Theme[]).map((t) => (
            <button key={t} className={theme === t ? "on" : ""} onClick={() => setTheme(t)}>
              {t === "system" ? "Auto" : t === "light" ? "Light" : "Dark"}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}

function NavItem({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button className={`nav-item${on ? " on" : ""}`} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

/** The same day a month on ("2026-10-31" -> "2026-11-30"), when the next statement should be out. */
function monthOn(d: string): string {
  const [y, m, day] = d.split("-").map(Number);
  const last = new Date(y, m + 1, 0).getDate();
  return `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Where each account's statements stop, so you know which ones to download next. */
function StatementDates({ me, changes }: { me: string; changes: number }) {
  const [list, setList] = useState<api.Statement[] | null>(null);
  useEffect(() => {
    api
      .getStatements()
      .then(setList)
      .catch(() => setList(null));
  }, [changes]);
  if (!list?.length) return null;
  const today = todayLocal();
  const monthly = (s: api.Statement) => s.kind === "bank" || s.kind === "card";
  const due = list.filter((s) => monthly(s) && monthOn(s.date) <= today).length;
  return (
    <details>
      <summary>Statements · {due ? `${due} new to download` : "up to date"}</summary>
      <ul>
        {list.map((s) => (
          <li key={`${s.person}|${s.ref}`}>
            <code>
              {s.name ?? `••${s.ref}`}
              {s.person !== me ? ` (${personLabel(s.person, me)})` : ""}
            </code>
            <span>
              to {longDay(s.date)}
              {monthly(s) &&
                (monthOn(s.date) <= today ? " · next one's out" : ` · next about ${dayLabel(monthOn(s.date))}`)}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
