// The desktop page: loads the transactions from split-insights, then the sidebar and whichever screen is open:
// the register (where it opens), the Inbox, Statements, Budget, Reports (tabs of charts) and Net worth.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { monthOf, presetRange, type Filters, type Preset } from "./analytics";
import { type Data, type Txn } from "./types";
import AddDialog from "./AddDialog";
import * as api from "./api";
import BudgetsView from "./BudgetsView";
import ChangesView from "./ChangesView";
import ExportDialog from "./ExportDialog";
import FilterBar, { PRESETS } from "./FilterBar";
import Overview from "./Overview";
import PricesView from "./PricesView";
import RecurringView from "./RecurringView";
import RegisterView from "./RegisterView";
import ReviewView from "./ReviewView";
import Sidebar, { isReport, REPORTS, type Screen } from "./Sidebar";
import StatementsView, { isDue } from "./StatementsView";
import { todayLocal } from "./format";
import WorthView from "./WorthView";
import YearView from "./YearView";

export default function App() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getData()
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) {
    return (
      <div className="splash">
        <h1>Couldn't load your transactions</h1>
        <p>{error}</p>
        <p className="muted">
          Is <code>uv run split-insights</code> still running? Start it again, then reload this page.
        </p>
      </div>
    );
  }
  if (!data) return <div className="splash muted">Loading…</div>;
  if (!data.transactions.length) {
    return (
      <div className="splash">
        <h1>No transactions yet</h1>
        <p className="muted">
          Go through a statement with <code>uv run split-statements</code>, then reload.
        </p>
      </div>
    );
  }
  return <Workspace data={data} onData={setData} />;
}

