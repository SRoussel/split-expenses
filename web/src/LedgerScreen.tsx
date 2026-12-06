import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addEntry,
  getAccount,
  takePasskeyOffer,
  editEntry,
  loadHousehold,
  purgeVoided,
  resetHousehold,
  stopRecurring,
  unvoidEntry,
  voidEntry,
} from "./api";
import { AddExpenseForm, ChangePasswordForm, DefaultSplitForm, OpeningForm, RecurringForm, SettleForm } from "./forms";
import ImportSummary from "./ImportSummary";
import { saveTextFile } from "./files";
import SignInSettings from "./SignInSettings";
import HomeScreen from "./HomeScreen";
import SpendingScreen from "./SpendingScreen";
import { balanceFor, exportLedgerCsv, fmt, matchesFilter, NO_FILTER } from "./ledger";
import { MoreMenu, RecurringList, type Panel } from "./LedgerMenus";
import { isRedacted, setRedacted } from "./redact";
import { type Entry, type Member, type NewEntry, type Recurring } from "./types";
import { ConfirmDialog, ErrorText, Modal, Toast, type ToastState } from "./ui";
import { PasskeyOffer, ResetDialog } from "./LedgerDialogs";
import { asDate, EntryDetails, EntryRow, LedgerList } from "./LedgerEntries";

// Entry dates are plain calendar days, so format them in UTC to avoid shifting a day.
const monthFmt = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
const headerDateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "2-digit", year: "numeric" });

const KIND_LABEL = { expense: "Expense", settlement: "Payment", opening: "Starting balance" } as const;

