import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyFilters,
  budgetRows,
  emphasis,
  suggestBudget,
  byCategory,
  byMerchant,
  byMonth,
  change,
  monthRange,
  presetRange,
  previousPeriod,
  shiftMonth,
  similarNames,
  whatChanged,
  yearInReview,
  balanceAt,
  pointsFor,
  savingsRate,
  lastTwelve,
  unlinked,
  worthByMonth,
  latestNetWorth,
  allocation,
  fundsFor,
  priceChanges,
  towardTarget,
  worthMonths,
  withoutHome,
  findRecurring,
  totals,
  type Filters,
} from "./analytics.ts";
import type { Txn, Worth } from "./types.ts";

let n = 0;
const txn = (
  date: string,
  cents: number,
  merchant: string,
  category: string,
  kind: Txn["kind"] = "personal",
  person = "me",
): Txn => ({
  id: String(n++),
  date,
  cents,
  vendor: merchant.toUpperCase() + " SPRINGFIELD ME 1234 1111",
  auto: merchant,
  merchant,
  category,
  kind,
  person,
  source: ".",
});

const TXNS = [
  txn("2026-01-05", 8000, "Freshway", "groceries", "shared"),
  txn("2026-01-09", 1250, "Cafe Bluebell", "dining"),
  txn("2026-01-15", 300000, "Acme Corp", "income"),
  txn("2026-02-02", 6000, "Freshway", "groceries", "shared"),
  txn("2026-02-03", -1000, "Freshway", "groceries", "shared"), // a return
  txn("2026-02-20", 4000, "Cafe Bluebell", "dining", "personal", "jordan"),
  txn("2026-03-01", 2500, "Costco", "groceries", "shared"),
];

const all: Filters = {
  from: "2026-01",
  to: "2026-03",
  person: null,
  kind: null,
  category: null,
  merchant: null,
  month: null,
  query: "",
};

