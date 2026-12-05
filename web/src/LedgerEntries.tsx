// The ledger's rows: one entry each, the month subtotals, an entry's details, and the Ledger tab's list.

import { type ReactNode } from "react";
import { categoryLabel } from "../shared/categories";
import { describeSchedule } from "../shared/recurring";
import { pctText } from "./forms";
import { effectFor, filterTotals, fmt, isFiltering, NO_FILTER, type EntryFilter } from "./ledger";
import LedgerFilters from "./LedgerFilters";
import { type Entry, type Member, type Recurring } from "./types";

// Entry dates are plain calendar days, so format them in UTC to avoid shifting a day.
export const dayFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
const longDayFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
// created_at / voided_at are real moments, so show them in local time.
const momentFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
export const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** What this entry means for `userId`: "+$42.10" (owed to you) or "−$42.10" (you owe). */
function EffectAmount({ entry, userId }: { entry: Entry; userId: string }) {
  const effect = effectFor(entry, userId);
  return (
    <span className={`amount ${effect > 0 ? "pos" : effect < 0 ? "neg" : "muted"}`}>
      {effect > 0 ? "+" : effect < 0 ? "−" : ""}
      {fmt(effect)}
    </span>
  );
}

/** Your share of an expense, in percent. */
const myPctOf = (e: Entry, userId: string) => {
  const payerPct = e.payer_share_pct ?? 50;
  return e.payer_id === userId ? payerPct : 100 - payerPct;
};

/** The second line of a row, in words: who paid, and who owes whom because of it. */
function rowDetail(e: Entry, userId: string, partnerName: string): string {
  const day = dayFmt.format(asDate(e.entry_date));
  if (e.kind === "opening") return `${day} · Starting balance`;
  const iPaid = e.payer_id === userId;
  if (e.kind === "settlement") return `${day} · ${iPaid ? `You paid ${partnerName}` : `${partnerName} paid you`}`;
  const paid = `${iPaid ? "You" : partnerName} paid ${fmt(e.amount_cents)}`;
  if (e.owed_cents === 0) return `${day} · ${paid} · all ${iPaid ? "yours" : "theirs"}`;
  // The amount owed is the number on the right; this line just says which way it goes.
  return `${day} · ${paid} · ${iPaid ? `${partnerName} owes you` : `you owe ${partnerName}`}`;
}

export function EntryRow({
  entry: e,
  userId,
  partnerName,
  fresh,
  addedBy,
  onOpen,
}: {
  entry: Entry;
  userId: string;
  partnerName: string;
  fresh: boolean;
  addedBy: string | null;
  onOpen: () => void;
}) {
  let detail = rowDetail(e, userId, partnerName);
  if (addedBy) detail += ` · added by ${addedBy}`;
  if (e.voided_at) detail += e.replaced_by ? " · edited" : " · voided";
  const payment = e.kind === "settlement";

  return (
    <li
      className={
        [e.voided_at && "voided", payment && "payment", fresh && "printed"].filter(Boolean).join(" ") || undefined
      }
    >
      <button className="entry-btn" onClick={onOpen} aria-label={`${e.name}, ${detail}. Details`}>
        <span className="entry-name">
          {payment && (
            <span className="paid-stamp" aria-hidden="true">
              Paid
            </span>
          )}
          {e.recurring_id && (
            <span className="repeat" aria-label="Recurring: ">
              ↻{" "}
            </span>
          )}
          {e.name}
        </span>
        <span className="lead" aria-hidden="true" />
        <EffectAmount entry={e} userId={userId} />
        <span className="entry-detail">{detail}</span>
      </button>
    </li>
  );
}

/** The month's net change to the balance, printed like a receipt subtotal. Voided entries don't count. */
export function MonthSubtotal({ entries, userId, month }: { entries: Entry[]; userId: string; month: string }) {
  const active = entries.filter((e) => !e.voided_at);
  if (active.length < 2) return null;
  const net = active.reduce((n, e) => n + effectFor(e, userId), 0);
  return (
    <li className="subtotal" aria-label={`${month}: the balance changed by ${net < 0 ? "minus " : ""}${fmt(net)}`}>
      <span>Subtotal</span>
      <span className="lead" aria-hidden="true" />
      <span className={`amount ${net > 0 ? "pos" : net < 0 ? "neg" : "muted"}`}>
        {net > 0 ? "+" : net < 0 ? "−" : ""}
        {fmt(net)}
      </span>
    </li>
  );
}

