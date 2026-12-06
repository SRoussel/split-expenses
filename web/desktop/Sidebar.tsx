// The sidebar: the screens, with what's waiting in the Inbox and how many statements are out, and the theme.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { type Data } from "./types";

type Theme = "system" | "light" | "dark";
export type Screen =
  "register" | "review" | "statements" | "budgets" | "where" | "changes" | "recurring" | "prices" | "year" | "worth";

/** The reports, as tabs along the top of Reports. */
export const REPORTS: { id: Screen; label: string }[] = [
  { id: "where", label: "Where it went" },
  { id: "changes", label: "What changed" },
  { id: "recurring", label: "Recurring charges" },
  { id: "prices", label: "What things cost" },
  { id: "year", label: "Year in review" },
];
export const isReport = (s: Screen) => REPORTS.some((r) => r.id === s);

export const SCREENS: { id: Screen; label: string }[] = [
  { id: "register", label: "Register" },
  { id: "review", label: "Inbox" },
  { id: "statements", label: "Statements" },
  { id: "budgets", label: "Budget" },
  { id: "where", label: "Reports" },
  { id: "worth", label: "Net worth" },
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
  due,
}: {
  data: Data;
  screen: Screen;
  onScreen: (s: Screen) => void;
  /** Statement transactions left to go through. */
  toGo: number | null;
  /** Accounts with a new statement out. */
  due: number;
}) {
  const txns = data.transactions;
  const refiled = useMemo(() => txns.filter((t) => t.original).length, [txns]);
  const [theme, setTheme] = useTheme();
  return (
    <aside className="side">
      <div className="brand">
        <span className="logo" aria-hidden="true">
          S
        </span>
        Split
      </div>

      <nav className="nav-group" aria-label="Views">
        {SCREENS.map((v) => (
          <NavItem
            key={v.id}
            on={screen === v.id || (v.id === "where" && isReport(screen))}
            onClick={() => onScreen(v.id)}
          >
            {v.label}
            {v.id === "review" && toGo ? (
              <span className="nav-count" aria-label={`${toGo} to go through`}>
                {toGo.toLocaleString()}
              </span>
            ) : null}
            {v.id === "statements" && due > 0 ? <span className="nav-due">{due} out</span> : null}
          </NavItem>
        ))}
      </nav>

      <div className="side-foot">
        {refiled > 0 && (
          <div>
            {refiled} refiled here (kept in <code>desktop-data/</code>)
          </div>
        )}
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
