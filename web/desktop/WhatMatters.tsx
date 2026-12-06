// "What matters most", under the projection: the earliest you could retire, what's enough, and
// which levers move the plan most, all keeping the same 9 in 10 odds the page uses elsewhere.
// It runs the projection a few hundred times, so it's worked out in steps a moment after typing
// stops, each step shown as it's ready.

import { useEffect, useState } from "react";
import {
  coastNumber,
  earliestRetirement,
  enoughAtRetirement,
  levers,
  oddsGrid,
  sustainableSpend,
  type Lever,
  type Plan,
  type Projection,
} from "./projection";
import { moneyCompact, moneyRound } from "./format";

const TARGET = 0.9;

interface Worked {
  key: string;
  earliest?: number | null;
  enough?: number;
  coast?: number;
  levers?: Lever[];
  grid?: { ages: number[]; spends: number[]; odds: number[][] };
}

/** Retirement ages around the plan's (three each side), not before today or past the end. */
function gridAges(p: Plan): number[] {
  return [-3, -2, -1, 0, 1, 2, 3].map((d) => p.retireAge + d).filter((a) => a >= p.age && a < p.endAge);
}

/**
 * Monthly spending, most first: from a little under the lesser of what you plan and what would
 * last in 9 of 10, to a little over the greater, so where it stops lasting is always in view.
 * Your own spending is one of the rows.
 */
export function gridSpends(spend: number, safe: number): number[] {
  const lo = Math.max(100_00, Math.min(spend, safe) * 0.8);
  const hi = Math.max(lo + 700_00, Math.max(spend, safe) * 1.2);
  const step = Math.max(100_00, Math.round((hi - lo) / 6 / 100_00) * 100_00);
  const rows = Array.from({ length: 7 }, (_, i) => Math.round((lo + i * step) / 100_00) * 100_00);
  // Swap the nearest row for your own spending.
  const near = rows.reduce((b, r, i) => (Math.abs(r - spend) < Math.abs(rows[b] - spend) ? i : b), 0);
  rows[near] = spend;
  return [...new Set(rows)].sort((x, y) => y - x);
}

/** "9 in 10", "19 in 20": short, and no more exact than a simulation deserves. */
export function shortOdds(share: number): string {
  if (share >= 0.995) return "99+ in 100";
  if (share >= 0.945) return "19 in 20";
  if (share < 0.05) return "< 1 in 20";
  // Below the target, round down: a cell that doesn't make 9 in 10 never says it does.
  return `${share < TARGET ? Math.floor(share * 10) : Math.round(share * 10)} in 10`;
}

const signedMoney = (cents: number) => (cents >= 0 ? "+" : "−") + moneyRound(Math.abs(cents));

export default function WhatMatters({ plan, result }: { plan: Plan; result: Projection }) {
  const key = JSON.stringify(plan);
  const [w, setW] = useState<Worked | null>(null);

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    let acc: Worked = { key };
    const step = (delay: number, run: () => Partial<Worked>, next?: () => void) =>
      timers.push(
        setTimeout(() => {
          acc = { ...acc, ...run() };
          setW(acc);
          next?.();
        }, delay),
      );
    step(
      400,
      () => ({
        earliest: earliestRetirement(plan, TARGET),
        enough: enoughAtRetirement(plan, TARGET),
        coast: plan.retireAge > plan.age ? coastNumber(plan, TARGET) : undefined,
      }),
      () =>
        step(
          0,
          () => ({ levers: levers(plan, undefined, 500) }),
          () =>
            step(0, () => {
              const ages = gridAges(plan);
              const spends = gridSpends(plan.spendMonthly, sustainableSpend(plan, TARGET, 500));
              return { grid: { ages, spends, odds: oddsGrid(plan, ages, spends) } };
            }),
        ),
    );
    return () => timers.forEach(clearTimeout);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = w?.key === key ? w : null;
  const retiring = plan.retireAge > plan.age;
  // The age the middle outcome first reaches "enough".
  const reaches =
    shown?.enough !== undefined
      ? result.ages.find((a, i) => result.mid[i] >= shown.enough! && a >= plan.age)
      : undefined;

  return (
    <div className="matters">
      <div className="panel-head">
        <h3>What matters most</h3>
        <span className="muted">all keeping the money lasting in 9 of 10 futures</span>
      </div>

      {!shown ? (
        <p className="muted">Working it out…</p>
      ) : (
        <dl className="milestones">
          {shown.earliest !== undefined && (
            <div>
              <dt>Earliest you could retire</dt>
              <dd>
                {shown.earliest === null ? (
                  <span className="muted">not before {plan.endAge} at this spending</span>
                ) : (
                  <>
                    <b>{shown.earliest}</b>
                    <span className="muted">
                      {shown.earliest < plan.retireAge
                        ? ` · ${plan.retireAge - shown.earliest} years before your plan`
                        : shown.earliest > plan.retireAge
                          ? ` · ${shown.earliest - plan.retireAge} years after your plan`
                          : " · your plan"}
                    </span>
                  </>
                )}
              </dd>
            </div>
          )}
          {shown.enough !== undefined && (
            <div>
              <dt>Enough to retire at {plan.retireAge}</dt>
              <dd>
                <b>{moneyRound(shown.enough)}</b>
                <span className="muted">
                  {shown.enough === 0
                    ? " · your other income covers the spending"
                    : reaches === undefined
                      ? " · the middle outcome doesn't get there"
                      : reaches <= plan.age
                        ? " · you have it now"
                        : ` · the middle outcome gets there at ${reaches}`}
                </span>
              </dd>
            </div>
          )}
          {retiring && shown.coast !== undefined && (
            <div>
              <dt>Enough to stop saving today</dt>
              <dd>
                <b>{moneyRound(shown.coast)}</b>
                <span className="muted">
                  {plan.start >= shown.coast
                    ? " · you're past it: you could stop saving and still retire on time"
                    : ` · ${moneyRound(shown.coast - plan.start)} to go`}
                </span>
              </dd>
            </div>
          )}
        </dl>
      )}

      {shown?.levers && <Tornado levers={shown.levers} />}
      {shown?.grid && <OddsGrid plan={plan} {...shown.grid} />}
    </div>
  );
}