export function EntryDetails({
  entry: e,
  rule,
  userId,
  nameOf,
  partnerName,
  canEdit,
  onEdit,
  onVoid,
  onRestore,
}: {
  entry: Entry;
  rule: Recurring | undefined;
  userId: string;
  nameOf: (id: string | null) => string;
  partnerName: string;
  canEdit: boolean;
  onEdit: () => void;
  onVoid: () => void;
  onRestore: () => void;
}) {
  const facts: [string, string][] = [["Date", longDayFmt.format(asDate(e.entry_date))]];
  if (e.kind === "opening") {
    facts.push(["Owed to", nameOf(e.payer_id)], ["Amount", fmt(e.amount_cents)]);
  } else {
    facts.push(["Paid by", nameOf(e.payer_id)], ["Total", fmt(e.amount_cents)]);
  }
  if (e.kind === "expense") {
    const mine = myPctOf(e, userId);
    facts.push(["Split", `You ${pctText(mine)}% · ${partnerName} ${pctText(100 - mine)}%`]);
  }
  if (e.category) facts.push(["Category", categoryLabel(e.category)]);
  if (e.recurring_id) {
    facts.push(["Repeats", rule ? describeSchedule(rule.start_date, rule.frequency) : "No longer (stopped)"]);
  }
  facts.push([
    e.recurring_id ? "Added automatically" : "Added",
    `${e.recurring_id ? "" : `${nameOf(e.created_by)}, `}${momentFmt.format(new Date(e.created_at))}`,
  ]);
  if (e.voided_at) {
    facts.push([
      e.replaced_by ? "Edited" : "Voided",
      `${nameOf(e.voided_by)}, ${momentFmt.format(new Date(e.voided_at))}`,
    ]);
  }

  return (
    <div className="stack">
      <div className="detail-head">
        <strong className={e.voided_at ? "struck" : ""}>{e.name}</strong>
        <EffectAmount entry={e} userId={userId} />
      </div>
      {e.voided_at && (
        <p className="notice">
          {e.replaced_by
            ? "This is the old version of an edited entry. It no longer counts."
            : "This entry is voided and doesn't count toward the balance."}
        </p>
      )}
      <dl className="facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {!e.voided_at && (
        <div className="actions-row">
          <button onClick={onVoid}>Void</button>
          <button className="primary" onClick={onEdit} disabled={!canEdit}>
            Edit
          </button>
        </div>
      )}
      {e.voided_at && !e.replaced_by && (
        <button className="primary" onClick={onRestore}>
          Restore entry
        </button>
      )}
    </div>
  );
}

/** The Ledger tab: the balance, filters, and every entry under its month. */
export function LedgerList({
  top,
  entries,
  months,
  matching,
  filter,
  onFilter,
  userId,
  me,
  partner,
  partnerName,
  ready,
  freshIds,
  nameOf,
  onOpen,
}: {
  /** Shown above the list: the balance, and the invite code while waiting for the partner. */
  top: ReactNode;
  entries: Entry[];
  months: { key: string; label: string; items: Entry[] }[];
  /** The entries the filter and "show voided" let through. */
  matching: Entry[];
  filter: EntryFilter;
  onFilter: (f: EntryFilter) => void;
  userId: string;
  me: Member | undefined;
  partner: Member | undefined;
  partnerName: string;
  ready: boolean;
  freshIds: Set<string>;
  nameOf: (id: string | null) => string;
  onOpen: (id: string) => void;
}) {
  return (
    <>
      {top}

      {entries.length > 0 && (
        <LedgerFilters
          filter={filter}
          onChange={onFilter}
          partnerName={partnerName}
          totals={filterTotals(matching, userId)}
        />
      )}

      {months.length === 0 && isFiltering(filter) ? (
        <div className="empty">
          <p>No entries match.</p>
          <button className="link" onClick={() => onFilter(NO_FILTER)}>
            Clear search and filters
          </button>
        </div>
      ) : months.length === 0 ? (
        <div className="empty">
          <p>No entries yet.</p>
          <p className="muted small">
            {ready ? "Add your first expense with the button below." : "Once your partner joins, you can add expenses."}
          </p>
        </div>
      ) : (
        months.map((m) => (
          <section key={m.key} className="month">
            <h2 className="month-label">{m.label}</h2>
            <ul className="entries">
              {m.items.map((e) => (
                <EntryRow
                  key={e.id}
                  entry={e}
                  userId={userId}
                  partnerName={partnerName}
                  fresh={freshIds.has(e.id)}
                  addedBy={e.created_by !== userId ? nameOf(e.created_by) : null}
                  onOpen={() => onOpen(e.id)}
                />
              ))}
              <MonthSubtotal entries={m.items} userId={userId} month={m.label} />
            </ul>
          </section>
        ))
      )}

      {me && partner && (
        <span className="stamp">
          Split {pctText(me.share_pct)}/{pctText(partner.share_pct)}
        </span>
      )}
    </>
  );
}
