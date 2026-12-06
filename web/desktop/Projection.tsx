// "Where this is heading": today's savings and investments carried forward, with saving until
// retirement and spending after it. A fan shows the range of outcomes across a couple of
// thousand runs of good and bad market years. The numbers you type are saved by split-insights
// in desktop-data/projection.json.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FIRST_YEAR, LAST_YEAR } from "./history";
import {
  historyAverage,
  odds,
  project,
  GUARDRAILS,
  RUNS,
  sustainableSpend,
  whatIf,
  type Change,
  type Plan,
  type Projection,
  type WhatIf as WhatIfResult,
} from "./projection";
import { money, moneyCompact, moneyRound, parseMoney } from "./format";
import WhatMatters from "./WhatMatters";

const OLD_KEY = "insights-projection"; // where the first version kept them, in the browser
const HEIGHT = 260;
const PAD = { top: 16, right: 12, bottom: 28, left: 56 };

type Key =
  | "age"
  | "retireAge"
  | "endAge"
  | "save"
  | "spend"
  | "other"
  | "otherAge"
  | "stockShare"
  | "stockLater"
  | "stockReturn"
  | "stockSwing"
  | "cashReturn"
  | "tax"
  | "pretax"
  | "market"
  | "historyCut"
  | "flex";
type Inputs = Record<Key, string>;

