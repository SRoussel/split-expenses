// The desktop page's views, rendered to HTML with made-up transactions: each one draws
// without throwing and says what it should. Effects (fetching, key handlers) don't run here.

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToString } from "react-dom/server";
import { byMerchant, type Filters } from "./analytics.ts";
import BudgetsView from "./BudgetsView.tsx";
import ChangesView from "./ChangesView.tsx";
import FilterBar from "./FilterBar.tsx";
import MerchantsPanel from "./MerchantsPanel.tsx";
import Overview from "./Overview.tsx";
import PricesView from "./PricesView.tsx";
import RecurringView from "./RecurringView.tsx";
import RegisterView from "./RegisterView.tsx";
import { kindLayers, layers } from "./MonthChart.tsx";
import { heatCell } from "./CatDot.tsx";
import { gridSpends, shortOdds } from "./WhatMatters.tsx";
import ReviewView from "./ReviewView.tsx";
import Sidebar from "./Sidebar.tsx";
import StatementsView, { coverage, isDue } from "./StatementsView.tsx";
import type { Statement } from "./api.ts";
import TransactionsPanel from "./TransactionsPanel.tsx";
import type { Data, Txn } from "./types.ts";
import WorthView from "./WorthView.tsx";
import YearView from "./YearView.tsx";

const INCOME = "income";
const CATEGORIES = ["groceries", "dining", "household", "other"];

let n = 0;
function txn(date: string, cents: number, merchant: string, category: string, extra: Partial<Txn> = {}): Txn {
  n += 1;
  return {
    id: `t${n}`,
    date,
    cents,
    vendor: merchant.toUpperCase(),
    auto: merchant,
    merchant,
    category,
    kind: "personal",
    person: "me",
    source: ".",
    ...extra,
  };
}

// A year of made-up months: groceries and a streaming plan every month, a paycheck, and a
// dinner shared with the partner. Newest first, as split-insights sends them.
const TXNS: Txn[] = [];
for (let m = 1; m <= 12; m++) {
  const mm = String(m).padStart(2, "0");
  TXNS.push(
    txn(`2025-${mm}-03`, 8_000 + m * 100, "Corner Grocer", "groceries"),
    txn(`2025-${mm}-10`, 1_599, "Streamy", "other"),
    txn(`2025-${mm}-15`, 400_000, "Acme Payroll", INCOME),
    txn(`2025-${mm}-20`, 6_000, "Bistro Uno", "dining", { kind: "shared", person: m % 2 ? "me" : "partner" }),
  );
}
TXNS.sort((a, b) => (a.date < b.date ? 1 : -1));

const DATA: Data = {
  transactions: TXNS,
  sources: [
    { dir: ".", person: "me", rows: TXNS.length, kept: TXNS.length, skipped: 0, updated: "2026-01-01T00:00:00" },
  ],
  sent: [],
  categories: CATEGORIES,
  income: INCOME,
  me: "me",
  budgets: { groceries: 90_000 },
};

const FILTERS: Filters = {
  from: "2025-01",
  to: "2025-12",
  person: null,
  kind: null,
  category: null,
  merchant: null,
  month: null,
  query: "",
};

const noop = () => {};
const save = async () => {};
const autos = new Map(TXNS.map((t) => [t.merchant, new Set([t.auto])]));
// Text as it reads: React's <!-- --> markers between pieces of text add nothing.
const text = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

test("where it went says what was spent and lists the merchants", () => {
  const html = text(
    renderToString(
      <Overview
        txns={TXNS}
        income={INCOME}
        me="me"
        f={FILTERS}
        set={noop}
        preset="12m"
        autosByMerchant={autos}
        onRename={save}
        onRegister={noop}
      />,
    ),
  );
  assert.match(html, /You spent/);
  assert.match(html, /in the last 12 months/);
  for (const m of ["Corner Grocer", "Streamy", "Bistro Uno"]) assert.match(html, new RegExp(m));
});