/** Each lever as a bar each way from today's plan, biggest swing on top. */
function Tornado({ levers: ls }: { levers: Lever[] }) {
  const max = Math.max(1, ...ls.flatMap((l) => [Math.abs(l.worse.change), Math.abs(l.better.change)]));
  const width = (c: number) => `${(Math.abs(c) / max) * 100}%`;
  return (
    <div className="tornado-wrap">
      <h4>
        What you could spend a month in retirement, if…
        <span className="muted"> biggest difference first</span>
      </h4>
      <div className="tornado" role="table" aria-label="How much each change moves what you could spend a month">
        {ls.map((l) => (
          <div key={l.id} className="tornado-row" role="row">
            <span className="tornado-text left" role="cell">
              {l.worse.text}
            </span>
            <span
              className="tornado-half left"
              role="cell"
              title={`${l.worse.text}: ${signedMoney(l.worse.change)} a month`}
            >
              {l.worse.change < 0 && <span className="tornado-bar loss" style={{ width: width(l.worse.change) }} />}
              <span className="tornado-figure">
                {Math.abs(l.worse.change) >= 1000 ? signedMoney(l.worse.change) : "–"}
              </span>
            </span>
            <span
              className="tornado-half right"
              role="cell"
              title={`${l.better.text}: ${signedMoney(l.better.change)} a month`}
            >
              {l.better.change > 0 && <span className="tornado-bar gain" style={{ width: width(l.better.change) }} />}
              <span className="tornado-figure">
                {Math.abs(l.better.change) >= 1000 ? signedMoney(l.better.change) : "–"}
              </span>
            </span>
            <span className="tornado-text right" role="cell">
              {l.better.text}
            </span>
          </div>
        ))}
      </div>
      <p className="muted small">
        Each change on its own, everything else as you typed it. The middle line is your plan as it is.
      </p>
    </div>
  );
}

/** The odds the money lasts for nearby retirement ages and spending, the plan's own cell outlined. */
function OddsGrid({ plan, ages, spends, odds }: { plan: Plan; ages: number[]; spends: number[]; odds: number[][] }) {
  // Blue where it lasts in 9 of 10 or more, deeper the surer; red below, deeper the less likely.
  const shade = (s: number) =>
    s >= TARGET
      ? `color-mix(in srgb, var(--less) ${Math.round(18 + ((s - TARGET) / (1 - TARGET)) * 40)}%, var(--panel))`
      : `color-mix(in srgb, var(--more) ${Math.round(14 + Math.min(1, (TARGET - s) / 0.4) * 44)}%, var(--panel))`;
  return (
    <div className="odds-wrap">
      <h4>
        How often the money lasts to {plan.endAge}
        <span className="muted"> by when you retire and what you spend</span>
      </h4>
      <div className="scroll-x">
        <table className="grid-table odds-grid">
          <thead>
            <tr>
              <th scope="col">Spend a month</th>
              {ages.map((a) => (
                <th key={a} scope="col" className={`num${a === plan.retireAge ? " on" : ""}`}>
                  Retire at {a}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {spends.map((s, r) => (
              <tr key={s}>
                <th scope="row" className={`num${s === plan.spendMonthly ? " on" : ""}`}>
                  {moneyCompact(s)}
                </th>
                {ages.map((a, c) => {
                  const share = odds[r][c];
                  const mine = a === plan.retireAge && s === plan.spendMonthly;
                  return (
                    <td
                      key={a}
                      className={`num${share >= TARGET ? " ok" : ""}${mine ? " mine" : ""}`}
                      style={{ background: shade(share) }}
                      title={`Retire at ${a}, spend ${moneyRound(s)} a month: lasts in ${shortOdds(share)} futures`}
                    >
                      {shortOdds(share)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Blue and bold where it lasts in 9 of 10 or more, red where it doesn&apos;t; the outlined cell is your plan.
        Fewer futures than the chart above, so a cell can differ from it a little.
      </p>
    </div>
  );
}