function Workspace({ data, onData }: { data: Data; onData: (d: Data) => void }) {
  const { transactions: txns, income, me } = data;
  const first = monthOf(txns[txns.length - 1].date);
  const last = monthOf(txns[0].date);
  // You first, then everyone else by name.
  const people = useMemo(
    () => [...new Set(txns.map((t) => t.person))].sort((a, b) => (a === me ? -1 : b === me ? 1 : a.localeCompare(b))),
    [txns, me],
  );

  // null when the months shown aren't one of the presets (opened from Year in review).
  const [preset, setPreset] = useState<Preset | null>("12m");
  const [screen, setScreen] = useState<Screen>("register");
  const [changesMonth, setChangesMonth] = useState<string | null>(null);
  const [budgetsMonth, setBudgetsMonth] = useState<string | null>(null);
  const [f, setF] = useState<Filters>(() => ({
    ...presetRange("12m", first, last),
    person: null,
    kind: null,
    category: null,
    merchant: null,
    month: null,
    query: "",
  }));
  const [exporting, setExporting] = useState(false);
  // The typed-in transaction being changed; null while adding one; undefined when closed.
  const [adding, setAdding] = useState<Txn | null | undefined>(undefined);
  const search = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, ...patch }));

  function choosePreset(p: Preset) {
    setPreset(p);
    const range = presetRange(p, first, last);
    setF((prev) => ({
      ...prev,
      ...range,
      month: prev.month && prev.month >= range.from && prev.month <= range.to ? prev.month : null,
    }));
  }

  // "/" jumps to search; Esc clears the search, then the selections.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return; // the dialog handles its own keys
      const typing = e.target instanceof HTMLInputElement;
      if (e.key === "/" && !typing) {
        e.preventDefault();
        search.current?.focus();
      } else if (e.key === "Escape") {
        setF((prev) =>
          prev.query
            ? { ...prev, query: "" }
            : { ...prev, month: null, category: null, merchant: null, person: null, kind: null },
        );
        if (typing) (e.target as HTMLInputElement).blur();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Every merchant name on the page, and the cleaned-up names each one covers.
  const autosByMerchant = useMemo(() => {
    const out = new Map<string, Set<string>>();
    for (const t of txns) {
      if (!out.has(t.merchant)) out.set(t.merchant, new Set());
      out.get(t.merchant)!.add(t.auto);
    }
    return out;
  }, [txns]);

  /** Send a change to split-insights, which saves it and answers with the updated data. */
  const save = async (change: Promise<Data>) => onData(await change);

  // How many statement transactions are left to go through, for the sidebar; and a count of
  // changes, so the sidebar's statement dates are read again after files are added.
  const [toGo, setToGo] = useState<number | null>(null);
  const [changes, setChanges] = useState(0);
  const countToGo = useCallback(() => {
    api
      .getReviewCount()
      .then((d) => setToGo(d.count))
      .catch(() => {});
  }, []);
  useEffect(countToGo, [countToGo]);

  // Accounts with a new statement out, for the sidebar; read again when statements are added.
  const [due, setDue] = useState(0);
  useEffect(() => {
    api
      .getStatements()
      .then((list) => setDue(list.filter((s) => isDue(s, todayLocal())).length))
      .catch(() => {});
  }, [changes]);

  /** Read the transactions again, after statements were gone through on the page. */
  const reload = useCallback(() => {
    api
      .getData()
      .then(onData)
      .catch(() => {});
    countToGo();
    setChanges((n) => n + 1);
  }, [onData, countToGo]);

  /** Show the merchants in `names` (cleaned-up names) as `to`; null puts them back. Saved by split-insights. */
  async function rename(names: string[], to: string | null) {
    await save(api.renameMerchants(names, to));
    set({ merchant: to ?? (names.length === 1 ? names[0] : null) });
  }

  // The other views use only who and what type; they pick their own months.
  const scoped = useMemo(
    () => txns.filter((t) => (!f.person || t.person === f.person) && (!f.kind || t.kind === f.kind)),
    [txns, f.person, f.kind],
  );

  /** From another view to the register, showing what was clicked across all time. */
  function openInRegister(patch: Partial<Filters>) {
    setScreen("register");
    const range = {
      ...presetRange("all", first, last),
      ...(patch.from && patch.to ? { from: patch.from, to: patch.to } : {}),
    };
    const match = PRESETS.find((p) => {
      const r = presetRange(p.id, first, last);
      return r.from === range.from && r.to === range.to;
    });
    setPreset(match?.id ?? null);
    setF((prev) => ({
      ...prev,
      ...presetRange("all", first, last),
      month: null,
      category: null,
      merchant: null,
      query: "",
      ...patch,
    }));
    window.scrollTo(0, 0);
  }

  return (
    <div className="shell">
      <Sidebar data={data} screen={screen} onScreen={setScreen} toGo={toGo} due={due} />

      <main className="main">
        <div className="sheet">
          {isReport(screen) && (
            <nav className="tabs" aria-label="Reports">
              {REPORTS.map((r) => (
                <button
                  key={r.id}
                  className={`tab${screen === r.id ? " on" : ""}`}
                  aria-pressed={screen === r.id}
                  onClick={() => setScreen(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </nav>
          )}
          {(screen === "register" || isReport(screen)) && (
            <FilterBar
              overview={screen === "register" || screen === "where"}
              categories={screen === "register" ? data.categories : undefined}
              f={f}
              set={set}
              preset={preset}
              onPreset={choosePreset}
              people={people}
              me={me}
              searchRef={search}
              onExport={() => setExporting(true)}
            />
          )}
          {screen === "changes" ? (
            <ChangesView
              txns={scoped}
              income={income}
              month={changesMonth}
              onMonth={setChangesMonth}
              onOpen={openInRegister}
            />
          ) : screen === "budgets" ? (
            <BudgetsView
              txns={txns}
              income={income}
              budgets={data.budgets ?? {}}
              month={budgetsMonth}
              onMonth={setBudgetsMonth}
              onSave={(budgets) => save(api.saveBudgets(budgets))}
              onOpen={openInRegister}
            />
          ) : screen === "worth" ? (
            <WorthView txns={txns} income={income} />
          ) : screen === "review" ? (
            <ReviewView me={me} onChanged={reload} onExport={() => setExporting(true)} />
          ) : screen === "statements" ? (
            <StatementsView data={data} changes={changes} onInbox={() => setScreen("review")} />
          ) : screen === "year" ? (
            <YearView txns={scoped} income={income} onOpen={openInRegister} />
          ) : screen === "prices" ? (
            <PricesView txns={scoped} income={income} onOpen={openInRegister} />
          ) : screen === "recurring" ? (
            <RecurringView txns={scoped} income={income} today={txns[0].date} onOpen={openInRegister} />
          ) : screen === "where" ? (
            <Overview
              txns={txns}
              income={income}
              me={me}
              f={f}
              set={set}
              preset={preset}
              autosByMerchant={autosByMerchant}
              onRename={rename}
              onRegister={() => (setScreen("register"), window.scrollTo(0, 0))}
            />
          ) : (
            <RegisterView
              txns={txns}
              income={income}
              me={me}
              allCategories={data.categories}
              f={f}
              set={set}
              onAdd={setAdding}
              onClassify={(changes) => save(api.classify(changes))}
              onRemember={(rules) => save(api.remember(rules))}
            />
          )}
        </div>
        <div className="torn" aria-hidden="true" />
      </main>
      {exporting && <ExportDialog data={data} onData={onData} onClose={() => setExporting(false)} />}
      {adding !== undefined && (
        <AddDialog
          txn={adding}
          seriesSize={adding?.series ? txns.filter((t) => t.series === adding.series).length : 0}
          me={me}
          people={people}
          income={income}
          categories={data.categories}
          merchants={[...autosByMerchant.keys()].sort()}
          onSave={(body) => save(api.changeAdded(body))}
          onClose={() => setAdding(undefined)}
        />
      )}
    </div>
  );
}