test("where it went, narrowed to a merchant, names it", () => {
  const html = text(
    renderToString(
      <Overview
        txns={TXNS}
        income={INCOME}
        me="me"
        f={{ ...FILTERS, merchant: "Streamy" }}
        set={noop}
        preset="12m"
        autosByMerchant={autos}
        onRename={save}
        onRegister={noop}
      />,
    ),
  );
  assert.match(html, /at Streamy/);
});

test("the sidebar shows the screens, the Inbox count and statements out", () => {
  const html = text(renderToString(<Sidebar data={DATA} screen="register" onScreen={noop} toGo={3} due={2} />));
  for (const s of ["Register", "Inbox", "Statements", "Budget", "Reports", "Net worth"])
    assert.match(html, new RegExp(s));
  assert.match(html, /Inbox 3/);
  assert.match(html, /2 out/);
});

test("the register counts and lists the transactions for the filters", () => {
  const html = text(
    renderToString(
      <RegisterView
        txns={TXNS}
        income={INCOME}
        me="me"
        allCategories={CATEGORIES}
        f={{ ...FILTERS, merchant: "Streamy" }}
        set={noop}
        onAdd={noop}
        onClassify={save}
        onRemember={save}
      />,
    ),
  );
  assert.match(html, /Streamy/);
  assert.doesNotMatch(html, /Corner Grocer/, "only the filtered merchant");
});

const statement = (date: string, dates: string[], kind = "card"): Statement => ({
  person: "me",
  ref: "5521",
  kind,
  date,
  file: "visa.pdf",
  name: "Visa",
  dates,
});

test("statement coverage marks the months in, a gap, and the next one out", () => {
  const months = ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
  const s = statement("2026-10-28", ["2026-08-28", "2026-10-28"]);
  assert.deepEqual(coverage(s, months, "2026-12-05"), ["in", "missing", "in", "due", "none"]);
  assert.ok(isDue(s, "2026-12-05"), "November's is out by December");
  assert.deepEqual(
    coverage(s, months, "2026-12-30"),
    ["in", "missing", "in", "due", "due"],
    "and December's by the 28th",
  );
  assert.ok(!isDue(s, "2026-11-20"), "not before the 28th");
  assert.deepEqual(coverage(s, months, "2026-11-20"), ["in", "missing", "in", "none", "none"]);
  const brokerage = statement("2026-09-30", ["2026-09-30"], "investment");
  assert.ok(!isDue(brokerage, "2026-12-05"), "downloads come whenever you like");
  assert.deepEqual(coverage(brokerage, months, "2026-12-05"), ["none", "in", "none", "none", "none"]);
});

test("statements draws before the dates arrive, with where the transactions came from", () => {
  const html = text(renderToString(<StatementsView data={DATA} changes={0} onInbox={noop} />));
  assert.match(html, /Reading your statements/);
  assert.match(html, /Where the transactions come from/);
});

test("the filter bar offers whose, when there are two of you", () => {
  const html = text(
    renderToString(
      <FilterBar
        overview
        f={FILTERS}
        set={noop}
        preset="12m"
        onPreset={noop}
        people={["me", "partner"]}
        me="me"
        searchRef={{ current: null }}
        onExport={noop}
      />,
    ),
  );
  assert.match(html, /Whose/);
  assert.match(html, /Export for the phone/);
});

test("the merchants and transactions panels list what they're given", () => {
  assert.match(
    text(
      renderToString(
        <MerchantsPanel
          rows={byMerchant(TXNS, INCOME)}
          selected={null}
          onSelect={noop}
          autosByMerchant={autos}
          onRename={save}
        />,
      ),
    ),
    /Corner Grocer/,
  );
  const html = text(
    renderToString(
      <TransactionsPanel
        txns={TXNS.slice(0, 4)}
        all={TXNS}
        me="me"
        income={INCOME}
        categories={CATEGORIES}
        onMerchant={noop}
        onAdd={noop}
        onClassify={save}
        onRemember={save}
      />,
    ),
  );
  assert.match(html, /Bistro Uno/);
});

