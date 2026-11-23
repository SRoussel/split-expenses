// The ledger's list and menus, rendered to HTML with made-up entries: they draw without
// throwing and show what they should. Effects (key handlers, scroll locking) don't run here.

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToString } from "react-dom/server";
import { NO_FILTER } from "./ledger.ts";
import { LedgerList } from "./LedgerEntries.tsx";
import { MoreMenu, RecurringList } from "./LedgerMenus.tsx";
import type { Entry, Member, Recurring } from "./types.ts";

const ME: Member = { user_id: "u1", display_name: "Alex", share_pct: 50 };
const PARTNER: Member = { user_id: "u2", display_name: "Robin", share_pct: 50 };

function entry(id: string, date: string, name: string, cents: number, payer = ME.user_id): Entry {
  return {
    id,
    household_id: "h1",
    kind: "expense",
    entry_date: date,
    name,
    amount_cents: cents,
    payer_id: payer,
    payer_share_pct: 50,
    owed_cents: cents / 2,
    created_by: payer,
    created_at: `${date}T12:00:00Z`,
    voided_at: null,
    voided_by: null,
    replaced_by: null,
    recurring_id: null,
    occurrence_date: null,
    category: "groceries",
  };
}

const ENTRIES = [
  entry("e3", "2026-02-04", "Corner Grocer", 4_200),
  entry("e2", "2026-01-20", "Power bill", 9_000, PARTNER.user_id),
  entry("e1", "2026-01-05", "Bistro Uno", 6_000),
];
const MONTHS = [
  { key: "2026-02", label: "February 2026", items: [ENTRIES[0]] },
  { key: "2026-01", label: "January 2026", items: ENTRIES.slice(1) },
];
const noop = () => {};
// Text as it reads: React's <!-- --> markers between pieces of text add nothing.
const text = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
const nameOf = (id: string | null) => (id === ME.user_id ? "You" : "Robin");

function list(over: Partial<Parameters<typeof LedgerList>[0]> = {}) {
  return text(
    renderToString(
      <LedgerList
        top={<p>balance here</p>}
        entries={ENTRIES}
        months={MONTHS}
        matching={ENTRIES}
        filter={NO_FILTER}
        onFilter={noop}
        userId={ME.user_id}
        me={ME}
        partner={PARTNER}
        partnerName="Robin"
        ready
        freshIds={new Set()}
        nameOf={nameOf}
        onOpen={noop}
        {...over}
      />,
    ),
  );
}

test("the ledger lists entries under their months, with the split", () => {
  const html = list();
  assert.match(html, /balance here/);
  assert.match(html, /February 2026.*Corner Grocer.*January 2026.*Power bill.*Bistro Uno/);
  assert.match(html, /Split 50\/50/);
});

test("an empty ledger says so, and a filter with no matches offers to clear it", () => {
  assert.match(list({ entries: [], months: [], matching: [] }), /No entries yet/);
  const filtered = list({ months: [], matching: [], filter: { ...NO_FILTER, text: "nothing" } });
  assert.match(filtered, /No entries match/);
  assert.match(filtered, /Clear search and filters/);
});

test("More shows the split, the rule count and the account", () => {
  const html = text(
    renderToString(
      <MoreMenu
        me={ME}
        partner={PARTNER}
        ready
        hasOpening={false}
        entryCount={3}
        ruleCount={2}
        voidedCount={0}
        showVoided={false}
        onShowVoided={noop}
        redacted={false}
        onRedact={noop}
        email="someone@example.com"
        inviteCode="ABCD-1234"
        onOpen={noop}
        onExport={noop}
        onSignedOut={noop}
        onClose={noop}
      />,
    ),
  );
  assert.match(html, /Default split 50\/50/);
  assert.match(html, /Recurring expenses 2/);
  assert.match(html, /Set starting balance/);
  assert.match(html, /someone@example\.com/);
  assert.doesNotMatch(html, /Delete voided/, "nothing voided to delete");
});

test("the recurring list shows each rule and who pays", () => {
  const rule: Recurring = {
    id: "r1",
    name: "Streaming",
    amount_cents: 1_599,
    payer_id: PARTNER.user_id,
    payer_share_pct: 50,
    frequency: "monthly",
    start_date: "2026-01-10",
    next_date: "2026-03-10",
    paused: false,
    created_by: PARTNER.user_id,
    category: "other",
  } as Recurring;
  const html = text(
    renderToString(<RecurringList recurring={[rule]} ready nameOf={nameOf} onEdit={noop} onClose={noop} />),
  );
  assert.match(html, /Streaming/);
  assert.match(html, /Robin pays/);
  assert.match(html, /Add recurring expense/);
});
