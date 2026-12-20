// Brain P3: per-strategy health report against each strategy's backtest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tradeR, expectationFromTrades, strategyHealthReport, DEFAULT_STOP_PRICE } from "../src/brain-health.mjs";

const DAY = 86_400_000;
const series = (strategy, rs, extra = {}) => rs.map((r, i) => ({ id: `${strategy}-${i}`, strategy, openedAt: i * DAY, r, netPnl: r * 96, side: i % 2 ? "BUY" : "SELL", productionRegime: "TRENDING", ...extra }));

test("tradeR prefers the trade's own R, else derives it from USD, volume and the default stop", () => {
  assert.equal(tradeR({ r: -1, netPnl: 5, volume: 0.12 }), -1);
  assert.equal(DEFAULT_STOP_PRICE, 8);
  assert.equal(tradeR({ netPnl: -96, volume: 0.12 }), -1);
  assert.equal(tradeR({ netPnl: 48, volume: 0.12 }, { stopPrice: 4 }), 1);
  assert.equal(tradeR({ netPnl: 10 }), null);
});

test("expectation is backtest avg R and worst drawdown in R", () => {
  const e = expectationFromTrades(series("TREND", [1, -1, -1, -1, 2]));
  assert.equal(e.avgR, 0);
  assert.equal(e.maxDrawdownR, 3);
  assert.equal(expectationFromTrades([]), null);
});

test("report: one entry per declared strategy; a weak live TREND gets a risk-reducing action only", () => {
  const backtest = series("TREND", [...Array(8).fill(-1), ...Array.from({ length: 200 }, (_, i) => (i % 2 ? 1.3 : -1))]);
  const live = series("TREND", Array.from({ length: 40 }, (_, i) => (i % 3 === 0 ? 1 : -0.7)), { r: undefined, volume: 0.12 });
  for (const t of live) delete t.r;
  const rep = strategyHealthReport({ trades: live, backtestTrades: backtest, now: 1 });
  assert.equal(rep.applyTo, "NEW_POSITIONS_ONLY");
  const trend = rep.strategies.find((s) => s.strategyId === "TREND");
  assert.equal(trend.health.status, "DEGRADED");
  assert.equal(trend.action.action, "REDUCE_RISK");
  assert.ok(trend.action.lotAfter < trend.action.lotBefore);
  assert.equal(trend.noEdge, false);
  assert.equal(trend.byRegime[0].key, "TRENDING");
  const side = rep.strategies.find((s) => s.strategyId === "SIDEWAY");
  assert.equal(side.health.status, "INSUFFICIENT");
  assert.equal(side.action.action, "NONE");
  assert.ok(rep.strategies.every((s) => ["NONE", "REDUCE_RISK", "PAUSE_NEW_ENTRIES"].includes(s.action.action)));
});

test("report flags a strategy whose own backtest has no edge", () => {
  const backtest = series("TREND", Array.from({ length: 100 }, (_, i) => (i % 2 ? 0.9 : -1)));
  const rep = strategyHealthReport({ trades: [], backtestTrades: backtest });
  const trend = rep.strategies.find((s) => s.strategyId === "TREND");
  assert.equal(trend.noEdge, true);
  assert.ok(trend.health.reasons.some((r) => r.includes("chưa có lợi thế")));
});
