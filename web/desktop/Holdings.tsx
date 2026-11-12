// What you own: the investment and retirement accounts split into US stocks, international
// stocks, bonds and cash, from the dollars typed in for each fund. Against a target, it says
// what new money would even it out without selling. Nothing is looked up online.

import { Fragment, useMemo, useState } from "react";
import {
  allocation,
  ASSET_CLASSES,
  BUCKETS,
  fundsFor,
  mixTotal,
  towardTarget,
  type Account,
  type AssetClass,
  type Bucket,
  type Fund,
  type Held,
  type Holdings as HoldingsDoc,
  type Mix,
  type Worth,
} from "./analytics";
import { dayLabel, money, moneyRound, parseMoney, percent } from "./format";
import { useModal } from "./useModal";

const EMPTY: HoldingsDoc = { funds: [], accounts: {}, target: null };
const CLASS_LABEL: Record<AssetClass | "unknown", string> = {
  us: "US stocks",
  intl: "International stocks",
  bonds: "Bonds",
  cash: "Cash",
  unknown: "Not entered",
};
const BUCKET_LABEL: Record<Bucket, string> = { us: "US stocks", intl: "International stocks", safe: "Bonds and cash" };
const BUCKET_PHRASE: Record<Bucket, string> = { us: "US stocks", intl: "international stocks", safe: "bonds and cash" };
const SEGMENTS: (AssetClass | "unknown")[] = [...ASSET_CLASSES, "unknown"];
/** A target within this many points counts as on target. */
const CLOSE_ENOUGH = 0.02;
const STALE_MIX_DAYS = 365;
const longDay = (d: string) => `${dayLabel(d)}, ${d.slice(0, 4)}`;
const dollarsText = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, "");
const today = () => new Date().toISOString().slice(0, 10);