export default function LedgerScreen({
  userId,
  email,
  onSignedOut,
}: {
  userId: string;
  email: string;
  onSignedOut: () => void;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [recurring, setRecurring] = useState<Recurring[]>([]);
  const [ruleEditing, setRuleEditing] = useState<Recurring | "new" | null>(null);
  const [stopping, setStopping] = useState<Recurring | null>(null);
  const [inviteCode, setInviteCode] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [tab, setTab] = useState<"home" | "ledger" | "spending" | "trends">("home");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [voiding, setVoiding] = useState<Entry | null>(null);
  const [showVoided, setShowVoided] = useState(false);
  const [redacted, setRedactedState] = useState(isRedacted);
  function redact(value: boolean) {
    setRedacted(value); // amounts read this while rendering, so it's set before the re-render
    setRedactedState(value);
  }
  const [filter, setFilter] = useState(NO_FILTER);

  // Right after a password sign-in, offer once to add a passkey (if there isn't one yet).
  useEffect(() => {
    if (!takePasskeyOffer()) return;
    getAccount()
      .then((a) => a.passkeys.length === 0 && setPanel((p) => p ?? "passkey-offer"))
      .catch(() => undefined);
  }, []);
  // Entries that weren't there on the previous load "print" in (see .printed in styles.css).
  const knownIds = useRef<Set<string> | null>(null);
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!loaded) return;
    const prev = knownIds.current;
    knownIds.current = new Set(entries.map((e) => e.id));
    if (!prev) return; // first load: nothing is new
    const fresh = entries.filter((e) => !prev.has(e.id)).map((e) => e.id);
    if (fresh.length) setFreshIds(new Set(fresh));
  }, [entries, loaded]);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const closePanel = useCallback(() => setPanel(null), []);
  const closeDetails = useCallback(() => setSelectedId(null), []);
  const closeEdit = useCallback(() => setEditing(null), []);
  // The rule sheet replaces the list (sheets never stack); closing it goes back to the list.
  const backToRules = useCallback(() => {
    setRuleEditing(null);
    setPanel("recurring");
  }, []);

  // Each refresh gets a number; only the newest one is allowed to update the screen,
  // so a slow older response can't overwrite a newer one.
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latestLoad.current;
    try {
      const data = await loadHousehold();
      if (mine !== latestLoad.current) return;
      setMembers(data.members);
      setEntries(data.entries);
      setRecurring(data.recurring ?? []);
      setInviteCode(data.inviteCode);
      setError(null);
    } catch (err) {
      if (mine !== latestLoad.current) return;
      setError(err instanceof Error ? err.message : "Couldn't load the ledger.");
    } finally {
      if (mine === latestLoad.current) setLoaded(true);
    }
  }, []);

  // Initial load, then keep fresh: refetch every 15 seconds while the app is open
  // and whenever it comes back to the foreground (iOS freezes background apps).
  useEffect(() => {
    void load();

    const refreshIfVisible = () => document.visibilityState === "visible" && void load();
    const timer = setInterval(refreshIfVisible, 15_000);
    document.addEventListener("visibilitychange", refreshIfVisible);
    window.addEventListener("online", refreshIfVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.removeEventListener("online", refreshIfVisible);
    };
  }, [load]);

  const me = members.find((m) => m.user_id === userId);
  const partner = members.find((m) => m.user_id !== userId);
  const partnerName = partner?.display_name ?? "Your partner";
  const names = useMemo(() => {
    const map = new Map<string, string>();
    members.forEach((m) => map.set(m.user_id, m.user_id === userId ? "You" : m.display_name));
    return map;
  }, [members, userId]);
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? "Someone") : "Someone");

  const balance = balanceFor(entries, userId);
  const hasOpening = entries.some((e) => e.kind === "opening" && !e.voided_at);
  const voidedCount = entries.filter((e) => e.voided_at).length;
  const ready = Boolean(me && partner);
  // Look the selected entry up fresh, so the sheet reflects the latest refresh.
  const selected = entries.find((e) => e.id === selectedId) ?? null;

  // Entries arrive newest first; group them under month headings.
  const matching = useMemo(
    () => entries.filter((e) => (showVoided || !e.voided_at) && matchesFilter(e, filter, userId)),
    [entries, showVoided, filter, userId],
  );
  const months = useMemo(() => {
    const visible = matching;
    const groups: { key: string; label: string; items: Entry[] }[] = [];
    for (const e of visible) {
      const key = e.entry_date.slice(0, 7);
      if (groups.at(-1)?.key !== key) groups.push({ key, label: monthFmt.format(asDate(e.entry_date)), items: [] });
      groups.at(-1)!.items.push(e);
    }
    return groups;
  }, [matching]);

  function saved(message: string) {
    setPanel(null);
    setEditing(null);
    setRuleEditing(null);
    setToast({ message });
    void load();
  }

  async function restore(entry: Entry, message: string) {
    try {
      await unvoidEntry(entry.id);
      setToast({ message });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't restore that entry.");
    }
    void load();
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(inviteCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard can be blocked; the code is on screen anyway */
    }
  }

  async function exportCsv() {
    await saveTextFile("ledger.csv", exportLedgerCsv(entries, userId));
  }

  if (!loaded) {
    return (
      <main className="narrow">
        <p className="muted center">Loading…</p>
      </main>
    );
  }

  const tone = balance > 0 ? "pos" : balance < 0 ? "neg" : "even";
  const waiting = !partner && (
    <section className="card stack">
      <strong>Waiting for your partner</strong>
      <p className="muted">Have them create an account, choose "Join partner's", and enter this code:</p>
      <div className="row">
        <code className="code">{inviteCode}</code>
        <button className="link" onClick={() => void copyCode()}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </section>
  );
  const balanceCard = (
    <section className={`balance ${tone}`} aria-live="polite">
      <span className="balance-label">
        {balance > 0 ? `${partnerName} owes you` : balance < 0 ? `You owe ${partnerName}` : "All settled up"}
      </span>
      <strong className="balance-amount">{fmt(balance)}</strong>
    </section>
  );
  const saveEdit = (entry: NewEntry) => editEntry(editing!.id, entry);

  return (
    <main className={tab === "ledger" || tab === "home" ? "with-bar" : ""}>
      <header className="masthead">
        <h1>Split</h1>
        <p>
          {me && partner ? `${me.display_name} & ${partner.display_name}` : (me?.display_name ?? "")} ·{" "}
          {headerDateFmt.format(new Date())}
        </p>
      </header>
      <nav className="nav" role="tablist" aria-label="Section">
        {(
          [
            ["home", "Home"],
            ["ledger", "Ledger"],
            ["spending", "Spending"],
            ["trends", "Trends"],
          ] as const
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
        <button className="more" onClick={() => setPanel("more")}>
          More
        </button>
      </nav>

      <ErrorText message={error} />

      {tab === "home" ? (
        <HomeScreen
          userId={userId}
          members={members}
          entries={entries}
          balance={
            <>
              {waiting}
              {balanceCard}
            </>
          }
          renderEntry={(e) => (
            <EntryRow
              key={e.id}
              entry={e}
              userId={userId}
              partnerName={partnerName}
              fresh={freshIds.has(e.id)}
              addedBy={e.created_by !== userId ? nameOf(e.created_by) : null}
              onOpen={() => setSelectedId(e.id)}
            />
          )}
          onSeeAll={() => {
            setTab("ledger");
            window.scrollTo(0, 0);
          }}
        />
      ) : tab !== "ledger" ? (
        <SpendingScreen
          userId={userId}
          members={members}
          entries={entries}
          mode={tab === "trends" ? "trends" : "month"}
          onShowEntries={(only) => {
            setFilter({ ...NO_FILTER, only });
            setTab("ledger");
            window.scrollTo(0, 0);
          }}
        />
      ) : (
        <LedgerList
          top={
            <>
              {waiting}
              {balanceCard}
            </>
          }
          entries={entries}
          months={months}
          matching={matching}
          filter={filter}
          onFilter={setFilter}
          userId={userId}
          me={me}
          partner={partner}
          partnerName={partnerName}
          ready={ready}
          freshIds={freshIds}
          nameOf={nameOf}
          onOpen={setSelectedId}
        />
      )}

      {(tab === "ledger" || tab === "home") && (
        <div className="bar">
          <div className="bar-inner">
            <button disabled={!ready || balance === 0} onClick={() => setPanel("settle")}>
              Settle up
            </button>
            <button className="primary" disabled={!ready} onClick={() => setPanel("add")}>
              Add expense
            </button>
          </div>
        </div>
      )}

      <Toast toast={toast} onDone={clearToast} />

      {selected && (
        <Modal title={KIND_LABEL[selected.kind]} onClose={closeDetails}>
          <EntryDetails
            entry={selected}
            rule={recurring.find((r) => r.id === selected.recurring_id)}
            userId={userId}
            nameOf={nameOf}
            partnerName={partnerName}
            canEdit={ready}
            onEdit={() => {
              setSelectedId(null);
              setEditing(selected);
            }}
            onVoid={() => {
              setSelectedId(null);
              setVoiding(selected);
            }}
            onRestore={() => {
              setSelectedId(null);
              void restore(selected, "Entry restored");
            }}
          />
        </Modal>
      )}

      {voiding && (
        <ConfirmDialog
          title="Void this entry?"
          message={
            <>
              <strong>{voiding.name}</strong> ({fmt(voiding.amount_cents)}) stays in the history but stops counting
              toward the balance. You can undo this right away, or restore it later from the voided entries.
            </>
          }
          confirmLabel="Void entry"
          danger
          onConfirm={async () => {
            const entry = voiding;
            await voidEntry(entry.id);
            setToast({
              message: "Entry voided",
              action: { label: "Undo", onClick: () => void restore(entry, "Entry restored") },
            });
            void load();
          }}
          onClose={() => setVoiding(null)}
        />
      )}

      {editing && me && partner && (
        <Modal title={`Edit ${KIND_LABEL[editing.kind].toLowerCase()}`} onClose={closeEdit}>
          <p className="muted small edit-note">
            The original stays in the history (under voided entries) marked as edited.
          </p>
          {editing.kind === "expense" && (
            <AddExpenseForm
              me={me}
              partner={partner}
              initial={editing}
              save={saveEdit}
              onSaved={() => saved("Changes saved")}
            />
          )}
          {editing.kind === "settlement" && (
            <SettleForm
              me={me}
              partner={partner}
              balance={balance}
              initial={editing}
              save={saveEdit}
              onSaved={() => saved("Changes saved")}
            />
          )}
          {editing.kind === "opening" && (
            <OpeningForm
              me={me}
              partner={partner}
              initial={editing}
              save={saveEdit}
              onSaved={() => saved("Changes saved")}
            />
          )}
        </Modal>
      )}

      {panel === "add" && me && partner && (
        <Modal title="Add expense" onClose={closePanel}>
          <AddExpenseForm
            me={me}
            partner={partner}
            history={entries}
            save={addEntry}
            onSaved={() => saved("Expense added")}
          />
        </Modal>
      )}

      {panel === "settle" && me && partner && (
        <Modal title="Settle up" onClose={closePanel}>
          <SettleForm
            me={me}
            partner={partner}
            balance={balance}
            save={addEntry}
            onSaved={() => saved("Payment recorded")}
          />
        </Modal>
      )}

      {panel === "opening" && me && partner && (
        <Modal title="Starting balance" onClose={closePanel}>
          <OpeningForm me={me} partner={partner} save={addEntry} onSaved={() => saved("Starting balance saved")} />
        </Modal>
      )}

      {panel === "import" && me && partner && (
        <Modal title="Import statement" onClose={closePanel}>
          <ImportSummary me={me} partner={partner} entries={entries} onSaved={() => saved("Statement imported")} />
        </Modal>
      )}

      {panel === "recurring" && (
        <RecurringList
          recurring={recurring}
          ready={ready}
          nameOf={nameOf}
          onEdit={(rule) => {
            setPanel(null);
            setRuleEditing(rule);
          }}
          onClose={closePanel}
        />
      )}

      {ruleEditing && me && partner && (
        <Modal title={ruleEditing === "new" ? "New recurring expense" : "Recurring expense"} onClose={backToRules}>
          <RecurringForm
            me={me}
            partner={partner}
            initial={ruleEditing === "new" ? undefined : ruleEditing}
            onSaved={() => {
              const isNew = ruleEditing === "new";
              backToRules();
              setToast({ message: isNew ? "Recurring expense added" : "Changes saved" });
              void load();
            }}
            onStop={
              ruleEditing === "new"
                ? undefined
                : () => {
                    setStopping(ruleEditing);
                    setRuleEditing(null);
                  }
            }
          />
        </Modal>
      )}

      {stopping && (
        <ConfirmDialog
          title="Stop this recurring expense?"
          message={
            <>
              <strong>{stopping.name}</strong> won't be added again. The ones already in the ledger stay. To take a
              break instead, edit it and turn on Paused.
            </>
          }
          confirmLabel="Stop"
          danger
          onConfirm={async () => {
            await stopRecurring(stopping.id);
            setToast({ message: "Recurring expense stopped" });
            void load();
          }}
          onClose={() => {
            setStopping(null);
            setPanel("recurring");
          }}
        />
      )}

      {panel === "purge" && (
        <ConfirmDialog
          title="Delete voided and edited history?"
          message={
            <>
              This permanently deletes {voidedCount} voided {voidedCount === 1 ? "entry" : "entries"} and old versions
              of edited entries. Active entries and the balance don't change, but these can't be restored afterwards.
            </>
          }
          confirmLabel={`Delete ${voidedCount}`}
          danger
          onConfirm={async () => {
            const { deleted } = await purgeVoided();
            setShowVoided(false);
            setToast({ message: `Deleted ${deleted} ${deleted === 1 ? "entry" : "entries"}` });
            void load();
          }}
          onClose={closePanel}
        />
      )}

      {panel === "reset" && (
        <ResetDialog
          entryCount={entries.length}
          ruleCount={recurring.length}
          onExport={() => void exportCsv()}
          onReset={async (confirm) => {
            await resetHousehold(confirm);
            setToast({ message: "Everything deleted" });
            void load();
          }}
          onClose={closePanel}
        />
      )}

      {panel === "split" && me && partner && (
        <Modal title="Default split" onClose={closePanel}>
          <DefaultSplitForm me={me} partner={partner} onSaved={() => saved("Default split saved")} />
        </Modal>
      )}

      {panel === "password" && (
        <Modal title="Change password" onClose={closePanel}>
          <ChangePasswordForm onSaved={() => saved("Password changed")} />
        </Modal>
      )}

      {panel === "signin" && (
        <Modal title="Passkeys and sign-in" onClose={closePanel}>
          <SignInSettings onMessage={(message) => setToast({ message })} />
        </Modal>
      )}

      {panel === "passkey-offer" && <PasskeyOffer onClose={closePanel} onAdded={() => saved("Passkey added")} />}

      {panel === "more" && (
        <MoreMenu
          me={me}
          partner={partner}
          ready={ready}
          hasOpening={hasOpening}
          entryCount={entries.length}
          ruleCount={recurring.length}
          voidedCount={voidedCount}
          showVoided={showVoided}
          onShowVoided={setShowVoided}
          redacted={redacted}
          onRedact={redact}
          email={email}
          inviteCode={inviteCode}
          onOpen={setPanel}
          onExport={() => void exportCsv()}
          onSignedOut={onSignedOut}
          onClose={closePanel}
        />
      )}
    </main>
  );
}
