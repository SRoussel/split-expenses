import { useState, type ChangeEvent } from "react";
import { categoryLabel, INCOME_CATEGORY } from "../shared/categories";
import { importStatement } from "./api";
import { pctText } from "./forms";
import {
  fmt,
  MAX_SUMMARY_BYTES,
  owedCents,
  parseSummary,
  payerSharePct,
  SHARE_ERROR,
  summaryToImport,
  totalsByCategory,
  trimSharedBefore,
  type ImportSummary as Summary,
} from "./ledger";
import type { Entry, Member } from "./types";
import { ErrorText, Segmented } from "./ui";

const monthName = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

function CategoryList({ totals }: { totals: Record<string, number> }) {
  return (
    <ul className="plain">
      {Object.entries(totals)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([cat, cents]) => (
          <li key={cat} className="row">
            <span>{categoryLabel(cat)}</span>
            <span className={cents < 0 ? "pos" : ""}>{cents < 0 ? `−${fmt(cents)}` : fmt(cents)}</span>
          </li>
        ))}
    </ul>
  );
}

/**
 * Imports a statement from the split_summary.json made on your computer by
 * `uv run split-ledger summarize`. The detailed transaction files are refused,
 * so individual purchases never reach the app; only totals per month and
 * category are saved.
 */
export default function ImportSummary({
  me,
  partner,
  entries,
  onSaved,
}: {
  me: Member;
  partner: Member;
  entries: Entry[];
  onSaved: () => void;
}) {
  const [loaded, setLoaded] = useState<Summary | null>(null);
  const [name, setName] = useState("");
  const [owner, setOwner] = useState<"me" | "partner">("me");
  const [payer, setPayer] = useState<"me" | "partner">("me");
  const [myShare, setMyShare] = useState(pctText(me.share_pct));
  const [includeShared, setIncludeShared] = useState(true);
  const [includePersonal, setIncludePersonal] = useState(true);
  const [includeSplits, setIncludeSplits] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shared months before the starting balance are already in it: they're left out.
  const balanceStarts = entries.find((e) => e.kind === "opening" && !e.voided_at)?.entry_date ?? null;
  const trimmed = loaded ? trimSharedBefore(loaded, balanceStarts) : null;
  const summary = trimmed?.summary ?? null;
  const ownerName = owner === "me" ? "Your" : `${partner.display_name}'s`;

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so choosing the same file again still triggers
    if (!file) return;
    setError(null);
    setLoaded(null);
    try {
      // A summary is tiny; a big file is almost certainly a detailed one.
      if (file.size > MAX_SUMMARY_BYTES) {
        throw new Error(
          "That file is too big to be a statement summary. Run `uv run split-ledger summarize` and choose the split_summary.json it makes.",
        );
      }
      const raw = parseSummary(await file.text());
      const s = trimSharedBefore(raw, balanceStarts).summary;
      setLoaded(raw);
      setName(s.name);
      setIncludeShared(Boolean(s.shared));
      setIncludePersonal(Boolean(s.personal));
      setIncludeSplits(s.splits.length > 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that file.");
    }
  }

  function chooseOwner(o: "me" | "partner") {
    setOwner(o);
    setPayer(o); // whoever's statement it is paid the shared part, unless changed
  }

  const payerShare = payerSharePct(myShare, payer);
  const doShared = Boolean(summary?.shared && includeShared);
  const doPersonal = Boolean(summary?.personal && includePersonal);
  const doSplits = Boolean(summary?.splits.length && includeSplits);
  const ownerId = owner === "me" ? me.user_id : partner.user_id;
  const duplicate = doShared && entries.some((e) => !e.voided_at && e.name === name.trim());
  // A month the starting balance begins partway through can't be split from totals.
  const early = Boolean(trimmed?.mixed) && (doShared || doSplits);
  const owed =
    summary?.shared && payerShare !== null ? owedCents("expense", summary.shared.totalCents, payerShare) : null;

  const personalTotals = summary?.personal ? totalsByCategory(summary.personal.months) : null;
  const income = personalTotals?.[INCOME_CATEGORY] ?? 0;
  const spendingOnly = personalTotals
    ? Object.fromEntries(Object.entries(personalTotals).filter(([c]) => c !== INCOME_CATEGORY))
    : {};
  const spent = Object.values(spendingOnly).reduce((a, b) => a + b, 0);

  async function save() {
    if (!summary) return;
    if (!name.trim()) return setError("Give the import a name.");
    if (!doShared && !doPersonal && !doSplits) return setError("Choose at least one part to import.");
    if (doShared && payerShare === null) return setError(SHARE_ERROR);
    if (duplicate) return setError("There's already an entry with that name. Change the name to add it anyway.");
    if (early) return setError("The shared part has a month the starting balance splits. Untick it, or export again.");
    setBusy(true);
    setError(null);
    try {
      const person = owner === "me" ? me.user_id : partner.user_id;
      await importStatement(
        summaryToImport(summary, {
          name: name.trim(),
          shared: doShared
            ? { payerId: payer === "me" ? me.user_id : partner.user_id, payerSharePct: payerShare! }
            : null,
          personId: doPersonal ? person : null,
          splitsPayerId: doSplits ? ownerId : null,
        }),
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <p className="muted">
        On your computer, run <code>uv run split-ledger summarize</code> (add <code>--person name</code> for the other
        person's files), then choose the <code>split_summary.json</code> it makes. Individual transactions stay on your
        computer.
      </p>
      <input type="file" accept=".json,application/json" onChange={onFile} />
      <ErrorText message={error} />

      {summary && (
        <>
          <div>
            <span className="label">Whose statement is this?</span>
            <Segmented
              label="Whose statement is this?"
              value={owner}
              onChange={chooseOwner}
              options={[
                { value: "me", label: "Mine" },
                { value: "partner", label: `${partner.display_name}'s` },
              ]}
            />
          </div>
          <p className="muted small">
            {summary.name} · {shortDate(summary.start)} – {shortDate(summary.end)}
          </p>

          {trimmed?.dropped && (
            <p className="muted small">
              Leaves out {fmt(trimmed.dropped.cents)} of shared expenses from{" "}
              {trimmed.dropped.months.map(monthName).join(", ")}, before the starting balance (
              {shortDate(balanceStarts!)}), which already covers them. Personal spending still comes.
            </p>
          )}
          {trimmed?.mixed && (summary.shared || summary.splits.length > 0) && (
            <p className="notice">
              The starting balance begins partway through {monthName(trimmed.mixed)} ({shortDate(balanceStarts!)}), and
              this file only has a total for that month, so the app can&apos;t tell which shared expenses came before
              it. On the desktop page, export again: with the app connected it leaves those out by itself, or start the
              dates on {shortDate(balanceStarts!)}. Or untick the shared parts to bring just the spending.
            </p>
          )}

          {summary.shared && (
            <div className="card stack">
              <label className="check">
                <input type="checkbox" checked={includeShared} onChange={(e) => setIncludeShared(e.target.checked)} />
                <strong>Shared expenses: {fmt(summary.shared.totalCents)}</strong>
              </label>
              {includeShared && (
                <>
                  <CategoryList totals={totalsByCategory(summary.shared.months)} />
                  <div>
                    <span className="label">Who paid?</span>
                    <Segmented
                      label="Who paid?"
                      value={payer}
                      onChange={setPayer}
                      options={[
                        { value: "me", label: "You" },
                        { value: "partner", label: partner.display_name },
                      ]}
                    />
                  </div>
                  <label>
                    Your share (%)
                    <input inputMode="decimal" value={myShare} onChange={(e) => setMyShare(e.target.value)} />
                  </label>
                  {owed !== null && (
                    <p className="preview">
                      {payer === "me"
                        ? `${partner.display_name} will owe you ${fmt(owed)}`
                        : `You will owe ${partner.display_name} ${fmt(owed)}`}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {summary.splits.length > 0 && (
            <div className="card stack">
              <label className="check">
                <input type="checkbox" checked={includeSplits} onChange={(e) => setIncludeSplits(e.target.checked)} />
                <strong>Shared at their own split</strong>
              </label>
              {includeSplits && (
                <>
                  {summary.splits.map((g) => {
                    const owes = owedCents("expense", g.totalCents, g.sharePct);
                    const theirs = owner === "me" ? partner.display_name : "You";
                    return (
                      <div key={g.sharePct} className="stack">
                        <span>
                          {pctText(g.sharePct)}/{pctText(100 - g.sharePct)}: {fmt(g.totalCents)}, paid by{" "}
                          {owner === "me" ? "you" : partner.display_name}
                        </span>
                        <CategoryList totals={totalsByCategory(g.months)} />
                        <p className="preview">
                          {theirs} will owe {owner === "me" ? "you" : partner.display_name} {fmt(owes)}
                        </p>
                      </div>
                    );
                  })}
                  <span className="muted small">Each split is its own entry in the Ledger.</span>
                </>
              )}
            </div>
          )}

          {summary.personal && personalTotals && (
            <div className="card stack">
              <label className="check">
                <input
                  type="checkbox"
                  checked={includePersonal}
                  onChange={(e) => setIncludePersonal(e.target.checked)}
                />
                <strong>{ownerName} own spending and income</strong>
              </label>
              {includePersonal && (
                <>
                  <ul className="plain">
                    <li className="row">
                      <span>Money in</span>
                      <span className="pos">{fmt(income)}</span>
                    </li>
                    <li className="row">
                      <span>Spent</span>
                      <span>{fmt(spent)}</span>
                    </li>
                  </ul>
                  <CategoryList totals={spendingOnly} />
                  <span className="muted small">Saved as monthly totals by category, visible to both of you.</span>
                </>
              )}
            </div>
          )}

          {summary.netWorth && (
            <p className="muted small">
              Also brings your net worth at the end of{" "}
              {new Date(`${summary.netWorth.month}-01T00:00:00Z`).toLocaleDateString(undefined, {
                month: "long",
                year: "numeric",
                timeZone: "UTC",
              })}
              , {summary.netWorth.cents < 0 ? "−" : ""}
              {fmt(summary.netWorth.cents)}, for Home: just the total, not your accounts.
            </p>
          )}
          {summary.budgets && (
            <p className="muted small">
              {Object.keys(summary.budgets).length
                ? `Also brings the ${Object.keys(summary.budgets).length} monthly budgets from the desktop page, replacing the ones here.`
                : "Also clears the monthly budgets here: the desktop page has none."}
            </p>
          )}

          <label>
            Name
            <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
          </label>
          {duplicate && (
            <p className="notice">
              There's already an entry with this name, so this statement may have been imported before. Change the name
              to add it anyway.
            </p>
          )}
          <button className="primary" disabled={busy || duplicate || early} onClick={() => void save()}>
            {busy ? "Saving…" : "Import"}
          </button>
        </>
      )}
    </div>
  );
}