export default function Holdings({
  worth,
  owner,
  who,
  onSave,
}: {
  worth: Worth;
  owner: string | null;
  who: (p: string) => string;
  onSave: (h: HoldingsDoc) => Promise<void>;
}) {
  const h = worth.holdings ?? EMPTY;
  const { accounts, total } = useMemo(() => allocation(worth, owner), [worth, owner]);
  const [editing, setEditing] = useState<Account | null>(null);
  const [fundsOpen, setFundsOpen] = useState<{ symbol: string | null; name: string }[] | null>(null);
  if (!accounts.length) return null;

  const all = mixTotal(total);
  const known = all - total.unknown;
  // One bar for everyone, then one per person (and joint) when there's more than one.
  const owners = [...new Set(accounts.map((a) => a.account.owner))];
  const rows: { label: string; mix: Mix }[] = [{ label: owner ? who(owner) : "Everyone", mix: total }];
  if (!owner && owners.length > 1) {
    for (const o of owners) rows.push({ label: who(o), mix: allocation(worth, o).total });
  }
  // Funds in downloads with no split yet, once each (by ticker, or name).
  const unmatched = [
    ...new Map(
      accounts
        .flatMap((a) => (a.held?.source === "download" ? a.held.lines.filter((l) => !l.fund) : []))
        .map((l) => [l.symbol ?? l.name.toLowerCase(), { symbol: l.symbol, name: l.name }]),
    ).values(),
  ];
  const hasRetirement = accounts.some((a) => worth.types[a.account.type]?.group === "retirement");

  return (
    <section className="panel holdings">
      <div className="panel-head">
        <h2>What you own</h2>
        <span className="muted">investment and retirement accounts, by what their funds hold</span>
        <span className="grow" />
        <button className="link" onClick={() => setFundsOpen([])}>
          Funds ({h.funds.length})
        </button>
      </div>

      <p className="holdings-lede">
        {known > 0
          ? `${percent((total.us + total.intl) / known)} stocks (${percent(total.us / known)} US, ${percent(total.intl / known)} international) and ${percent((total.bonds + total.cash) / known)} bonds and cash.`
          : "Enter what each account holds (Edit, below) to see your mix."}
        {total.unknown > 0 && known > 0 && (
          <span className="muted"> {moneyRound(total.unknown)} is in accounts with nothing entered yet.</span>
        )}
      </p>

      {unmatched.length > 0 && (
        <p className="notice">
          Your downloads have {unmatched.length === 1 ? "a fund" : `${unmatched.length} funds`} with no split yet (
          {unmatched.map((u) => u.symbol ?? u.name).join(", ")}), counted as not entered.{" "}
          <button className="link" onClick={() => setFundsOpen(unmatched)}>
            Add {unmatched.length === 1 ? "it" : "them"}
          </button>
        </p>
      )}

      <MixBars rows={rows} />

      <Target doc={h} total={total} held={accounts.map((a) => a.held)} hasRetirement={hasRetirement} onSave={onSave} />

      <table className="grid-table">
        <thead>
          <tr>
            <th>Account</th>
            <th>Whose</th>
            <th className="num">Balance</th>
            <th>Holds</th>
            <th aria-label="Edit" />
          </tr>
        </thead>
        <tbody>
          {accounts.map(({ account: a, balance, held }) => (
            <tr key={a.id}>
              <td>
                <strong>{a.name}</strong>
              </td>
              <td className="muted">{who(a.owner)}</td>
              <td className="num">{money(balance)}</td>
              <td>
                {held ? (
                  <>
                    {held.lines.map((l, i) => (
                      <Fragment key={i}>
                        {i > 0 && " · "}
                        <span className={l.fund ? undefined : "unmatched"}>
                          {l.fund?.name ?? l.symbol ?? l.name} {percent(held.cents ? l.cents / held.cents : 0)}
                        </span>
                      </Fragment>
                    ))}
                    <span className="cell-sub">
                      {held.source === "download"
                        ? `from ${held.file?.split("/").at(-1)}, ${longDay(held.date)}`
                        : `typed in, as of ${longDay(held.date)}`}
                    </span>
                  </>
                ) : (
                  <span className="muted">not entered</span>
                )}
              </td>
              <td>
                <button className="link" onClick={() => setEditing(a)}>
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {editing && (
        <HoldingsDialog
          account={editing}
          doc={h}
          balance={accounts.find((a) => a.account.id === editing.id)!}
          onSave={onSave}
          onFunds={() => {
            setEditing(null);
            setFundsOpen([]);
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {fundsOpen && <FundsDialog doc={h} prefill={fundsOpen} onSave={onSave} onClose={() => setFundsOpen(null)} />}
    </section>
  );
}

/** One stacked bar per row, the same scale for each (100%), with a readout of the segment under the pointer. */
function MixBars({ rows }: { rows: { label: string; mix: Mix }[] }) {
  const [hover, setHover] = useState<{ row: number; seg: AssetClass | "unknown" } | null>(null);
  const shown = SEGMENTS.filter((s) => rows.some((r) => r.mix[s] > 0.5));
  const hovered = hover ? rows[hover.row] : null;
  return (
    <div className="mix">
      {rows.map((r, i) => {
        const t = mixTotal(r.mix);
        return (
          <div key={r.label} className={`mix-row${i === 0 && rows.length > 1 ? " first" : ""}`}>
            <span className="mix-label">{r.label}</span>
            <span
              className="mix-bar"
              role="img"
              aria-label={`${r.label}: ${shown.map((s) => `${CLASS_LABEL[s]} ${percent(t ? r.mix[s] / t : 0)}`).join(", ")}`}
              onMouseLeave={() => setHover(null)}
            >
              {shown.map((s) =>
                r.mix[s] > 0.5 ? (
                  <span
                    key={s}
                    className={`mix-seg a-${s}${hover?.row === i && hover.seg === s ? " on" : ""}`}
                    style={{ flexGrow: r.mix[s] }}
                    onMouseEnter={() => setHover({ row: i, seg: s })}
                  />
                ) : null,
              )}
            </span>
            <span className="mix-total num">{moneyRound(t)}</span>
          </div>
        );
      })}
      <div className="legend mix-legend">
        {shown.map((s) => (
          <span key={s}>
            <span className={`swatch a-${s}`} />
            {CLASS_LABEL[s]}
          </span>
        ))}
        <span className="mix-readout" aria-live="polite">
          {hovered && hover
            ? `${hovered.label}, ${CLASS_LABEL[hover.seg]}: ${moneyRound(hovered.mix[hover.seg])} (${percent(hovered.mix[hover.seg] / mixTotal(hovered.mix))})`
            : ""}
        </span>
      </div>
    </div>
  );
}

function Target({
  doc,
  total,
  held,
  hasRetirement,
  onSave,
}: {
  doc: HoldingsDoc;
  total: Mix;
  held: (Held | null)[];
  hasRetirement: boolean;
  onSave: (h: HoldingsDoc) => Promise<void>;
}) {
  const known = total.us + total.intl + total.bonds + total.cash;
  const startStocks = doc.target?.stocks ?? (known ? Math.round(((total.us + total.intl) / known) * 100) : 80);
  const startIntl =
    doc.target?.intl ?? (total.us + total.intl ? Math.round((total.intl / (total.us + total.intl)) * 100) : 30);
  const [stocks, setStocks] = useState(String(startStocks));
  const [intl, setIntl] = useState(String(startIntl));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = (t: string) => /^\d{1,3}(\.\d)?$/.test(t.trim()) && Number(t) <= 100;
  const changed = !doc.target || Number(stocks) !== doc.target.stocks || Number(intl) !== doc.target.intl;

  async function save() {
    if (!valid(stocks) || !valid(intl)) return setError("Each is a percentage from 0 to 100.");
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...doc, target: { stocks: Number(stocks), intl: Number(intl) } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  const t = doc.target && known > 0 ? towardTarget(total, doc.target) : null;
  const onTarget = t && BUCKETS.every((b) => Math.abs(t.share[b] - t.want[b]) < CLOSE_ENOUGH);
  const into = t?.newMoney
    ? BUCKETS.filter((b) => t.newMoney!.by[b] >= 100).map((b) => {
        const eg = fundsFor(b, held)[0];
        return `${BUCKET_PHRASE[b]} ${moneyRound(t.newMoney!.by[b])}${eg ? ` (like ${eg.name})` : ""}`;
      })
    : [];

  return (
    <div className="target">
      <form
        className="target-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <span>Aim for</span>
        <label>
          <input inputMode="decimal" value={stocks} onChange={(e) => setStocks(e.target.value)} aria-label="Stocks %" />
          % stocks,
        </label>
        <label>
          <input
            inputMode="decimal"
            value={intl}
            onChange={(e) => setIntl(e.target.value)}
            aria-label="International %"
          />
          % of them international
        </label>
        {changed && (
          <button className="btn" disabled={busy}>
            {busy ? "Saving…" : doc.target ? "Save target" : "Set target"}
          </button>
        )}
        {error && <span className="warn">{error}</span>}
      </form>

      {t && (
        <>
          <table className="grid-table target-table">
            <thead>
              <tr>
                <th />
                <th className="num">Now</th>
                <th className="num">Aim</th>
                <th className="num">Off by</th>
              </tr>
            </thead>
            <tbody>
              {BUCKETS.map((b) => (
                <tr key={b}>
                  <td>{BUCKET_LABEL[b]}</td>
                  <td className="num">{percent(t.share[b])}</td>
                  <td className="num">{percent(t.want[b])}</td>
                  <td className="num">
                    {Math.abs(t.off[b]) < 100
                      ? "–"
                      : t.off[b] > 0
                        ? `${moneyRound(t.off[b])} short`
                        : `${moneyRound(-t.off[b])} over`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            {onTarget
              ? `On target: everything is within ${CLOSE_ENOUGH * 100} points.`
              : t.newMoney
                ? `To get there without selling, put the next ${moneyRound(t.newMoney.total)} into ${into.join(" and ")}.`
                : "Only selling gets there: the target has none of something you hold."}
            {!onTarget &&
              hasRetirement &&
              " Or sell and buy inside a 401(k) or IRA, where moving money around isn't taxed."}
            {total.unknown > 0 && ` This leaves out the ${moneyRound(total.unknown)} with nothing entered.`}
          </p>
        </>
      )}
    </div>
  );
}

function HoldingsDialog({
  account,
  doc,
  balance,
  onSave,
  onFunds,
  onClose,
}: {
  account: Account;
  doc: HoldingsDoc;
  balance: { balance: number; balanceDate: string | null; held: Held | null };
  onSave: (h: HoldingsDoc) => Promise<void>;
  onFunds: () => void;
  onClose: () => void;
}) {
  const held = doc.accounts[account.id];
  const [date, setDate] = useState(held?.date ?? today());
  const [lines, setLines] = useState(() =>
    held
      ? held.lines.map((l) => ({ fund: l.fund, amount: dollarsText(l.cents) }))
      : balance.held
        ? balance.held.lines.map((l) => ({ fund: l.fund?.id ?? "", amount: dollarsText(l.cents) }))
        : [{ fund: "", amount: "" }],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useModal();
  const parsed = lines.map((l) => ({ fund: l.fund, cents: parseMoney(l.amount) }));
  const sum = parsed.reduce((n, l) => n + (typeof l.cents === "number" && l.cents > 0 ? l.cents : 0), 0);
  const set = (i: number, patch: Partial<(typeof lines)[number]>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function save() {
    const kept = parsed.filter((l) => l.fund || l.cents);
    if (kept.some((l) => !l.fund)) return setError("Choose a fund on each line.");
    if (kept.some((l) => typeof l.cents !== "number" || l.cents <= 0)) return setError("Each line needs an amount.");
    if (new Set(kept.map((l) => l.fund)).size < kept.length) return setError("A fund is on two lines.");
    const accounts = { ...doc.accounts };
    if (kept.length) accounts[account.id] = { date, lines: kept.map((l) => ({ fund: l.fund, cents: l.cents! })) };
    else delete accounts[account.id];
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...doc, accounts });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="export" onClose={onClose} aria-labelledby="holdings-title">
      <div className="export-head">
        <h2 id="holdings-title">What {account.name} holds</h2>
        <button className="link dismiss" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <form
        className="export-body"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {balance.held?.source === "download" && (
          <p className="hint">
            Right now this comes from your download of {longDay(balance.held.date)}. Saving here takes over until a
            newer download.
          </p>
        )}
        {doc.funds.length === 0 ? (
          <p className="hint">
            First add the funds it holds, with what each is made of.{" "}
            <button type="button" className="link" onClick={onFunds}>
              Add funds
            </button>
          </p>
        ) : (
          <>
            <label className="field">
              As of
              <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <table className="grid-table holdings-lines">
              <thead>
                <tr>
                  <th>Fund</th>
                  <th className="num">Dollars</th>
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td>
                      <select value={l.fund} onChange={(e) => set(i, { fund: e.target.value })} aria-label="Fund">
                        <option value="">Choose…</option>
                        {doc.funds.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num">
                      <input
                        inputMode="decimal"
                        value={l.amount}
                        onChange={(e) => set(i, { amount: e.target.value })}
                        aria-label="Dollars"
                        placeholder="0.00"
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link"
                        aria-label="Remove"
                        onClick={() => setLines(lines.filter((_, j) => j !== i))}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              <button type="button" className="link" onClick={() => setLines([...lines, { fund: "", amount: "" }])}>
                Add a line
              </button>
              {" · "}
              <button type="button" className="link" onClick={onFunds}>
                Add or change funds
              </button>
            </p>
            <p className="hint">
              Adds up to {money(sum)}.{" "}
              {balance.balanceDate
                ? `The account's latest balance is ${money(balance.balance)} (${longDay(balance.balanceDate)}); the mix of these is applied to it, so it stays right as balances come in.`
                : "The account has no balance yet; add one with Update balances."}
            </p>
          </>
        )}
        {error && <p className="warn">{error}</p>}
        <div className="export-actions">
          <button type="button" className="link" onClick={onClose}>
            Cancel
          </button>
          {doc.funds.length > 0 && (
            <button className="btn primary" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}

/**
 * A first guess at a fund's mix from its name, for funds a download brings in. Only the plain
 * cases; anything else starts as US stocks, and every guess is marked for checking.
 */
function guessMix(name: string): Record<AssetClass, string> {
  const n = name.toLowerCase();
  const all = (c: AssetClass) =>
    Object.fromEntries(ASSET_CLASSES.map((k) => [k, k === c ? "100" : "0"])) as Record<AssetClass, string>;
  if (/money market|cash|sweep|pending|core position|treasury money|government money/.test(n)) return all("cash");
  if (/\bbond|fixed income|treasur|aggregate|tips\b/.test(n)) return all("bonds");
  if (/international|intl|ex[- ]us|foreign|emerging|developed|world ex|europe|pacific/.test(n)) return all("intl");
  return all("us");
}

type FundRow = Record<AssetClass, string> & {
  ticker: string;
  guessed: boolean;
  id: string;
  name: string;
  updated: string | null;
};

function FundsDialog({
  doc,
  prefill,
  onSave,
  onClose,
}: {
  doc: HoldingsDoc;
  /** Download lines to add as funds, with a first guess at their mix. */
  prefill: { symbol: string | null; name: string }[];
  onSave: (h: HoldingsDoc) => Promise<void>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<FundRow[]>(() => [
    ...doc.funds.map((f) => ({
      id: f.id,
      name: f.name,
      ticker: f.ticker ?? "",
      updated: f.updated,
      guessed: false,
      ...(Object.fromEntries(ASSET_CLASSES.map((c) => [c, String(f[c])])) as Record<AssetClass, string>),
    })),
    ...prefill.map((p) => ({
      id: crypto.randomUUID().slice(0, 8),
      name: p.name,
      ticker: p.symbol ?? "",
      updated: null,
      guessed: true,
      ...guessMix(p.name),
    })),
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useModal();
  const used = new Set(Object.values(doc.accounts).flatMap((a) => a.lines.map((l) => l.fund)));
  const sumOf = (r: FundRow) => ASSET_CLASSES.reduce((n, c) => n + (Number(r[c]) || 0), 0);
  const set = (i: number, patch: Partial<FundRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const now = Date.now();

  async function save() {
    const funds: Fund[] = [];
    for (const r of rows) {
      if (!r.name.trim()) return setError("Each fund needs a name.");
      if (ASSET_CLASSES.some((c) => !/^\d{1,3}(\.\d{1,2})?$/.test(r[c].trim()) || Number(r[c]) > 100))
        return setError(`${r.name}: each part is a percentage from 0 to 100.`);
      if (Math.abs(sumOf(r) - 100) > 0.01) return setError(`${r.name}: its parts add up to ${sumOf(r)}%, not 100%.`);
      funds.push({
        id: r.id,
        name: r.name.trim(),
        ticker: r.ticker.trim() || null,
        updated: r.updated ?? "",
        ...(Object.fromEntries(ASSET_CLASSES.map((c) => [c, Number(r[c])])) as Record<AssetClass, number>),
      });
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...doc, funds });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="export wide" onClose={onClose} aria-labelledby="funds-title">
      <div className="export-head">
        <h2 id="funds-title">Funds</h2>
        <button className="link dismiss" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <form
        className="export-body"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="hint">
          What each fund is made of, in percent. A fund's page lists it (look for its asset allocation). The ticker
          matches it to holdings downloads in <code>balances/</code>. Target-date and balanced funds shift toward bonds
          over the years, so a mix over a year old is flagged.
        </p>
        {rows.length > 0 && (
          <table className="grid-table funds-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Ticker</th>
                {ASSET_CLASSES.map((c) => (
                  <th key={c} className="num">
                    {CLASS_LABEL[c].replace(" stocks", "")}
                  </th>
                ))}
                <th className="num">Total</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const old = r.updated && (now - Date.parse(r.updated)) / 86_400_000 > STALE_MIX_DAYS;
                return (
                  <tr key={r.id}>
                    <td>
                      <input
                        value={r.name}
                        maxLength={80}
                        placeholder="Like Total US stock (VTI)"
                        onChange={(e) => set(i, { name: e.target.value })}
                        aria-label="Fund name"
                        autoFocus={!r.name}
                      />
                      {old && <span className="pill up">mix from {longDay(r.updated!)}: check it</span>}
                      {r.guessed && (
                        <span className="pill up">from a download; mix guessed from its name: check it</span>
                      )}
                    </td>
                    <td>
                      <input
                        className="ticker"
                        value={r.ticker}
                        maxLength={12}
                        onChange={(e) => set(i, { ticker: e.target.value })}
                        aria-label="Ticker"
                      />
                    </td>
                    {ASSET_CLASSES.map((c) => (
                      <td key={c} className="num">
                        <input
                          inputMode="decimal"
                          className="pct"
                          value={r[c]}
                          onChange={(e) => set(i, { [c]: e.target.value })}
                          aria-label={`${CLASS_LABEL[c]} %`}
                        />
                      </td>
                    ))}
                    <td className={`num${Math.abs(sumOf(r) - 100) > 0.01 ? " warn-text" : ""}`}>
                      {Math.round(sumOf(r) * 100) / 100}%
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link"
                        aria-label="Remove"
                        disabled={used.has(r.id)}
                        title={used.has(r.id) ? "An account holds it: take it out there first" : undefined}
                        onClick={() => setRows(rows.filter((_, j) => j !== i))}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p>
          <button
            type="button"
            className="link"
            onClick={() =>
              setRows([
                ...rows,
                {
                  id: crypto.randomUUID().slice(0, 8),
                  name: "",
                  ticker: "",
                  guessed: false,
                  updated: null,
                  us: "100",
                  intl: "0",
                  bonds: "0",
                  cash: "0",
                },
              ])
            }
          >
            Add a fund
          </button>
        </p>
        {error && <p className="warn">{error}</p>}
        <div className="export-actions">
          <button type="button" className="link" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? "Saving…" : "Save funds"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
