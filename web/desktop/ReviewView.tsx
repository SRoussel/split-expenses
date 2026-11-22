// Go through statements: what split-statements asks in the terminal, on the page. The same
// groups by merchant, suggestions, keys, files and memory (split-insights runs its code), so
// either can carry on where the other stopped.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Lede, { Fig } from "./Lede";
import { categoryLabel, money, personLabel } from "./format";

type Choice = "exclude" | "income" | { self: string } | { split: string } | { return: string; shared: boolean };
interface Item {
  id: string;
  date: string;
  amount: string;
  vendor: string;
  file: string;
  big: boolean;
}
interface Group {
  key: string;
  direction: "out" | "in" | "unknown";
  vendor: string;
  hint: { choice: Choice; reason: string; remembered: boolean } | null;
  items: Item[];
  once?: boolean; // one line of a merchant answered on its own: never remembered
}
interface Pending {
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
type Picking = { kind: "self" | "split" | "return"; once: boolean; category?: string };

const KEYS = "123456789abc";
const cents = (amount: string) => Math.round(parseFloat(amount) * 100);

function describe(c: Choice): string {
  if (c === "exclude") return "exclude";
  if (c === "income") return "income";
  if ("self" in c) return `mine · ${categoryLabel(c.self)}`;
  if ("split" in c) return `shared · ${categoryLabel(c.split)}`;
  return `return · ${categoryLabel(c.return)}${c.shared ? " (shared)" : ""}`;
}

function when(items: Item[]) {
  const dates = items.map((i) => i.date).sort();
  return dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} – ${dates.at(-1)}`;
}

export default function ReviewView({
  me,
  onChanged,
  onExport,
}: {
  me: string;
  onChanged: () => void;
  onExport: () => void;
}) {
  const [person, setPerson] = useState(me);
  const [p, setP] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  const [each, setEach] = useState<Set<string>>(new Set());
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [picking, setPicking] = useState<Picking | null>(null);
  const [once, setOnce] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [finished, setFinished] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setP(null);
    setError(null);
    fetch(`/api/review?person=${encodeURIComponent(person)}`)
      .then(async (r) =>
        r.ok
          ? r.json()
          : Promise.reject(new Error((await r.json().catch(() => null))?.error ?? `the server said ${r.status}`)),
      )
      .then((d: Pending) => {
        setP(d);
        setAt(0);
      })
      .catch((e: Error) => setError(`Couldn't read your statements: ${e.message}`));
  }, [person]);

  // Merchants answered one line at a time are split into a group per line.
  const shown = useMemo<Group[]>(
    () =>
      (p?.groups ?? []).flatMap((g) =>
        each.has(g.key) && g.items.length > 1
          ? g.items.map((it) => ({ ...g, key: `${g.key}#${it.id}`, items: [it], once: true }))
          : [g],
      ),
    [p, each],
  );
  const i = Math.min(at, Math.max(shown.length - 1, 0));
  const g: Group | undefined = shown[i];

  const reset = () => {
    setPicking(null);
    setTicked(new Set());
    setOnce(false);
  };

  const call = useCallback(
    async (path: string, body: object) => {
      setBusy(true);
      setError(null);
      try {
        const r = await fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ person, ...body }),
        });
        const d = await r.json().catch(() => null);
        if (!r.ok) throw new Error(d?.error ?? `the server said ${r.status}`);
        setP(d as Pending);
        onChanged();
        return d as Pending;
      } catch (e) {
        setError(`Couldn't save: ${(e as Error).message}`);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [person, onChanged],
  );

  const send = useCallback(
    async (choice: Choice, thisOnce: boolean) => {
      if (!g || busy) return;
      const lines = ticked.size ? g.items.filter((it) => ticked.has(it.id)) : g.items;
      const d = await call("/api/review", {
        ids: lines.map((it) => it.id),
        choice,
        once: thisOnce || once || ticked.size > 0 || Boolean(g.once),
      });
      if (d) {
        setFinished(null);
        setNote(
          `${g.vendor} → ${describe(choice)}${lines.length > 1 ? ` ×${lines.length}` : ""}` +
            (d.skipped ? ` (${d.skipped} already recorded, skipped)` : ""),
        );
        reset();
      }
    },
    [g, busy, ticked, once, call],
  );

  const undo = useCallback(async () => {
    if (busy || !p?.undo) return;
    const d = await call("/api/review/undo", {});
    if (d) {
      const back = d.groups.findIndex((x) => x.vendor === d.undone);
      if (back >= 0) setAt(back);
      setNote(`Undid ${d.undone}. Answer it again.`);
      reset();
    }
  }, [busy, p, call]);

  async function finish() {
    const d = await call("/api/review/finish", {});
    setConfirming(false);
    if (d) {
      setFinished(d.finished ?? "archive/");
      setNote(null);
    }
  }

  /** Save dropped or chosen files into the statements folder, one at a time, and say how each went. */
  async function addFiles(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    const said: string[] = [];
    for (const f of files) {
      try {
        const data = await new Promise<string>((ok, fail) => {
          const r = new FileReader();
          r.onload = () => ok(String(r.result).split(",", 2)[1] ?? "");
          r.onerror = () => fail(new Error("couldn't read it"));
          r.readAsDataURL(f);
        });
        const res = await fetch("/api/review/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ person, name: f.name, data }),
        });
        const d = await res.json().catch(() => null);
        if (!res.ok) throw new Error(d?.error ?? `the server said ${res.status}`);
        setP(d as Pending);
        said.push(
          d.same
            ? `${f.name} is already there${d.same === f.name ? "" : ` as ${d.same}`}`
            : `added ${d.added}${d.added === f.name ? "" : ` (${f.name} was taken)`}`,
        );
      } catch (e) {
        const why = (e as Error).message;
        said.push(why.startsWith(f.name) ? why : `${f.name}: ${why}`);
      }
    }
    setBusy(false);
    setNote(said.join(" · "));
    onChanged();
  }

  // Files dragged anywhere over the page while this screen is open.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      addFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  });

  // Remembered answers, applied all at once like the terminal does without asking; a merchant
  // with a line bigger than usual stays for a look.
  const remembered = (p?.groups ?? []).filter((x) => x.hint?.remembered && !x.items.some((it) => it.big));
  const rememberedCount = remembered.reduce((n, x) => n + x.items.length, 0);
  async function acceptRemembered() {
    if (busy || !rememberedCount) return;
    const d = await call("/api/review/remembered", {});
    if (d) {
      setFinished(null);
      setAt(0);
      reset();
      setNote(
        `Accepted ${d.accepted} remembered answer${d.accepted === 1 ? "" : "s"}` +
          (d.skipped ? ` (${d.skipped} already recorded, skipped)` : "") +
          ". Undo takes them all back.",
      );
    }
  }

  const move = (to: number) => {
    setAt(Math.max(0, Math.min(to, shown.length - 1)));
    reset();
  };

  // The terminal's keys: one press each, Shift for this time only.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || !g || !p) return;
      const t = e.target as HTMLElement;
      if (t.closest("input, select, textarea, dialog")) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const out = g.direction !== "in";
      const inn = g.direction !== "out";
      let handled = true;
      if (picking) {
        if (k === "Escape") setPicking(null);
        else if (picking.category) {
          if (k === "y" || k === "n") send({ return: picking.category, shared: k === "y" }, picking.once);
          else handled = false;
        } else if (KEYS.includes(k) && KEYS.indexOf(k) < p.categories.length) {
          const c = p.categories[KEYS.indexOf(k)];
          if (picking.kind === "return") setPicking({ ...picking, category: c });
          else send(picking.kind === "self" ? { self: c } : { split: c }, picking.once);
        } else handled = false;
      } else if (k === "Enter" && g.hint) send(g.hint.choice, e.shiftKey);
      else if (k === "s" && out) setPicking({ kind: "self", once: e.shiftKey });
      else if (k === "p" && out) setPicking({ kind: "split", once: e.shiftKey });
      else if (k === "i" && inn) send("income", e.shiftKey);
      else if (k === "r" && inn) setPicking({ kind: "return", once: e.shiftKey });
      else if (k === "x") send("exclude", e.shiftKey);
      else if (k === "k" || k === "ArrowDown" || k === "j") move(i + 1);
      else if (k === "ArrowUp") move(i - 1);
      else if (k === "u") undo();
      else if (k === "a") acceptRemembered();
      else if (k === "e" && g.items.length > 1 && !g.once) setEach(new Set(each).add(g.key));
      else handled = false;
      if (handled) e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (error && !p) return <p className="warn">{error}</p>;
  if (!p) return <p className="muted">Reading your statements… the first time, each PDF takes a moment.</p>;

  const folder = `statements/${person === me ? "" : `${person}/`}`;
  const count = p.groups.reduce((n, x) => n + x.items.length, 0);
  const whose = (x: string) => (x === me ? "Yours" : personLabel(x, me));

  return (
    <>
      <Lede
        eyebrow={`Go through statements · ${person === me ? "yours" : personLabel(person, me)}`}
        stats={[
          `${p.files} file${p.files === 1 ? "" : "s"} in statements/${person === me ? "" : `${person}/`}`,
          p.problems.length > 0 && `${p.problems.length} couldn't be read`,
        ]}
      >
        {count ? (
          <>
            <Fig>{count.toLocaleString()}</Fig> transaction{count === 1 ? "" : "s"} from {p.groups.length} place
            {p.groups.length === 1 ? "" : "s"} to go through.
          </>
        ) : (
          "Nothing new to go through."
        )}
      </Lede>

      {p.people.length > 1 && (
        <div className="seg" role="group" aria-label="Whose statements">
          {p.people.map((x) => (
            <label key={x} className={x === person ? "on" : ""}>
              <input type="radio" name="review-person" checked={x === person} onChange={() => setPerson(x)} />
              {whose(x)}
            </label>
          ))}
        </div>
      )}

      <div className={`dropzone${dragging ? " on" : ""}`}>
        <span>
          Drop statements here (PDFs, or CSV, OFX and QFX downloads) to add them to <code>{folder}</code>, or
        </span>
        <button className="btn" disabled={busy} onClick={() => picker.current?.click()}>
          Add files
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept=".pdf,.csv,.ofx,.qfx"
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </div>
      {dragging && (
        <div className="drop-cover" aria-hidden="true">
          Drop to add to {folder}
        </div>
      )}

      {error && <p className="warn">{error}</p>}
      {note && <p className="hint review-note">{note}</p>}
      {p.problems.map((x) => (
        <p key={x.file} className="warn">
          {x.file}: {x.reason}
        </p>
      ))}

      {rememberedCount > 0 && (
        <div className="review-actions">
          <Key k="a" label={`Accept all remembered (${rememberedCount})`} primary onClick={acceptRemembered} />
          <span className="muted">
            Each merchant as you answered it before.
            {remembered.length < (p?.groups ?? []).filter((x) => x.hint?.remembered).length &&
              " Merchants with a line bigger than usual are left for a look."}
          </span>
        </div>
      )}

      {g ? (
        <section className="panel review-current" aria-live="polite">
          <div className="panel-head">
            <h2>
              {g.vendor}
              {g.items.length > 1 && <span className="muted"> ×{g.items.length}</span>}
            </h2>
            <span className="muted">
              {i + 1} of {shown.length} · {when(g.items)}
            </span>
          </div>
          <p className="review-sum">
            <span className={`pill ${g.direction === "in" ? "down" : g.direction === "out" ? "up" : ""}`}>
              {g.direction === "in" ? "Money in" : g.direction === "out" ? "Money out" : "In or out?"}
            </span>
            <strong>{money(g.items.reduce((n, it) => n + cents(it.amount), 0))}</strong>
            <span className="muted">{[...new Set(g.items.map((it) => it.file))].join(", ")}</span>
          </p>
          {g.direction === "unknown" && (
            <p className="hint">The statement doesn't say whether this was money out or in: your answer says which.</p>
          )}
          {g.hint && !picking && (
            <p>
              {g.hint.remembered ? "Remembered" : "Suggested"}: <strong>{describe(g.hint.choice)}</strong>
              {!g.hint.remembered && <span className="muted"> ({g.hint.reason})</span>}
            </p>
          )}

          {picking ? (
            picking.category ? (
              <div className="review-actions">
                <span>Was the original purchase ({categoryLabel(picking.category)}) shared?</span>
                <Key
                  k="y"
                  label="Yes"
                  onClick={() => send({ return: picking.category!, shared: true }, picking.once)}
                />
                <Key
                  k="n"
                  label="No"
                  onClick={() => send({ return: picking.category!, shared: false }, picking.once)}
                />
                <Key k="Esc" label="Back" onClick={() => setPicking(null)} />
              </div>
            ) : (
              <>
                <p>
                  {picking.kind === "return"
                    ? "Which category was the original purchase?"
                    : `${picking.kind === "self" ? "Mine" : "Shared"}: which category?`}
                  {picking.once && <span className="muted"> (this time only)</span>}
                </p>
                <div className="cat-grid">
                  {p.categories.map((c, n) => (
                    <Key
                      key={c}
                      k={KEYS[n]}
                      label={categoryLabel(c)}
                      onClick={() =>
                        picking.kind === "return"
                          ? setPicking({ ...picking, category: c })
                          : send(picking.kind === "self" ? { self: c } : { split: c }, picking.once)
                      }
                    />
                  ))}
                  <Key k="Esc" label="Back" onClick={() => setPicking(null)} />
                </div>
              </>
            )
          ) : (
            <div className="review-actions">
              {g.hint && <Key k="Enter" label="Accept" primary onClick={() => send(g.hint!.choice, false)} />}
              {g.direction !== "in" && (
                <>
                  <Key k="s" label="Mine" onClick={() => setPicking({ kind: "self", once: false })} />
                  <Key k="p" label="Shared" onClick={() => setPicking({ kind: "split", once: false })} />
                </>
              )}
              {g.direction !== "out" && (
                <>
                  <Key k="i" label="Income" onClick={() => send("income", false)} />
                  <Key k="r" label="Return" onClick={() => setPicking({ kind: "return", once: false })} />
                </>
              )}
              <Key k="x" label="Exclude" onClick={() => send("exclude", false)} />
              <span className="grow" />
              <Key k="k" label="Skip" onClick={() => move(i + 1)} />
              <Key k="u" label="Undo" onClick={undo} disabled={!p.undo} />
              {g.items.length > 1 && !g.once && (
                <Key k="e" label="One at a time" onClick={() => setEach(new Set(each).add(g.key))} />
              )}
            </div>
          )}
          <label className="check-row">
            <input
              type="checkbox"
              checked={once || Boolean(g.once) || ticked.size > 0}
              disabled={Boolean(g.once) || ticked.size > 0}
              onChange={(e) => setOnce(e.target.checked)}
            />
            This time only (don't remember it for {g.vendor}; Shift with a key does the same)
          </label>

          {g.items.length > 1 && (
            <>
              <table className="grid-table review-lines">
                <thead>
                  <tr>
                    <th aria-label="Pick" />
                    <th>Date</th>
                    <th className="num">Amount</th>
                    <th>File</th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((it) => (
                    <tr key={it.id} className={ticked.has(it.id) ? "on" : ""}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`${it.date} ${it.amount}`}
                          checked={ticked.has(it.id)}
                          onChange={(e) => {
                            const next = new Set(ticked);
                            if (e.target.checked) next.add(it.id);
                            else next.delete(it.id);
                            setTicked(next);
                          }}
                        />
                      </td>
                      <td>{it.date}</td>
                      <td className="num">
                        {money(cents(it.amount))}
                        {it.big && <span className="pill up">bigger than usual</span>}
                      </td>
                      <td className="muted">{it.file}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="hint">
                {ticked.size
                  ? `Your answer goes to the ${ticked.size} ticked line${ticked.size === 1 ? "" : "s"} only, this time only; the rest stay to answer.`
                  : "Tick lines to answer them differently (a TV at the grocery store, say)."}
              </p>
            </>
          )}
        </section>
      ) : (
        <section className="panel">
          <p>
            All done{p.files ? "." : ": put statements (PDFs, or CSV and OFX downloads) in statements/ and come back."}
          </p>
        </section>
      )}

      {(p.unfinished > 0 || finished) && (
        <section className="panel">
          <div className="panel-head">
            <h2>This batch</h2>
          </div>
          {finished ? (
            <div className="review-actions">
              <span>
                Filed away. The summary for the phone app is <code>{finished}</code>.
              </span>
              <button className="btn primary" onClick={onExport}>
                Send or export for the app
              </button>
            </div>
          ) : (
            <>
              <p>
                {p.unfinished.toLocaleString()} answered since you last finished. Finishing makes the summary for the
                phone app and moves this batch into <code>archive/</code>, so the next one starts clean (it&apos;s{" "}
                <code>split-ledger finish</code>).
                {count > 0 && ` The ${count} still to go through will be in the next batch.`}
              </p>
              <div className="review-actions">
                {confirming ? (
                  <>
                    <button className="btn primary" disabled={busy} onClick={finish}>
                      Finish now
                    </button>
                    <button className="btn" onClick={() => setConfirming(false)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <button className="btn" onClick={() => setConfirming(true)}>
                    Finish this batch
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {shown.length > 1 && (
        <section className="panel">
          <div className="panel-head">
            <h2>All to go through</h2>
            <span className="muted">click one to answer it now</span>
          </div>
          <div className="scroll-x">
            <table className="grid-table review-list">
              <tbody>
                {shown.slice(0, 300).map((x, n) => (
                  <tr key={x.key} className={`clickable${n === i ? " on" : ""}`} onClick={() => move(n)}>
                    <td>
                      <button className="row-button">{x.vendor}</button>
                      {x.items.length > 1 && <span className="muted"> ×{x.items.length}</span>}
                    </td>
                    <td className="muted">{when(x.items)}</td>
                    <td className="num">{money(x.items.reduce((s, it) => s + cents(it.amount), 0))}</td>
                    <td className="muted">{x.hint ? describe(x.hint.choice) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length > 300 && <p className="hint">And {shown.length - 300} more.</p>}
        </section>
      )}
    </>
  );
}

function Key({
  k,
  label,
  onClick,
  primary = false,
  disabled = false,
}: {
  k: string;
  label: string;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <button className={`btn${primary ? " primary" : ""}`} onClick={onClick} disabled={disabled}>
      <kbd>{k}</kbd> {label}
    </button>
  );
}
