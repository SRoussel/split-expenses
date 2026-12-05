// Every call the page makes to split-insights, its local server (src/split_expenses/insights.py,
// GET_ROUTES and POST_ROUTES), and the shapes of what comes back.

import type { Data, Holdings, HoldingsInput, Worth } from "./types";

/** A request split-insights turned down, with its reason when it gave one. */
export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * GET (no body) or POST JSON, and the JSON answer. On an error the message is the server's
 * reason; without one, "the server said 500", or "<failed> (the server said 500)." when given.
 */
async function call<T>(path: string, body?: unknown, failed?: string): Promise<T> {
  const r = await fetch(
    path,
    body === undefined
      ? undefined
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  const d = await r.json().catch(() => null);
  if (!r.ok) {
    const said = `the server said ${r.status}`;
    throw new ServerError(d?.error ?? (failed ? `${failed} (${said}).` : said), r.status);
  }
  return d as T;
}

// --- Transactions ---------------------------------------------------------------------

export const getData = () => call<Data>("/api/data");

/** Changes to transactions answer with everything, as getData does. */
const change = (path: string, body: unknown) => call<Data>(path, body, "Couldn't save");
export const renameMerchants = (names: string[], to: string | null) => change("/api/merchants", { names, to });
export const classify = (changes: unknown[]) => change("/api/classify", { changes });
export const remember = (rules: unknown[]) => change("/api/rules", { rules });
export const changeAdded = (body: unknown) => change("/api/added", body);
export const saveBudgets = (budgets: Record<string, number>) => change("/api/budgets", { budgets });

// --- Statements -----------------------------------------------------------------------

/** Each account's newest statement or download, oldest first. */
export interface Statement {
  person: string;
  ref: string;
  kind: string;
  date: string;
  file: string;
  name: string | null;
  /** The day every statement for the account runs to, oldest first. */
  dates: string[];
}
export const getStatements = () => call<Statement[]>("/api/statements");

// --- Going through statements (src/split_expenses/review.py) --------------------------

export type Choice = "exclude" | "income" | { self: string } | { split: string } | { return: string; shared: boolean };
export interface Item {
  id: string;
  date: string;
  amount: string;
  vendor: string;
  file: string;
  big: boolean;
}
export interface Group {
  key: string;
  direction: "out" | "in" | "unknown";
  vendor: string;
  hint: { choice: Choice; reason: string; remembered: boolean } | null;
  items: Item[];
  once?: boolean; // one line of a merchant answered on its own: never remembered
}
export interface Pending {
  person: string;
  people: string[];
  files: number;
  problems: { file: string; reason: string }[];
  groups: Group[];
  categories: string[];
  undo: boolean;
  skipped?: number;
  undone?: string;
  unfinished: number;
  finished?: string | null;
  added?: string;
  same?: string;
  accepted?: number;
}

export const getReviewCount = () => call<{ count: number }>("/api/review/count");
export const getReview = (person: string) => call<Pending>(`/api/review?person=${encodeURIComponent(person)}`);
/** Answer, undo, accept remembered answers, finish: each answers with what's left to go through. */
export const review = (
  path: "/api/review" | "/api/review/undo" | "/api/review/remembered" | "/api/review/finish",
  person: string,
  body: object = {},
) => call<Pending>(path, { person, ...body });
/** A statement file, base64-encoded, saved into the person's statements folder. */
export const uploadStatement = (person: string, name: string, data: string) =>
  call<Pending>("/api/review/upload", { person, name, data });

// --- Net worth ------------------------------------------------------------------------

export const getWorth = () => call<Worth>("/api/worth");
export const changeWorth = (body: Record<string, unknown>) => call<Worth>("/api/worth", body, "Couldn't save");
export const saveHoldings = (holdings: HoldingsInput) => call<Holdings>("/api/holdings", holdings, "Couldn't save");
export const saveProjection = (typed: object) => call<unknown>("/api/projection", typed);

// --- The phone app --------------------------------------------------------------------

/** An upload in the app, as split-insights reports it ("me" is the key's owner). */
export interface AppUpload {
  id: string;
  name: string;
  start: string;
  end: string;
  person: "me" | "partner";
  has_shared: boolean;
}
export type AppStatus =
  | { connected: false }
  | {
      connected: true;
      url: string;
      uploads?: AppUpload[];
      /** The day the app's starting balance starts: shared expenses before it are already in it. */
      balance_starts?: string | null;
      error?: string;
    };

/** A split_summary.json, as the phone app imports it. Only its name is read here. */
export type Summary = { name: string } & Record<string, unknown>;

export const getAppStatus = () => call<AppStatus>("/api/app");
export const sendBudgets = () => call<unknown>("/api/app/budgets", {}, "Couldn't send");
export const sendToApp = (body: Record<string, unknown>) =>
  call<{ summary: Summary; data: Data; app: AppStatus }>("/api/app/send", body);
export const exportSummary = (body: Record<string, unknown>) =>
  call<{ summary: Summary; filename: string; data: Data }>("/api/export", body);