test("months: ranges across a year end, and shifting", () => {
  assert.deepEqual(monthRange("2025-11", "2026-02"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(monthRange("2026-03", "2026-03"), ["2026-03"]);
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-01", -13), "2024-12");
  assert.equal(shiftMonth("2025-12", 1), "2026-01");
});

test("presets end at the latest month with data", () => {
  assert.deepEqual(presetRange("12m", "2024-05", "2026-03"), { from: "2025-04", to: "2026-03" });
  assert.deepEqual(presetRange("ytd", "2024-05", "2026-03"), { from: "2026-01", to: "2026-03" });
  assert.deepEqual(presetRange("last-year", "2024-05", "2026-03"), { from: "2025-01", to: "2025-12" });
  assert.deepEqual(presetRange("all", "2024-05", "2026-03"), { from: "2024-05", to: "2026-03" });
});

test("totals: income is kept apart, and returns reduce spending", () => {
  const t = totals(applyFilters(TXNS, all), "income");
  assert.deepEqual(t, { spent: 20750, shared: 15500, personal: 5250, income: 300000, count: 6 });
});

test("filters: person, kind, period and search", () => {
  assert.equal(applyFilters(TXNS, { ...all, person: "jordan" }).length, 1);
  assert.equal(applyFilters(TXNS, { ...all, kind: "shared" }).length, 4);
  assert.equal(applyFilters(TXNS, { ...all, from: "2026-02", to: "2026-02" }).length, 3);
  assert.equal(applyFilters(TXNS, { ...all, query: "bluebell" }).length, 2);
  assert.equal(applyFilters(TXNS, { ...all, query: "SPRINGFIELD" }).length, TXNS.length, "matches the raw vendor too");
  assert.equal(applyFilters(TXNS, { ...all, query: "$40" }).length, 1, "an amount");
  assert.equal(applyFilters(TXNS, { ...all, query: "groc" }).length, 4, "a category");
});

test("a facet left out of its own filter still shows its other values", () => {
  const f = { ...all, month: "2026-02", category: "dining" };
  assert.equal(applyFilters(TXNS, f).length, 1);
  assert.equal(applyFilters(TXNS, f, "month").length, 2, "the chart sees every month of dining");
  assert.equal(applyFilters(TXNS, f, "category").length, 3, "the category table sees all of February");
});

test("byMonth: shared and personal per month, empty months included, income left out", () => {
  const rows = byMonth(TXNS, monthRange("2025-12", "2026-03"), "income");
  assert.deepEqual(rows, [
    { month: "2025-12", shared: 0, personal: 0 },
    { month: "2026-01", shared: 8000, personal: 1250 },
    { month: "2026-02", shared: 5000, personal: 4000 },
    { month: "2026-03", shared: 2500, personal: 0 },
  ]);
});

test("byCategory: biggest first, with shares and a per-month series", () => {
  const rows = byCategory(TXNS, monthRange("2026-01", "2026-03"), "income");
  assert.deepEqual(
    rows.map((r) => [r.category, r.total, r.count, r.perMonth]),
    [
      ["groceries", 15500, 4, [8000, 5000, 2500]],
      ["dining", 5250, 2, [1250, 4000, 0]],
    ],
  );
  assert.ok(Math.abs(rows[0].share + rows[1].share - 1) < 1e-9);
});

test("byMerchant: totals, visits, most-used category and last visit", () => {
  const rows = byMerchant(TXNS, "income");
  assert.deepEqual(rows[0], {
    merchant: "Freshway",
    total: 13000,
    count: 3,
    category: "groceries",
    last: "2026-02-03",
  });
  assert.equal(
    rows.find((r) => r.merchant === "Acme Corp"),
    undefined,
    "income isn't a merchant you spend at",
  );
});

test("previous period: same length just before, or the month before one picked month", () => {
  const p = previousPeriod(all);
  assert.deepEqual([p.from, p.to], ["2025-10", "2025-12"]);
  const m = previousPeriod({ ...all, month: "2026-03" });
  assert.deepEqual([m.from, m.to, m.month], ["2026-02", "2026-02", null]);
  assert.equal(change(150, 100), 0.5);
  assert.equal(change(100, 0), null);
});

test("similar names: same start once case, spaces and & are ignored", () => {
  const all = [
    "Owl & Turtle Bookshop",
    "Owl and Turtle Bookshop a",
    "OWL & TURTLE BOOKSHOP CAF",
    "Owlet Toys",
    "Ox",
    "Freshway",
  ];
  assert.deepEqual(similarNames("Owl & Turtle Bookshop", all), [
    "OWL & TURTLE BOOKSHOP CAF",
    "Owl and Turtle Bookshop a",
  ]);
  assert.deepEqual(similarNames("Ox", all), [], "too short to guess");
  assert.deepEqual(similarNames("Freshway", all), []);
});

test("what changed: a month against the average of the months before", () => {
  const rows = [
    // Groceries: $100 a month for three months, then $160.
    txn("2026-01-10", 10000, "Freshway", "groceries"),
    txn("2026-02-10", 10000, "Freshway", "groceries"),
    txn("2026-03-10", 10000, "Freshway", "groceries"),
    txn("2026-04-10", 16000, "Freshway", "groceries"),
    // A gym every month until April.
    txn("2026-01-02", 5000, "Gym", "health"),
    txn("2026-02-02", 5000, "Gym", "health"),
    txn("2026-03-02", 5000, "Gym", "health"),
    // Somewhere new in April.
    txn("2026-04-20", 2500, "New Place", "dining"),
    txn("2026-04-21", 1500, "New Place", "dining"),
    txn("2026-04-01", 999999, "Payroll", "income"),
  ];
  const c = whatChanged(rows, "2026-04", "income");
  assert.deepEqual(c.compared, ["2026-01", "2026-02", "2026-03"], "only months with data count");
  assert.equal(c.now, 20000);
  assert.equal(c.usual, 15000);
  assert.deepEqual(c.categories[0], { key: "groceries", now: 16000, usual: 10000, diff: 6000 });
  assert.deepEqual(
    c.categories.map((x) => x.key),
    ["groceries", "health", "dining"],
  );
  assert.deepEqual(c.fresh, [{ merchant: "New Place", category: "dining", total: 4000, count: 2 }]);
  assert.deepEqual(c.missing, [{ merchant: "Gym", usual: 5000, last: "2026-03-02" }]);
  assert.equal(whatChanged(rows, "2026-01", "income").compared.length, 0, "nothing before the first month");
});

test("recurring: steady pace and amount, price changes, and ones that stopped", () => {
  const monthly = (merchant: string, amounts: number[], start = 1, category = "entertainment") =>
    amounts.map((c, i) => txn(`2026-${String(start + i).padStart(2, "0")}-05`, c, merchant, category));
  const rows = [
    ...monthly("Streamy", [1599, 1599, 1599, 1799, 1799, 1799]), // went up in April
    ...monthly("Old App", [499, 499, 499], 1), // stopped after March
    ...monthly("Gym", [5000, 5000, 5000, 5000, 5000, 5000], 1, "health"),
    txn("2025-06-01", 9900, "Annual Thing", "other"),
    txn("2026-06-02", 9900, "Annual Thing", "other"),
    // Two plans at one store, and a one-off charge at the gym.
    // Two plans at one store: $2.99 on the 5th and $9.99 on the 20th, every month.
    ...[1, 2, 3, 4, 5, 6].flatMap((mo) => [
      txn(`2026-0${mo}-05`, 299, "App Store", "entertainment"),
      txn(`2026-0${mo}-20`, 999, "App Store", "entertainment"),
    ]),
    txn("2025-12-28", 1898, "Gym", "health"),
    // Electricity: every month, never the same amount.
    ...monthly("Power Co", [8812, 6420, 5133, 7790, 11020, 9375], 1, "utilities"),
    // The same grocery bill twice, by chance, ten months apart.
    txn("2025-08-03", 7393, "Corner Shop", "groceries"),
    txn("2026-06-01", 7393, "Corner Shop", "groceries"),
    // Groceries: often, but not steady.
    ...["01-03", "01-09", "01-20", "02-02", "02-05", "02-25", "03-14"].map((d, i) =>
      txn(`2026-${d}`, 3000 + i * 2500, "Freshway", "groceries"),
    ),
  ];
  const found = findRecurring(rows, "income", "2026-06-20");
  const by = new Map(found.map((r) => [r.merchant, r]));
  assert.equal(by.has("Freshway"), false, "irregular shopping isn't a subscription");
  assert.equal(by.has("Corner Shop"), false, "two equal bills months apart aren't a yearly charge");
  assert.deepEqual(
    found.map((r) => r.merchant),
    ["Power Co", "Gym", "Streamy", "App Store", "Annual Thing", "App Store", "Old App"],
    "active first, biggest yearly cost first",
  );

  const s = by.get("Streamy")!;
  assert.equal(s.cadence, "monthly");
  assert.equal(s.amount, 1799);
  assert.deepEqual(s.change, { from: 1599, since: "2026-04-05" });
  assert.equal(s.perYear, Math.round((1799 * 365.25) / 30.44));
  assert.equal(s.next, "2026-07-05");
  assert.equal(s.active, true);

  assert.equal(by.get("Old App")!.active, false);
  assert.equal(by.get("Gym")!.change, null, "a single odd charge isn't a price change");
  assert.equal(by.get("Annual Thing")!.cadence, "yearly");
  const power = by.get("Power Co")!;
  assert.equal(power.varies, true);
  assert.equal(power.amount, Math.round((7790 + 11020 + 9375) / 3), "the average of the last three bills");
  assert.equal(by.get("Streamy")!.varies, false);
  assert.deepEqual(
    found.filter((r) => r.merchant === "App Store").map((r) => [r.plan, r.cadence, r.active]),
    [
      [999, "monthly", true],
      [299, "monthly", true],
    ],
    "each plan at a store with several is found on its own",
  );
});

test("year in review: totals, the year before when it's covered, records and new places", () => {
  const rows = [
    // 2025: two months of data (Nov, Dec).
    txn("2025-11-03", 4000, "Freshway", "groceries", "shared"),
    txn("2025-12-03", 6000, "Freshway", "groceries", "shared"),
    // 2026: Jan to Mar, and the same months aren't in the files for 2025.
    txn("2026-01-03", 5000, "Freshway", "groceries", "shared"),
    txn("2026-01-15", 300000, "Payroll", "income"),
    txn("2026-02-10", 120000, "Skyline Air", "travel"),
    txn("2026-02-11", 900, "Cafe", "dining"),
    txn("2026-02-12", 900, "Cafe", "dining"),
    txn("2026-03-03", 7000, "Freshway", "groceries", "shared"),
    txn("2026-03-12", 900, "Cafe", "dining"),
  ];
  const withRent = [...rows, txn("2026-03-01", 185000, "Landlord", "housing", "shared")];
  assert.equal(yearInReview(withRent, "2026", "income").biggest?.merchant, "Skyline Air", "rent isn't a purchase");
  const r = yearInReview(rows, "2026", "income");
  assert.deepEqual(r.months, ["2026-01", "2026-02", "2026-03"]);
  assert.deepEqual(r.totals, { spent: 134700, shared: 12000, personal: 122700, income: 300000, count: 6 });
  assert.equal(r.previous, null, "Jan to Mar 2025 aren't in the files");
  assert.equal(r.categories[0].before, null);
  assert.equal(r.biggest?.merchant, "Skyline Air");
  assert.equal(r.mostVisited?.merchant, "Cafe");
  assert.equal(r.busiest?.month, "2026-02");
  assert.equal(r.quietest?.month, "2026-01");
  assert.deepEqual(
    r.fresh.map((m) => m.merchant),
    ["Skyline Air", "Cafe"],
    "Freshway was already visited in 2025",
  );

  // With the year before covered, categories compare against it.
  const later = yearInReview(
    [
      ...rows,
      txn("2027-01-03", 9000, "Freshway", "groceries", "shared"),
      txn("2027-02-01", 100, "Cafe", "dining"),
      txn("2027-03-01", 100, "Cafe", "dining"),
    ],
    "2027",
    "income",
  );
  assert.deepEqual(later.previous, { spent: 134700, shared: 12000, personal: 122700, income: 300000, count: 6 });
  assert.deepEqual(
    later.categories.map((c) => [c.category, c.total, c.before]),
    [
      ["groceries", 9000, 12000],
      ["dining", 200, 2700],
    ],
  );
});

test("net worth: statements fill in an account's history, typed balances win, debt counts against", () => {
  const worth: Worth = {
    me: "me",
    people: ["jordan", "me"],
    types: {
      checking: { group: "cash", debt: false },
      retirement: { group: "retirement", debt: false },
      "credit card": { group: "debt", debt: true },
    },
    accounts: [
      { id: "chk", name: "Checking", owner: "me", type: "checking", match: "3344", closed: false },
      { id: "401k", name: "401k", owner: "jordan", type: "retirement", match: null, closed: false },
      { id: "card", name: "Card", owner: "joint", type: "credit card", match: "8899", closed: false },
    ],
    problems: [],
    balances: [
      { account: "401k", date: "2026-01-31", cents: 5_000_000 },
      { account: "chk", date: "2026-02-09", cents: 999 }, // typed over the statement's
    ],
    found: [
      { ref: "3344", kind: "bank", date: "2026-01-09", cents: 200_000, person: "me", file: "a.pdf" },
      { ref: "3344", kind: "bank", date: "2026-02-09", cents: 300_000, person: "me", file: "b.pdf" },
      { ref: "3344", kind: "bank", date: "2026-02-09", cents: 777, person: "jordan", file: "c.pdf" }, // someone else's account
      { ref: "8899", kind: "card", date: "2026-02-11", cents: 50_000, person: "jordan", file: "d.pdf" },
      { ref: "1111", kind: "bank", date: "2026-02-01", cents: 1, person: "me", file: "e.pdf" },
      { ref: "1111", kind: "bank", date: "2026-03-01", cents: 2, person: "me", file: "f.pdf" },
    ],
  };
  const chk = pointsFor(worth.accounts[0], worth);
  assert.deepEqual(
    chk.map((p) => [p.date, p.cents, p.from]),
    [
      ["2026-01-09", 200_000, "statement"],
      ["2026-02-09", 999, "typed"],
    ],
  );
  assert.equal(balanceAt(chk, "2025-12"), null, "before the first balance");
  assert.equal(balanceAt(chk, "2026-03"), 999, "carried forward");

  assert.deepEqual(worthMonths(worth), ["2026-01", "2026-02", "2026-03"]);
  const rows = worthByMonth(worth, worthMonths(worth));
  assert.deepEqual(rows[0], {
    month: "2026-01",
    groups: { cash: 200_000, invested: 0, retirement: 5_000_000, property: 0, debt: 0 },
    mortgage: 0,
    net: 5_200_000,
  });
  assert.equal(rows[1].groups.debt, 50_000, "a joint card matches statements from either of you");
  assert.equal(rows[1].net, 999 + 5_000_000 - 50_000);
  assert.equal(worthByMonth(worth, ["2026-02"], "jordan")[0].net, 5_000_000, "just Jordan's");

  // For the phone's Home: the latest month and the one before, everyone's accounts.
  assert.deepEqual(latestNetWorth(worth), {
    month: "2026-03",
    cents: 999 + 5_000_000 - 50_000,
    previous_month: "2026-02",
    previous_cents: 999 + 5_000_000 - 50_000,
  });
  assert.equal(latestNetWorth({ ...worth, accounts: [] }), null, "no accounts, nothing to send");

  assert.deepEqual(
    unlinked(worth).map((u) => [u.ref, u.person, u.count, u.latest.cents]),
    [
      ["3344", "jordan", 1, 777],
      ["1111", "me", 2, 2],
    ],
  );
});

test("savings rate: the share of income not spent, with your part of what's shared", () => {
  const rows = [
    txn("2026-01-15", 500_000, "Payroll", "income"),
    txn("2026-01-20", 300_000, "Rent", "housing", "shared"),
    txn("2026-01-21", 50_000, "Cafe", "dining"),
    txn("2026-01-22", 100_000, "Groceries", "groceries", "shared", "jordan"),
    txn("2026-01-23", 40_000, "Shoes", "shopping", "personal", "jordan"),
    txn("2026-02-15", 500_000, "Payroll", "income"),
  ];
  assert.deepEqual(savingsRate(rows, ["2026-01"], "income"), {
    earned: 500_000,
    spent: 250_000, // half the rent, the cafe, half of Jordan's groceries; not Jordan's shoes
    kept: 250_000,
    rate: 0.5,
    months: 1,
    leftOut: ["jordan"],
  });
  const both = [...rows, txn("2026-01-15", 400_000, "Payroll", "income", "personal", "jordan")];
  assert.equal(savingsRate(both, ["2026-01"], "income").spent, 490_000, "both incomes: all of it");
  const split = [{ ...rows[1], share: 70 }, rows[0]];
  assert.equal(savingsRate(split, ["2026-01"], "income").spent, 210_000, "a shared one at its own split");
  assert.equal(savingsRate(rows, ["2025-12"], "income").rate, null, "no income, no rate");
});

test("the saving year ends at the last full month, past anything dated ahead", () => {
  const rows = [txn("2026-12-01", 1, "Rent", "housing"), txn("2026-11-02", 1, "X", "dining")];
  assert.deepEqual(lastTwelve(rows, "2026-11-18").slice(-1), ["2026-10"]);
  assert.equal(lastTwelve(rows, "2026-11-18").length, 12);
  assert.deepEqual(lastTwelve([txn("2026-03-05", 1, "X", "dining")], "2026-11-18").slice(-1), ["2026-03"]);
});

test("net worth without the home leaves out the house and its mortgage together, not other loans", () => {
  const rows = [
    {
      month: "2026-01",
      groups: { cash: 10_000, invested: 0, retirement: 0, property: 500_000, debt: 320_000 },
      mortgage: 300_000,
      net: 10_000 + 500_000 - 320_000,
    },
  ];
  assert.deepEqual(withoutHome(rows)[0], {
    month: "2026-01",
    groups: { cash: 10_000, invested: 0, retirement: 0, property: 0, debt: 20_000 },
    mortgage: 0,
    net: 10_000 - 20_000,
  });
});

test("budgets: this month against the budget, the year's average, and months over", () => {
  const t = (date: string, cents: number, category: string, kind: "shared" | "personal" = "shared", person = "me") =>
    ({
      id: date + cents + category,
      date,
      cents,
      vendor: "x",
      auto: "x",
      merchant: "x",
      category,
      kind,
      person,
      source: "",
    }) as Txn;
  const txns = [
    t("2026-10-03", 30000, "groceries"),
    t("2026-10-09", 25000, "groceries", "personal", "jordan"), // both of you count
    t("2026-10-10", -5000, "groceries"), // a return lowers it
    t("2026-10-12", 9000, "dining"),
    t("2026-10-15", 500000, "income", "personal"), // never a budget
    t("2026-09-05", 70000, "groceries"),
    t("2026-08-05", 40000, "groceries"),
    t("2025-09-05", 99999, "groceries"), // more than a year back: not counted
  ];
  const rows = budgetRows(txns, "2026-10", "income", { groceries: 60000, travel: 20000 });
  assert.deepEqual(
    rows.map((r) => [r.category, r.budget, r.spent, r.average, r.overMonths, r.monthsCounted]),
    [
      ["groceries", 60000, 50000, Math.round(160000 / 3), 1, 3],
      ["travel", 20000, 0, 0, 0, 3],
      ["dining", null, 9000, 3000, 0, 3],
    ],
  );
  assert.equal(suggestBudget(53334), 54000);
  assert.equal(suggestBudget(0), 0);
});

test("holdings: dollars per fund give each account's mix, applied to its latest balance", () => {
  const worth: Worth = {
    me: "me",
    people: ["me", "jordan"],
    types: {
      checking: { group: "cash", debt: false },
      investment: { group: "invested", debt: false },
      retirement: { group: "retirement", debt: false },
    },
    accounts: [
      { id: "chk", name: "Checking", owner: "me", type: "checking", match: null, closed: false },
      { id: "ira", name: "IRA", owner: "me", type: "retirement", match: null, closed: false },
      { id: "brk", name: "Brokerage", owner: "jordan", type: "investment", match: null, closed: false },
      { id: "old", name: "Old 401k", owner: "me", type: "retirement", match: null, closed: true },
    ],
    problems: [],
    found: [],
    balances: [
      { account: "chk", date: "2026-10-31", cents: 1_000_000 },
      { account: "ira", date: "2026-09-30", cents: 50_000_00 },
      { account: "ira", date: "2026-10-31", cents: 100_000_00 }, // doubled since the holdings were typed
      { account: "brk", date: "2026-10-31", cents: 20_000_00 },
      { account: "old", date: "2026-10-31", cents: 1 },
    ],
    holdings: {
      funds: [
        { id: "td", name: "Target 2055", ticker: null, us: 54, intl: 36, bonds: 9, cash: 1, updated: "2026-09-30" },
        { id: "bnd", name: "Bonds", ticker: "BND", us: 0, intl: 0, bonds: 100, cash: 0, updated: "2026-09-30" },
      ],
      accounts: {
        ira: {
          date: "2026-09-30",
          lines: [
            { fund: "td", cents: 40_000_00 },
            { fund: "bnd", cents: 10_000_00 },
          ],
        },
      },
      target: { stocks: 80, intl: 30 },
    },
  };
  const { accounts, total } = allocation(worth);
  assert.deepEqual(
    accounts.map((a) => a.account.id),
    ["ira", "brk"],
    "investment and retirement accounts, open ones",
  );
  const ira = accounts[0].mix;
  // 80% target-date and 20% bonds, of $100,000.
  assert.deepEqual(Object.fromEntries(Object.entries(ira).map(([k, v]) => [k, Math.round(v)])), {
    us: 43_200_00,
    intl: 28_800_00,
    bonds: 27_200_00,
    cash: 800_00,
    unknown: 0,
  });
  assert.equal(total.unknown, 20_000_00, "the brokerage has nothing entered");
  assert.equal(allocation(worth, "jordan").accounts.length, 1);

  // Known: $100,000 at 43.2 / 28.8 / 28 against 80% stocks, 30% of them international (56 / 24 / 20).
  const t = towardTarget(total, worth.holdings!.target!);
  assert.equal(t.known, 100_000_00);
  assert.equal(Math.round(t.share.safe * 1000), 280);
  assert.equal(Math.round(t.off.us), 12_800_00, "US stocks are short");
  assert.equal(Math.round(t.off.safe), -8_000_00, "bonds and cash are over");
  // Without selling: bonds and cash are 28% but should be 20%, so the total has to reach $140,000.
  assert.equal(Math.round(t.newMoney!.total), 40_000_00);
  assert.equal(Math.round(t.newMoney!.by.us), 35_200_00);
  assert.equal(Math.round(t.newMoney!.by.intl), 4_800_00);
  assert.equal(Math.round(t.newMoney!.by.safe), 0);
  assert.equal(towardTarget(total, { stocks: 100, intl: 30 }).newMoney, null, "0% bonds needs selling");

  assert.deepEqual(
    fundsFor(
      "safe",
      accounts.map((a) => a.held),
    ).map((f) => f.id),
    ["bnd"],
  );
  assert.deepEqual(
    fundsFor(
      "us",
      accounts.map((a) => a.held),
    ),
    [],
    "no fund is mostly US stocks",
  );
});

test("holdings: a newer download fills an account in, matching its funds by ticker or name", () => {
  const worth: Worth = {
    me: "me",
    people: ["me"],
    types: { investment: { group: "invested", debt: false } },
    accounts: [{ id: "brk", name: "Brokerage", owner: "me", type: "investment", match: "7788", closed: false }],
    problems: [],
    balances: [],
    found: [
      {
        ref: "7788",
        kind: "investment",
        date: "2026-11-08",
        cents: 10_000_00,
        person: "me",
        file: "balances/positions.csv",
        lines: [
          { symbol: "VTI", name: "Vanguard Total Stock Market ETF", cents: 6_000_00 },
          { symbol: null, name: "Total bond", cents: 3_000_00 },
          { symbol: "SPAXX", name: "Money Market", cents: 1_000_00 },
        ],
      },
      { ref: "7788", kind: "investment", date: "2026-11-08", cents: 5, person: "jordan", file: "x.csv", lines: [] },
    ],
    holdings: {
      funds: [
        { id: "vti", name: "US stocks", ticker: "VTI", us: 100, intl: 0, bonds: 0, cash: 0, updated: "2026-01-01" },
        { id: "bnd", name: "Total Bond", ticker: "BND", us: 0, intl: 0, bonds: 100, cash: 0, updated: "2026-01-01" },
      ],
      accounts: { brk: { date: "2026-10-01", lines: [{ fund: "vti", cents: 1 }] } },
      target: null,
    },
  };
  const [a] = allocation(worth).accounts;
  assert.equal(a.held?.source, "download", "newer than what's typed");
  assert.deepEqual(
    a.held!.lines.map((l) => l.fund?.id ?? null),
    ["vti", "bnd", null],
    "by ticker, by name, and one with no fund yet",
  );
  assert.deepEqual(Object.fromEntries(Object.entries(a.mix).map(([k, v]) => [k, Math.round(v)])), {
    us: 6_000_00,
    intl: 0,
    bonds: 3_000_00,
    cash: 0,
    unknown: 1_000_00,
  });
  // Typed on the same day or later wins.
  worth.holdings!.accounts.brk.date = "2026-11-08";
  assert.equal(allocation(worth).accounts[0].held?.source, "typed");
});

test("prices: the same places per visit, the latest three months against the same three a year before", () => {
  const rows: Txn[] = [];
  const visits = (merchant: string, category: string, month: string, amounts: number[]) =>
    amounts.forEach((c, i) => rows.push(txn(`${month}-${String(5 + i).padStart(2, "0")}`, c, merchant, category)));
  // A year before: Aug to Oct 2025. Now: Aug to Oct 2026.
  visits("Freshway", "groceries", "2025-08", [10000, 10000]);
  visits("Freshway", "groceries", "2025-09", [10000]);
  visits("Freshway", "groceries", "2026-09", [11000, 11000]);
  visits("Freshway", "groceries", "2026-10", [11000]);
  visits("Cafe", "dining", "2025-10", [500, 500, 500]);
  visits("Cafe", "dining", "2026-08", [600, 600, 600]);
  visits("Once", "dining", "2025-09", [900]); // one visit: doesn't count
  visits("Once", "dining", "2026-09", [900, 900]);
  visits("Furniture", "household", "2025-08", [5000, 5000]);
  visits("Furniture", "household", "2026-08", [50000, 50000]); // 10×: what was bought, not prices
  visits("Salary", "income", "2025-08", [500000, 500000]);
  visits("Salary", "income", "2026-08", [600000, 600000]);
  visits("Middle", "dining", "2026-03", [100000]); // between the stretches: ignored
  rows.sort((a, b) => b.date.localeCompare(a.date));

  const p = priceChanges(rows, "income")!;
  assert.deepEqual(
    [p.earlier, p.recent],
    [
      ["2025-08", "2025-10"],
      ["2026-08", "2026-10"],
    ],
  );
  assert.equal(p.gap, 12);
  assert.deepEqual(
    p.merchants.map((m) => [m.merchant, Math.round(m.change * 100), m.outlier]),
    [
      ["Furniture", 900, true],
      ["Cafe", 20, false],
      ["Freshway", 10, false],
    ],
  );
  // Weighted by what was spent before: $300 at Freshway (+10%), $15 at the cafe (+20%).
  assert.equal(Math.round(p.overall! * 10000), Math.round(((30000 * 0.1 + 1500 * 0.2) / 31500) * 10000));
  assert.deepEqual(
    p.categories.map((c) => c.category),
    ["groceries", "dining"],
  );
  assert.ok(p.covered > 0 && p.covered < 1);

  // Less than a year of files: the first three months, when they start far enough back.
  const year: Txn[] = [];
  for (const [date, cents] of [
    ["2026-01-05", 9000],
    ["2026-02-05", 9000],
    ["2026-09-05", 9900],
    ["2026-10-05", 9900],
  ] as const)
    year.push(txn(date, cents, "Freshway", "groceries"));
  year.reverse();
  const s = priceChanges(year, "income")!;
  assert.deepEqual([s.earlier, s.recent, s.gap], [["2026-01", "2026-03"], ["2026-08", "2026-10"], 7]);
  assert.equal(Math.round(s.overall! * 100), 10);
  assert.equal(priceChanges(year.slice(0, 2).concat(txn("2026-05-05", 1, "x", "dining")), "income"), null, "too close");
});

test("a month stands out only as far as it ran over usual", () => {
  // Utilities: $166, $167, $174 against a $170 month all stay quiet.
  assert.deepEqual(
    [16600, 16700, 17400].map((c) => emphasis(c, 17000)),
    [0, 0, 0],
  );
  // Dining at $2,061 against $645 a month is as strong as it gets; under usual is quiet.
  assert.equal(emphasis(206100, 64500), 5);
  assert.equal(emphasis(15500, 64500), 0);
  assert.deepEqual(
    [12000, 13000, 15000, 17000, 20000].map((c) => emphasis(c, 10000)),
    [1, 2, 3, 4, 5],
  );
  assert.equal(emphasis(5000, 0), 0, "nothing usual to compare with");
});
