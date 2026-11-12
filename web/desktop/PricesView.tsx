// What things cost: your own inflation. The places you go regularly, what a visit takes now
// against the same months a year before, by category and by merchant.

import { useMemo } from "react";
import { priceChanges, type Filters, type PriceChange, type Txn } from "./analytics";
import Lede, { Fig } from "./Lede";
import { categoryLabel, moneyRound, rangeLabel } from "./format";

const pct = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(1)}%`;

export default function PricesView({
  txns,
  income,
  onOpen,
}: {
  txns: Txn[];
  income: string;
  onOpen: (patch: Partial<Filters>) => void;
}) {
  const p = useMemo(() => priceChanges(txns, income), [txns, income]);
  if (!p)
    return (
      <p className="empty">
        Not enough history yet: this needs the same places in two stretches of three months at least six months apart.
      </p>
    );

  const then = rangeLabel(p.earlier[0], p.earlier[1]);
  const now = rangeLabel(p.recent[0], p.recent[1]);
  const counted = p.merchants.filter((m) => !m.outlier);
  const outliers = p.merchants.filter((m) => m.outlier);
  const yearly = p.overall !== null && p.gap !== 12 ? (1 + p.overall) ** (12 / p.gap) - 1 : null;
  const widest = Math.max(
    0.01,
    ...p.categories.map((c) => Math.abs(c.change)),
    ...counted.map((m) => Math.abs(m.change)),
  );

  return (
    <>
      <Lede
        eyebrow={`What things cost · ${now} against ${then}`}
        stats={[
          `${counted.length} regular place${counted.length === 1 ? "" : "s"}`,
          `${Math.round(p.covered * 100)}% of your spending lately`,
          yearly !== null && `about ${pct(yearly)} a year`,
          outliers.length > 0 && `${outliers.length} left out (changed too much to be prices)`,
        ]}
      >
        {p.overall === null ? (
          "None of the places you went then had enough visits now to compare."
        ) : (
          <>
            The places you go regularly take{" "}
            <Fig>{p.overall >= 0 ? `${pct(p.overall)} more` : `${pct(-p.overall).slice(1)} less`}</Fig> a visit than
            they did {p.gap === 12 ? "a year before" : `${p.gap} months before`}.
          </>
        )}
      </Lede>

      <section className="panel">
        <div className="panel-head">
          <h2>By category</h2>
          <span className="muted">each place counts by what you spent there before</span>
          <div className="legend">
            <span>
              <span className="swatch more" />
              costs more
            </span>
            <span>
              <span className="swatch less" />
              costs less
            </span>
          </div>
        </div>
        <table className="grid-table movers">
          <thead>
            <tr>
              <th>Category</th>
              <th className="num">Places</th>
              <th className="num">Spent then</th>
              <th className="div-col" aria-label="Change" />
              <th className="num">Per visit</th>
            </tr>
          </thead>
          <tbody>
            {p.categories.map((c) => (
              <tr key={c.category} className="clickable" onClick={() => onOpen({ category: c.category })}>
                <td>
                  <button className="row-button">{categoryLabel(c.category)}</button>
                </td>
                <td className="num muted">{c.merchants}</td>
                <td className="num muted">{moneyRound(c.weight)}</td>
                <td className="div-col">
                  <Bar change={c.change} widest={widest} />
                </td>
                <td className="num">{pct(c.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>By place</h2>
          <span className="muted">
            the usual amount a visit, {then} and {now}
          </span>
        </div>
        <PlaceTable rows={counted} widest={widest} onOpen={onOpen} />
        {outliers.length > 0 && (
          <>
            <h3 className="sub-head">Left out</h3>
            <p className="hint">
              These changed by more than double or half, which is more likely what you buy there than its prices.
            </p>
            <PlaceTable rows={outliers} widest={widest} onOpen={onOpen} bars={false} />
          </>
        )}
        <p className="hint">
          It compares the usual (median) amount a visit, so it mixes prices with what you buy: a bigger shop counts as a
          price rise. Places count with at least two visits in each stretch. Monthly bills and subscriptions are the
          closest to real prices.
        </p>
      </section>
    </>
  );
}

function Bar({ change, widest }: { change: number; widest: number }) {
  const share = Math.min(50, (Math.abs(change) / widest) * 50);
  return (
    <span className="div-track">
      <span
        className={`div-bar ${change >= 0 ? "more" : "less"}`}
        style={change >= 0 ? { left: "50%", width: `${share}%` } : { right: "50%", width: `${share}%` }}
      />
    </span>
  );
}

function PlaceTable({
  rows,
  widest,
  onOpen,
  bars = true,
}: {
  rows: PriceChange[];
  widest: number;
  onOpen: (patch: Partial<Filters>) => void;
  bars?: boolean;
}) {
  if (!rows.length) return <p className="empty">Nothing here.</p>;
  return (
    <table className="grid-table movers">
      <thead>
        <tr>
          <th>Place</th>
          <th className="num">Then</th>
          <th className="num">Now</th>
          <th className="num">Visits</th>
          {bars && <th className="div-col" aria-label="Change" />}
          <th className="num">Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => (
          <tr key={m.merchant} className="clickable" onClick={() => onOpen({ merchant: m.merchant })}>
            <td>
              <button className="row-button">{m.merchant}</button>
              <span className="cell-sub">{categoryLabel(m.category)}</span>
            </td>
            <td className="num muted">{moneyRound(m.before)}</td>
            <td className="num">{moneyRound(m.after)}</td>
            <td className="num muted">
              {m.visits[0]} → {m.visits[1]}
            </td>
            {bars && (
              <td className="div-col">
                <Bar change={m.change} widest={widest} />
              </td>
            )}
            <td className="num">
              {m.change > 0.0005 ? "▲ " : m.change < -0.0005 ? "▼ " : ""}
              {pct(m.change)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