const num = (s: string | undefined) => {
  const n = Number((s ?? "").replace(/[$,%\s]/g, ""));
  return s !== undefined && s.trim() !== "" && Number.isFinite(n) ? n : null;
};
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export default function Projection({
  start,
  stockShare,
  pretaxShare,
  saveMonthly,
  spendMonthly,
  saved,
  onSave,
}: {
  /** Cash, investments and retirement now, less debts other than a mortgage, in cents. */
  start: number;
  /** The share of `start` in investment and retirement accounts now. */
  stockShare: number;
  /** The share of `start` in retirement accounts now. */
  pretaxShare: number;
  /** What you've kept each month on average, from your transactions; null without income. */
  saveMonthly: number | null;
  /** What you've spent each month on average, from your transactions. */
  spendMonthly: number;
  /** The numbers typed here before, as saved by split-insights. */
  saved: Partial<Inputs>;
  onSave: (typed: Partial<Inputs>) => Promise<void>;
}) {
  // Defaults come from your accounts and transactions; anything you type replaces them.
  const now = Math.round(stockShare * 100);
  const defaults: Inputs = {
    age: "",
    retireAge: "65",
    endAge: "95",
    save: saveMonthly !== null ? String(Math.max(0, Math.round(saveMonthly / 100))) : "",
    spend: String(Math.round(spendMonthly / 100)),
    other: "0",
    otherAge: "67",
    stockShare: String(now),
    stockLater: String(Math.min(now, 60)),
    stockReturn: "5",
    stockSwing: "17",
    cashReturn: "0.5",
    market: "history",
    historyCut: "2",
    tax: "12",
    pretax: String(Math.round(pretaxShare * 100)),
    flex: "fixed",
  };
  const [typed, setTyped] = useState<Partial<Inputs>>(() => {
    if (Object.keys(saved).length) return saved;
    // Numbers from before they were saved with the page: bring them over once.
    try {
      const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? "{}");
      return old && typeof old === "object" ? old : {};
    } catch {
      return {};
    }
  });
  const [saveError, setSaveError] = useState<string | null>(null);
  const first = useRef(true);
  // Saved a moment after you stop typing.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      // Nothing new to save yet, unless numbers came over from the browser.
      if (Object.keys(saved).length || !Object.keys(typed).length) return;
    }
    const t = setTimeout(() => {
      onSave(typed).then(
        () => {
          setSaveError(null);
          try {
            localStorage.removeItem(OLD_KEY);
          } catch {
            /* fine */
          }
        },
        (e: Error) => setSaveError(e.message),
      );
    }, 600);
    return () => clearTimeout(t);
  }, [JSON.stringify(typed)]); // eslint-disable-line react-hooks/exhaustive-deps

  const v: Inputs = { ...defaults, ...typed };
  const set = (k: Key, value: string) => setTyped({ ...typed, [k]: value });
  const reset = () => setTyped(v.age ? { age: v.age } : {});

  const age = num(v.age);
  const plan: Plan | null =
    age !== null && age >= 16 && age < 100
      ? (() => {
          const retireAge = Math.max(age, num(v.retireAge) ?? 65);
          return {
            age: Math.round(age),
            retireAge: Math.round(retireAge),
            endAge: Math.round(Math.min(110, Math.max(retireAge + 1, num(v.endAge) ?? 95))),
            start,
            stockShare: clamp01((num(v.stockShare) ?? 80) / 100),
            stockLater: clamp01((num(v.stockLater) ?? 60) / 100),
            taxRate: clamp01((num(v.tax) ?? 0) / 100),
            pretaxShare: clamp01((num(v.pretax) ?? 0) / 100),
            saveMonthly: (num(v.save) ?? 0) * 100,
            spendMonthly: Math.max(0, (num(v.spend) ?? 0) * 100),
            otherIncomeMonthly: Math.max(0, (num(v.other) ?? 0) * 100),
            otherIncomeAge: num(v.otherAge) ?? 67,
            market: v.market === "smooth" ? ("smooth" as const) : ("history" as const),
            historyCut: (num(v.historyCut) ?? 0) / 100,
            stockReturn: (num(v.stockReturn) ?? 5) / 100,
            stockSwing: Math.max(0, (num(v.stockSwing) ?? 17) / 100),
            cashReturn: (num(v.cashReturn) ?? 0.5) / 100,
            guardrails: v.flex === "guardrails",
          };
        })()
      : null;
  const key = JSON.stringify(plan);
  const result = useMemo(() => (plan ? project(plan) : null), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const canSpend = useMemo(() => (plan ? sustainableSpend(plan) : null), [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const field = (k: Key, label: string, unit: "$" | "%" | "", hint?: string) => (
    <label className="proj-field" key={k}>
      <span>{label}</span>
      <span className={`proj-input${unit ? ` unit-${unit === "$" ? "money" : "pct"}` : ""}`}>
        <input
          id={`proj-${k}`}
          inputMode="decimal"
          value={v[k]}
          placeholder={k === "age" ? "e.g. 38" : undefined}
          onChange={(e) => set(k, e.target.value)}
        />
      </span>
      {hint && <small>{hint}</small>}
    </label>
  );

  const at = (a: number) => (result ? result.ages.indexOf(a) : -1);
  const r = plan && result ? at(plan.retireAge) : -1;
  const last = result ? result.ages.length - 1 : -1;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Where this is heading</h2>
        <span className="muted">in today&apos;s dollars · an estimate from your assumptions, not advice</span>
      </div>

      <div className="proj-inputs">
        <div className="proj-col">
          <fieldset>
            <legend>You</legend>
            {field("age", "Your age", "")}
            {field("retireAge", "Retire at", "")}
            {field("endAge", "Make it last to", "")}
          </fieldset>
          <fieldset>
            <legend>Tax in retirement</legend>
            {field("tax", "Income tax on withdrawals", "%", "roughly your average rate, not your top bracket")}
            {field(
              "pretax",
              "Savings in pre-tax accounts",
              "%",
              "401k and traditional IRA; starts at your retirement share",
            )}
          </fieldset>
        </div>
        <fieldset>
          <legend>Money</legend>
          {field(
            "save",
            "Save a month until then",
            "$",
            saveMonthly !== null ? "starts at what you kept a month this past year" : undefined,
          )}
          {field("spend", "Spend a month in retirement", "$", "starts at what you spend a month now")}
          <label className="proj-field stack">
            <span>In retirement</span>
            <select id="proj-flex" value={v.flex} onChange={(e) => set("flex", e.target.value)}>
              <option value="fixed">Spend the same every year</option>
              <option value="guardrails">Spend less after bad years, more after good</option>
            </select>
            <small>
              {v.flex === "guardrails"
                ? `a tenth less when savings fall well behind, a tenth more when they get well ahead; between ${GUARDRAILS.floor * 100}% and ${GUARDRAILS.cap * 100}% of the amount above`
                : "the amount above, whatever the markets do"}
            </small>
          </label>
          {field("other", "Social Security or pension a month", "$", "your estimate at ssa.gov")}
          {field("otherAge", "…starting at", "")}
        </fieldset>
        <fieldset>
          <legend>Markets, after inflation</legend>
          {field("stockShare", "In stocks now", "%", "starts at your investment and retirement share")}
          {field("stockLater", "In stocks from retirement", "%", "moving there a little each year")}
          <label className="proj-field wide">
            <span>Market years</span>
            <select id="proj-market" value={v.market} onChange={(e) => set("market", e.target.value)}>
              <option value="history">Replay history</option>
              <option value="smooth">Smooth guesses</option>
            </select>
            <small>
              {v.market === "smooth"
                ? "each year drawn from a bell curve around the return below"
                : `real US years from ${FIRST_YEAR} to ${LAST_YEAR}, in stretches of about 8 years, so long slumps come through too`}
            </small>
          </label>
          {v.market === "smooth" ? (
            <>
              {field("stockReturn", "Stocks return a year", "%")}
              {field("stockSwing", "…swinging by about", "%", "a typical year's ups and downs")}
              {field("cashReturn", "Cash and bonds return", "%")}
            </>
          ) : (
            field(
              "historyCut",
              "Expect stocks to do less by",
              "%",
              `a year; they averaged ${(historyAverage() * 100).toFixed(1)}% after inflation, and many forecasts expect less ahead`,
            )
          )}
        </fieldset>
      </div>
      <p className="proj-start muted">
        Starting from {moneyRound(start)}: cash, investments and retirement, less debts other than a mortgage. The home
        isn&apos;t counted, since you live in it.{" "}
        {Object.keys(typed).some((k) => k !== "age") && (
          <button className="link" onClick={reset}>
            Back to the starting numbers
          </button>
        )}
      </p>
      {saveError && <p className="warn">Couldn&apos;t save these numbers: {saveError}</p>}

      {!plan || !result ? (
        <p className="empty">Type your age to see the projection.</p>
      ) : (
        <>
          <p className="proj-lede">
            {r >= 0 && plan.retireAge > plan.age ? (
              <>
                At {plan.retireAge} you&apos;d likely have <b>{moneyRound(result.mid[r])}</b> (8 in 10 outcomes between{" "}
                {moneyRound(result.low[r])} and {moneyRound(result.high[r])}).{" "}
              </>
            ) : null}
            Spending {moneyRound(plan.spendMonthly)} a month after tax
            {plan.guardrails ? " to start, less after bad years and more after good" : ""}, the money lasts to{" "}
            {plan.endAge} in{" "}
            <b title={`${(result.lasts * 100).toFixed(1)}% of ${RUNS.toLocaleString()} futures`}>
              {odds(result.lasts)}
            </b>{" "}
            futures.{" "}
            {result.worstRunsOut !== null ? (
              <>
                In the worst 1 in 10, it runs out at <b>{result.worstRunsOut}</b>.{" "}
              </>
            ) : (
              <>
                Even in the worst 1 in 10, there&apos;s about {moneyRound(result.low[last])} left at {plan.endAge}.{" "}
              </>
            )}
            {result.spendLowest && result.spendLowest.worst < plan.spendMonthly - 1000 && (
              <>
                Spending dips to <b>{moneyRound(result.spendLowest.worst)}</b> a month at its lowest in the worst 1 in
                10
                {result.spendLowest.middle < plan.spendMonthly - 1000
                  ? ` (${moneyRound(result.spendLowest.middle)} in the middle one)`
                  : ", and the middle one never cuts back"}
                .{" "}
              </>
            )}
            {canSpend !== null && (
              <>
                To make it last in 9 of 10, {plan.guardrails ? "start" : "keep"} spending{" "}
                {plan.guardrails ? "at" : "to"} about <b>{moneyRound(canSpend)}</b> a month
                {plan.otherIncomeMonthly > 0
                  ? `, counting ${moneyRound(plan.otherIncomeMonthly)} from age ${plan.otherIncomeAge}`
                  : ""}
                .
              </>
            )}
          </p>
          <FanChart result={result} retireAge={plan.retireAge} />
          <WhatMatters plan={plan} result={result} />
          <WhatIf plan={plan} result={result} canSpend={canSpend} />
        </>
      )}
    </section>
  );
}

function FanChart({ result, retireAge }: { result: Projection; retireAge: number }) {
  const { ages, low, lowMid, mid, highMid, high, examples } = result;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  const [showExamples, setShowExamples] = useState(true);
  // Measured before the first paint, then kept up to date.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.max(320, Math.floor(el.clientWidth)));
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scaled to the middle line and the band at retirement: the luckiest outcomes decades on
  // would otherwise flatten everything else. Anything above is clipped (the tooltip has it all).
  const retireAt = ages.indexOf(retireAge);
  const top = Math.max(1, ...mid, retireAt >= 0 ? high[retireAt] : high[high.length - 1]) * 1.1;
  const clipped = Math.max(...high, ...(showExamples ? examples.flat() : [])) > top;
  const step = niceStep(top);
  const max = Math.ceil(top / step) * step;
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (ages.length > 1 ? (i / (ages.length - 1)) * plotW : 0);
  // Clamped a little above the top, so a line running off the chart doesn't send the path miles away.
  const y = (v: number) => PAD.top + plotH - (Math.min(Math.max(0, v), max * 1.5) / max) * plotH;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const line = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = (upper: number[], lower: number[]) =>
    `${line(upper)}${lower
      .map((v, i) => [i, v] as const)
      .reverse()
      .map(([i, v]) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`)
      .join("")}Z`;
  const ri = ages.indexOf(retireAge);
  const everyAge = plotW / ages.length < 28 ? 10 : 5;
  const thisYear = new Date().getFullYear();
  const tipLeft = hover === null ? 0 : Math.min(Math.max(x(hover), 110), width - 110);

  return (
    <div className="month-chart proj-chart" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`Projected savings by age, from ${ages[0]} to ${ages[ages.length - 1]}`}
        onMouseMove={(e) => {
          const box = ref.current!.getBoundingClientRect();
          const i = Math.round(((e.clientX - box.left - PAD.left) / plotW) * (ages.length - 1));
          setHover(Math.max(0, Math.min(ages.length - 1, i)));
        }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {moneyCompact(t)}
            </text>
          </g>
        ))}
        {ages.map((a, i) =>
          a % everyAge === 0 ? (
            <text key={a} className="axis" x={x(i)} y={HEIGHT - 8} textAnchor="middle">
              {a}
            </text>
          ) : null,
        )}
        <clipPath id="proj-clip">
          <rect x={PAD.left} y={PAD.top} width={plotW} height={plotH} />
        </clipPath>
        <g clipPath="url(#proj-clip)">
          <path className="proj-band" d={area(high, low)} />
          <path className="proj-band inner" d={area(highMid, lowMid)} />
          {showExamples && examples.map((e, i) => <path key={i} className="proj-example" d={line(e)} />)}
          <path className="proj-mid" d={line(mid)} />
        </g>
        {ri > 0 && (
          <g>
            <line className="proj-retire" x1={x(ri)} x2={x(ri)} y1={PAD.top} y2={PAD.top + plotH} />
            <text className="axis" x={x(ri) + 6} y={PAD.top + 10}>
              retire at {retireAge}
            </text>
          </g>
        )}
        <line className="baseline" x1={PAD.left} x2={width - PAD.right} y1={y(0)} y2={y(0)} />
        {hover !== null && (
          <g>
            <line className="proj-cross" x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} />
            <circle className="proj-dot" cx={x(hover)} cy={y(mid[hover])} r={4} />
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tooltip" style={{ left: tipLeft, top: 4 }} role="status">
          <div className="tip-title">
            Age {ages[hover]} · {thisYear + hover}
          </div>
          <div className="tip-row">
            Middle <b>{money(mid[hover])}</b>
          </div>
          <div className="tip-row">
            Half between{" "}
            <b>
              {moneyCompact(lowMid[hover])}–{moneyCompact(highMid[hover])}
            </b>
          </div>
          <div className="tip-row">
            8 in 10 between{" "}
            <b>
              {moneyCompact(low[hover])}–{moneyCompact(high[hover])}
            </b>
          </div>
        </div>
      )}
      <div className="proj-key muted">
        <span>
          <span className="swatch proj-line" /> middle outcome
        </span>
        <span>
          <span className="swatch proj inner" /> half of futures
        </span>
        <span>
          <span className="swatch proj" /> 8 in 10
        </span>
        <label className="check-row small">
          <input
            id="proj-examples"
            type="checkbox"
            checked={showExamples}
            onChange={(e) => setShowExamples(e.target.checked)}
          />
          <span className="swatch proj-example" /> {examples.length} single futures
        </label>
      </div>
      <p className="proj-note muted">
        No single future follows the bands: each one zigzags, as the thin lines show.{" "}
        {clipped ? "The top of the chart is cut off later on; hover for the numbers. " : ""}Every figure here comes from{" "}
        {RUNS.toLocaleString()} simulated futures, each with its own run of market years (a Monte Carlo simulation).
        They vary the markets only: not how long you live, or how your saving and spending turn out.
      </p>
    </div>
  );
}

/** A round step for about four gridlines. */
function niceStep(max: number): number {
  const raw = Math.max(max, 100) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

/** "a year", "5 months", "1.5 years": how much later, in words. */
function later(years: number): string {
  const months = Math.round(years * 12);
  if (months < 1) return "less than a month";
  if (months < 24) return `${months} month${months === 1 ? "" : "s"}`;
  return `${Math.round(years * 2) / 2} years`;
}

/**
 * What a big purchase or a new monthly cost does to the plan: less at retirement, the odds,
 * and what it takes to make up for it (spend less later, or retire later).
 */
function WhatIf({ plan, result, canSpend }: { plan: Plan; result: Projection; canSpend: number | null }) {
  const [how, setHow] = useState<"once" | "monthly">("once");
  const [amount, setAmount] = useState("");
  const [years, setYears] = useState("");
  const cents = Math.max(0, parseMoney(amount) ?? 0);
  const yearsN = years.trim() ? Math.max(1, Math.round(Number(years) || 0)) : null;
  const change: Change | null =
    cents > 0 ? (how === "once" ? { once: cents } : { monthly: cents, years: yearsN }) : null;

  // Worked out a moment after typing stops: it runs the projection a few dozen times.
  const key = JSON.stringify([plan, change]);
  const [shown, setShown] = useState<{ key: string; w: WhatIfResult } | null>(null);
  useEffect(() => {
    if (!change) return;
    const t = setTimeout(() => setShown({ key, w: whatIf(plan, change, result, canSpend ?? undefined) }), 350);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const w = change && shown?.key === key ? shown.w : null;

  const retiring = plan.retireAge > plan.age;
  const what =
    how === "once"
      ? `Spending ${moneyRound(cents)} now`
      : `Spending ${moneyRound(cents)} a month ${yearsN ? `for ${yearsN} year${yearsN === 1 ? "" : "s"}` : "from now on"}`;

  return (
    <div className="whatif">
      <form className="whatif-form" onSubmit={(e) => e.preventDefault()}>
        <strong>What if I spend</strong>
        <span className="proj-input unit-money">
          <input
            id="whatif-amount"
            inputMode="decimal"
            value={amount}
            placeholder="40000"
            onChange={(e) => setAmount(e.target.value)}
            aria-label="Amount"
          />
        </span>
        <select value={how} onChange={(e) => setHow(e.target.value as "once" | "monthly")} aria-label="How often">
          <option value="once">once, now</option>
          <option value="monthly">a month</option>
        </select>
        {how === "monthly" && (
          <select value={years} onChange={(e) => setYears(e.target.value)} aria-label="For how long">
            <option value="">from now on</option>
            {[1, 2, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 30].map((n) => (
              <option key={n} value={String(n)}>
                for {n} year{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
        )}
        <span className="muted small">like a car, a trip, or more rent</span>
      </form>
      {change && !w && <p className="muted">Working it out…</p>}
      {w && (
        <p className="whatif-result">
          {what}
          {retiring ? (
            <>
              : at {plan.retireAge} you&apos;d likely have{" "}
              <b>{moneyRound(w.atRetirement[0] - w.atRetirement[1])} less</b> ({moneyRound(w.atRetirement[1])} instead
              of {moneyRound(w.atRetirement[0])}).
            </>
          ) : (
            "."
          )}{" "}
          {odds(w.lasts[1]) === odds(w.lasts[0])
            ? `The money still lasts in ${odds(w.lasts[1])} futures.`
            : `The money lasts in ${odds(w.lasts[1])} futures instead of ${odds(w.lasts[0])}.`}{" "}
          {w.canSpend[0] - w.canSpend[1] >= 1000 ? (
            <>
              To keep the same 9 in 10 odds, you&apos;d spend{" "}
              <b>{moneyRound(w.canSpend[0] - w.canSpend[1])} a month less</b> in retirement ({moneyRound(w.canSpend[1])}{" "}
              instead of {moneyRound(w.canSpend[0])})
              {retiring && w.retireLater !== null && w.retireLater > 0 ? (
                <>
                  , or retire about <b>{later(w.retireLater)} later</b>
                </>
              ) : retiring && w.retireLater === null ? (
                ", and retiring up to 10 years later wouldn't make it up"
              ) : null}
              .
            </>
          ) : (
            "It barely changes what you could spend in retirement."
          )}
        </p>
      )}
    </div>
  );
}