test("the other views draw from the same transactions", () => {
  const views = {
    changes: <ChangesView txns={TXNS} income={INCOME} month={null} onMonth={noop} onOpen={noop} />,
    budgets: (
      <BudgetsView
        txns={TXNS}
        income={INCOME}
        budgets={DATA.budgets!}
        month="2025-12"
        onMonth={noop}
        onSave={save}
        onOpen={noop}
      />
    ),
    recurring: <RecurringView txns={TXNS} income={INCOME} today="2025-12-31" onOpen={noop} />,
    prices: <PricesView txns={TXNS} income={INCOME} onOpen={noop} />,
    year: <YearView txns={TXNS} income={INCOME} onOpen={noop} />,
  };
  for (const [name, view] of Object.entries(views)) {
    assert.ok(text(renderToString(view)).trim().length > 0, `${name} drew nothing`);
  }
  assert.match(text(renderToString(views.recurring)), /Streamy/, "a monthly charge is recurring");
  assert.match(text(renderToString(views.budgets)), /Groceries/);
});

test("the views that load from split-insights start out waiting", () => {
  // Their fetches run in effects, which don't run here: just check they draw before the answer.
  assert.doesNotThrow(() => renderToString(<WorthView txns={TXNS} income={INCOME} />));
  assert.doesNotThrow(() => renderToString(<ReviewView me="me" onChanged={noop} onExport={noop} />));
});

test("spending by month stacks the hued categories biggest first, the rest folded in grey", () => {
  const row = (category: string, perMonth: number[]) => ({
    category,
    perMonth,
    total: perMonth.reduce((a, b) => a + b, 0),
    count: 1,
    share: 0,
  });
  const got = layers([
    row("groceries", [300, 200]),
    row("health", [50, 0]),
    row("housing", [1000, 1000]),
    row("gift", [0, 20]),
  ]);
  assert.deepEqual(
    got.map((l) => [l.id, l.label, l.perMonth]),
    [
      ["housing", "Housing", [1000, 1000]],
      ["groceries", "Groceries", [300, 200]],
      ["rest", "Everything else", [50, 20]],
    ],
  );
  assert.equal(got[2].color, "var(--cat-other)");
});

test("the month chart stacks shared under personal, leaving out an empty one", () => {
  const got = kindLayers([
    { month: "2026-01", shared: 500, personal: 0 },
    { month: "2026-02", shared: 300, personal: 0 },
  ]);
  assert.deepEqual(
    got.map((l) => [l.id, l.perMonth]),
    [["shared", [500, 300]]],
  );
  assert.equal(
    kindLayers([{ month: "2026-01", shared: 1, personal: 2 }])
      .map((l) => l.id)
      .join(),
    "shared,personal",
  );
});

test("a shaded cell takes its category's colour, with its own figure colour only on the strongest step", () => {
  const style = (c: string, step: number) => heatCell(c, 500, step) as Record<string, string>;
  assert.match(style("health", 2)["--heat"], /var\(--cat-health\) 30%/);
  assert.equal(style("dining", 4).color, undefined);
  assert.equal(style("dining", 5).color, "var(--on-dining, var(--text))");
  assert.equal(heatCell("dining", 0, 5), undefined);
});

test("the odds grid's spending rows hold your own, span the safe amount, most first", () => {
  const rows = gridSpends(4_500_00, 6_300_00);
  assert.ok(rows.includes(4_500_00));
  assert.deepEqual(
    rows,
    [...rows].sort((a, b) => b - a),
  );
  assert.ok(rows[0] > 6_300_00 && rows[rows.length - 1] < 4_500_00);
  assert.equal(new Set(rows).size, rows.length);
});

test("odds in a cell never round up past 9 in 10", () => {
  assert.equal(shortOdds(0.88), "8 in 10");
  assert.equal(shortOdds(0.9), "9 in 10");
  assert.equal(shortOdds(0.96), "19 in 20");
  assert.equal(shortOdds(0.999), "99+ in 100");
});
