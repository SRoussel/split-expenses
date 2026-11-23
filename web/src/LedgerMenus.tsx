// The ledger's menus: More (settings, export, reset, the account) and the recurring expenses.

import { describeSchedule } from "../shared/recurring";
import { signOut } from "./api";
import { pctText } from "./forms";
import { fmt } from "./ledger";
import { asDate, dayFmt } from "./LedgerEntries";
import { type Member, type Recurring } from "./types";
import { Modal } from "./ui";

/** Which sheet is open over the ledger, if any. */
export type Panel =
  | null
  | "add"
  | "settle"
  | "opening"
  | "import"
  | "more"
  | "password"
  | "signin"
  | "passkey-offer"
  | "split"
  | "recurring"
  | "purge"
  | "reset";

export function MoreMenu({
  me,
  partner,
  ready,
  hasOpening,
  entryCount,
  ruleCount,
  voidedCount,
  showVoided,
  onShowVoided,
  redacted,
  onRedact,
  email,
  inviteCode,
  onOpen,
  onExport,
  onSignedOut,
  onClose,
}: {
  me: Member | undefined;
  partner: Member | undefined;
  /** Both of you have joined, so entries can be added. */
  ready: boolean;
  hasOpening: boolean;
  entryCount: number;
  ruleCount: number;
  voidedCount: number;
  showVoided: boolean;
  onShowVoided: (show: boolean) => void;
  redacted: boolean;
  onRedact: (redact: boolean) => void;
  email: string;
  inviteCode: string;
  onOpen: (panel: Panel) => void;
  onExport: () => void;
  onSignedOut: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title="More" onClose={onClose}>
      <div className="stack">
        <div className="menu">
          <button disabled={!ready} onClick={() => onOpen("split")}>
            Default split
            {me && partner && (
              <span className="menu-value">
                {pctText(me.share_pct)}/{pctText(partner.share_pct)}
              </span>
            )}
          </button>
          <button onClick={() => onOpen("recurring")}>
            Recurring expenses
            {ruleCount > 0 && <span className="menu-value">{ruleCount}</span>}
          </button>
          <button disabled={!ready} onClick={() => onOpen("import")}>
            Import statement summary
          </button>
          <button disabled={!ready || hasOpening} onClick={() => onOpen("opening")}>
            {hasOpening ? "Starting balance already set" : "Set starting balance"}
          </button>
          <button onClick={onExport} disabled={entryCount === 0}>
            Export ledger as CSV
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={showVoided} onChange={(e) => onShowVoided(e.target.checked)} />
          Show voided and edited entries
        </label>
        <label className="check">
          <input type="checkbox" checked={redacted} onChange={(e) => onRedact(e.target.checked)} />
          <span>
            Redact amounts
            <span className="hint">Every amount shows as dots, for showing the app to someone.</span>
          </span>
        </label>

        <h2 className="section-label">Reset</h2>
        <div className="menu">
          {voidedCount > 0 && (
            <button className="danger-item" onClick={() => onOpen("purge")}>
              Delete voided and edited history
              <span className="menu-value">{voidedCount}</span>
            </button>
          )}
          <button
            className="danger-item"
            disabled={entryCount === 0 && ruleCount === 0}
            onClick={() => onOpen("reset")}
          >
            Delete everything…
          </button>
        </div>

        <h2 className="section-label">Account</h2>
        <p className="muted small">
          Signed in as {email}
          {partner && (
            <>
              <br />
              Invite code: <code>{inviteCode}</code>
            </>
          )}
        </p>
        <div className="menu">
          <button onClick={() => onOpen("signin")}>Passkeys and sign-in</button>
          <button onClick={() => onOpen("password")}>Change password</button>
          <button
            onClick={() =>
              void signOut()
                .catch(() => undefined)
                .then(onSignedOut)
            }
          >
            Sign out
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** The recurring expenses, each opening its own sheet, and adding a new one. */
export function RecurringList({
  recurring,
  ready,
  nameOf,
  onEdit,
  onClose,
}: {
  recurring: Recurring[];
  ready: boolean;
  nameOf: (id: string | null) => string;
  onEdit: (rule: Recurring | "new") => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Recurring expenses" onClose={onClose}>
      <div className="stack">
        <p className="muted small">
          Added to the ledger automatically when either of you opens the app on or after each date.
        </p>
        {recurring.length > 0 && (
          <div className="menu">
            {recurring.map((r) => (
              <button key={r.id} className="rule-row" onClick={() => onEdit(r)}>
                <span className="grow">
                  <strong>{r.name}</strong>
                  <span className="muted small">
                    {describeSchedule(r.start_date, r.frequency)} · {nameOf(r.payer_id)} pays
                  </span>
                </span>
                <span className="rule-side">
                  <span className="amount">{fmt(r.amount_cents)}</span>
                  <span className="muted small">
                    {r.paused ? "Paused" : `next ${dayFmt.format(asDate(r.next_date))}`}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
        <button className="primary" disabled={!ready} onClick={() => onEdit("new")}>
          Add recurring expense
        </button>
      </div>
    </Modal>
  );
}
