// What split-insights (src/split_expenses/insights.py) sends the desktop page: its transactions,
// and the accounts and holdings for Net worth.

export type Kind = "shared" | "personal";

export interface Txn {
  id: string;
  date: string; // YYYY-MM-DD
  cents: number; // positive = spent (or income received); negative = a return
  vendor: string; // as the bank wrote it
  auto: string; // the cleaned-up name, before any rename
  merchant: string; // what to call it: your rename, or the cleaned-up name
  original?: { category: string; kind: Kind }; // how the statement had it, when you've refiled it here
  category: string;
  kind: Kind;
  person: string;
  source: string;
  added?: boolean; // typed in on this page, not from a statement
  share?: number; // a shared one at its own split: the share of whoever paid (whoever's statement it is), in percent
  series?: string; // typed in with "Repeat every month": the others added with it share this
}

export interface Data {
  transactions: Txn[];
  sources: { dir: string; person: string; rows: number; kept: number; skipped: number; updated: string }[];
  /** Summaries already made for the phone app: archived by `finish`, or exported from this page. Newest first. */
  sent: { person: string; name: string; start: string; end: string; from: string }[];
  categories: string[];
  income: string;
  me: string;
  /** Monthly budgets for the household, in cents, by category. */
  budgets?: Record<string, number>;
}

export type Group = "cash" | "invested" | "retirement" | "property" | "debt";

export interface Account {
  id: string;
  name: string;
  owner: string; // a person, or "joint"
  type: string;
  match: string | null; // last four digits, to pick up statement balances
  closed: boolean;
}
export interface Balance {
  account: string;
  date: string;
  cents: number;
}
export type FoundKind = "bank" | "card" | "investment";
export interface FoundBalance {
  ref: string;
  kind: FoundKind;
  date: string;
  cents: number;
  person: string;
  file: string;
  /** A holdings download's funds, when it names them (they add up to `cents`). */
  lines?: { symbol: string | null; name: string; cents: number }[];
}
export interface Worth {
  accounts: Account[];
  balances: Balance[]; // typed in
  found: FoundBalance[]; // read from statements and downloads
  problems: { file: string; person: string; reason: string }[]; // downloads that couldn't be matched to an account
  types: Record<string, { group: Group; debt: boolean }>;
  people: string[];
  me: string;
  /** The numbers typed into the projection, as typed. */
  projection?: Record<string, string>;
  /** What the investment and retirement accounts hold, typed in. */
  holdings?: Holdings;
}

/** What a fund is made of, in percent: US stocks, international stocks, bonds, cash. */
export const ASSET_CLASSES = ["us", "intl", "bonds", "cash"] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];
export interface Fund extends Record<AssetClass, number> {
  id: string;
  name: string;
  /** Matches it to the lines of a holdings download. */
  ticker: string | null;
  /** When its mix last changed. */
  updated: string;
}
export interface Holdings {
  funds: Fund[];
  /** Dollars per fund in an account, as of a day. */
  accounts: Record<string, { date: string; lines: { fund: string; cents: number }[] }>;
  /** Percent in stocks, and percent of the stocks that's international. */
  target: { stocks: number; intl: number } | null;
}
/** What the page sends to save: a fund's `updated` is the server's to set. */
export type HoldingsInput = Omit<Holdings, "funds"> & { funds: Omit<Fund, "updated">[] };
