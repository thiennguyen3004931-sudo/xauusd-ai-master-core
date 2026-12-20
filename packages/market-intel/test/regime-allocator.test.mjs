import { test } from "node:test";
import assert from "node:assert/strict";
import { regimeAllocation, ALLOCATOR_RULE } from "../src/regime-allocator.mjs";
import { weeklyInsight } from "../src/brain-insight.mjs";

const SPLIT = Date.UTC(2026, 0, 1);
const DAY = 86_400_000;

// n trades for one cell, win/loss pattern gives the wanted PF: wins of `win` USD, losses of 10 USD.
function cell({ strategy, regime, n, winRate, win = 10, before = true, start = 0 }) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const openedAt = (before ? SPLIT - 400 * DAY : SPLIT + DAY) + (start + i) * DAY / 4;
    const isWin = (i % 10) < Math.round(winRate * 10);
    out.push({ id: `${strategy}-${regime}-${before}-${i}`, strategy, libraryState: regime, openedAt, netPnl: isWin ? win : -10, r: isWin ? win / 10 : -1 });
  }
  return out;
}

test("rule constants are the pre-registered thresholds", () => {
  assert.equal(ALLOCATOR_RULE.minTradesPerHalf, 30);
  assert.equal(ALLOCATOR_RULE.pauseBelowProfitFactor, 0.9);
});

test("a cell losing in both halves with enough trades is suggested for pause", () => {
  const trades = [
    ...cell({ strategy: "TREND", regime: "TRANSITION", n: 40, winRate: 0.4 }), // PF 0.67
    ...cell({ strategy: "TREND", regime: "TRANSITION", n: 40, winRate: 0.4, before: false }),
  ];
  const r = regimeAllocation({ trades, splitAt: SPLIT });
  const c = r.cells.find((x) => x.strategyId === "TREND" && x.regime === "TRANSITION");
  assert.equal(c.verdict, "PAUSE_SUGGESTED");
  assert.equal(c.inSample.trades, 40);
  assert.equal(c.outOfSample.trades, 40);
  assert.ok(c.inSample.profitFactor < 0.9 && c.outOfSample.profitFactor < 0.9);
  assert.equal(r.suggestions.length, 1);
  assert.equal(r.suggestions[0].riskDirection, "REDUCE");
});

test("a cell good before and bad after is not paused (inconsistent) — KEEP", () => {
  const trades = [
    ...cell({ strategy: "TREND", regime: "SIDEWAY", n: 40, winRate: 0.6 }),
    ...cell({ strategy: "TREND", regime: "SIDEWAY", n: 40, winRate: 0.4, before: false }),
  ];
  const c = regimeAllocation({ trades, splitAt: SPLIT }).cells[0];
  assert.equal(c.verdict, "KEEP");
});

test("too few trades in either half gives INSUFFICIENT, never a pause", () => {
  const trades = [
    ...cell({ strategy: "SIDEWAY", regime: "SIDEWAY", n: 60, winRate: 0.2 }),
    ...cell({ strategy: "SIDEWAY", regime: "SIDEWAY", n: 10, winRate: 0.2, before: false }),
  ];
  const c = regimeAllocation({ trades, splitAt: SPLIT }).cells[0];
  assert.equal(c.verdict, "INSUFFICIENT");
});

test("the allocator never suggests adding risk, even for a strongly winning cell", () => {
  const trades = [
    ...cell({ strategy: "TREND", regime: "DOWNTREND", n: 50, winRate: 0.7, win: 20 }),
    ...cell({ strategy: "TREND", regime: "DOWNTREND", n: 50, winRate: 0.7, win: 20, before: false }),
  ];
  const r = regimeAllocation({ trades, splitAt: SPLIT });
  assert.equal(r.cells[0].verdict, "KEEP");
  assert.ok(r.suggestions.every((s) => s.riskDirection === "REDUCE"));
  assert.match(r.note, /không tăng rủi ro/);
});

test("unknown regime and non-runtime strategies are ignored", () => {
  const trades = [
    ...cell({ strategy: "TREND", regime: null, n: 80, winRate: 0.1 }),
    ...cell({ strategy: "N10_DONCHIAN_ATR", regime: "UPTREND", n: 80, winRate: 0.1 }),
  ];
  const r = regimeAllocation({ trades, splitAt: SPLIT });
  assert.equal(r.cells.length, 0);
});

test("requires a split date", () => {
  assert.throws(() => regimeAllocation({ trades: [] }), /splitAt/);
});

test("weekly insight shows the regime section and a pause proposal from the allocation", () => {
  const trades = [
    ...cell({ strategy: "TREND", regime: "TRANSITION", n: 40, winRate: 0.4 }),
    ...cell({ strategy: "TREND", regime: "TRANSITION", n: 40, winRate: 0.4, before: false }),
  ];
  const allocation = regimeAllocation({ trades, splitAt: SPLIT });
  const r = weeklyInsight({ health: { strategies: [] }, lab: [], allocation, now: SPLIT });
  const sec = r.sections.find((s) => s.title === "Phân bổ theo regime");
  assert.ok(sec);
  assert.ok(sec.lines.some((l) => l.includes("TREND") && l.includes("TRANSITION")));
  const p = r.proposals.find((x) => x.kind === "PAUSE_IN_REGIME");
  assert.ok(p);
  assert.equal(p.strategyId, "TREND");
  assert.equal(p.regime, "TRANSITION");
  assert.doesNotMatch(r.text, /\banh\b/);
});

test("weekly insight without allocation keeps the old sections", () => {
  const r = weeklyInsight({ health: { strategies: [] }, lab: [], now: SPLIT });
  assert.equal(r.sections.find((s) => s.title === "Phân bổ theo regime"), undefined);
});
