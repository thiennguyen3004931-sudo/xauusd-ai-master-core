// Live scenario tracking and the scenario outcome log. Synthetic bars only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TRACKER_VERSION, SCENARIO_LOG_FLAG, isScenarioLogEnabled, trackScenario, isFinalStatus, scenarioStats, scenarioContext,
  SCENARIO_BASELINE, sameScenarioLevels,
} from "../src/scenario-tracker.mjs";
import { simulateScenario } from "../../../scripts/market-intel/mtf-scenario-eval.mjs";

const M1 = 60_000;
const M15 = 15 * M1;
const AS_OF = Date.UTC(2026, 11, 1, 9, 30); // M15 close 09:30

// One M1 bar per price: open = previous close, high/low span both.
function m1Path(prices, { start = AS_OF, first = prices[0] } = {}) {
  let prev = first;
  return prices.map((p, i) => {
    const bar = { openTime: start + i * M1, closeTime: start + (i + 1) * M1, open: prev, close: p, high: Math.max(prev, p), low: Math.min(prev, p) };
    prev = p;
    return bar;
  });
}

// The screenshot case: primary SELL, entry 3636.15, SL 3642.31, TP1 3619.55, TP2 3617.65.
const SELL = { role: "PRIMARY", direction: "SELL", entry: 3636.15, stopLoss: 3642.31, takeProfit1: 3619.55, takeProfit2: 3617.65, invalidation: { price: 3642.31, text: "" }, confidence: 55 };
const BUY = { role: "ALTERNATE", direction: "BUY", entry: 3620, stopLoss: 3612, takeProfit1: 3636, takeProfit2: 3640, invalidation: { price: 3612, text: "" }, confidence: 40 };

test("scenario log follows the MTF flag and can be opted out", () => {
  assert.equal(SCENARIO_LOG_FLAG, "ZIQ_MARKET_INTEL_SCENARIO_LOG_ENABLED");
  assert.equal(isScenarioLogEnabled({}), false);
  assert.equal(isScenarioLogEnabled({ ZIQ_MARKET_INTEL_MTF_ENABLED: "true" }), true);
  assert.equal(isScenarioLogEnabled({ ZIQ_MARKET_INTEL_MTF_ENABLED: "true", [SCENARIO_LOG_FLAG]: "false" }), false);
  assert.equal(isScenarioLogEnabled({ ZIQ_MARKET_INTEL_MTF_ENABLED: "1" }), false);
});

test("no bars yet: waiting for entry", () => {
  const r = trackScenario(SELL, { asOf: AS_OF, bars: [], now: AS_OF + 10_000 });
  assert.equal(r.status, "WAITING_ENTRY");
  assert.equal(r.final, false);
  assert.equal(r.version, TRACKER_VERSION);
});

test("screenshot case: price rallies through the SELL entry to 3655 -> SL hit, LOSS", () => {
  const bars = m1Path([3632, 3634, 3636.5, 3639, 3643, 3650, 3655]);
  const r = trackScenario(SELL, { asOf: AS_OF, bars, now: AS_OF + 8 * M1 });
  assert.equal(r.status, "SL_HIT");
  assert.equal(r.outcome, "LOSS");
  assert.equal(r.final, true);
  assert.equal(r.filledAt, AS_OF + 3 * M1);
  assert.equal(r.closedAt, AS_OF + 5 * M1);
  assert.ok(r.r < -1 && r.r > -1.1, `r=${r.r}`); // -1R minus cost
  assert.match(r.reason, /SL/);
  assert.match(r.reason, /3642\.31/);
});

test("SL inside the fill bar counts as a loss (STOP_FIRST)", () => {
  const bars = m1Path([3632, 3645], { first: 3632 });
  const r = trackScenario(SELL, { asOf: AS_OF, bars, now: AS_OF + 3 * M1 });
  assert.equal(r.status, "SL_HIT");
  assert.equal(r.filledAt, r.closedAt);
});

test("TP1 is never counted on the fill bar; next bar hitting TP1 is a WIN", () => {
  const fillAndDump = trackScenario(SELL, { asOf: AS_OF, bars: m1Path([3630, 3637, 3618], { first: 3630 }).map((b, i) => (i === 1 ? { ...b, low: 3610 } : b)), now: AS_OF + 4 * M1 });
  assert.equal(fillAndDump.filledAt, AS_OF + 2 * M1);
  assert.equal(fillAndDump.status, "TP1_HIT");
  assert.equal(fillAndDump.closedAt, AS_OF + 3 * M1);
  assert.equal(fillAndDump.outcome, "WIN");
  assert.ok(fillAndDump.r > 2);
});

test("active scenario reports the current R, MFE and MAE", () => {
  const r = trackScenario(SELL, { asOf: AS_OF, bars: m1Path([3630, 3637, 3634, 3639, 3632]), now: AS_OF + 6 * M1 });
  assert.equal(r.status, "ACTIVE");
  assert.equal(r.final, false);
  assert.ok(r.r > 0);
  assert.ok(r.maeR < 0 && r.mfeR > 0);
});

test("an M15 close beyond the stop before the fill invalidates the scenario", () => {
  // BUY entry 3620 never touched; price falls straight to 3610 and the M15 bar closes there (gap-like path).
  const prices = Array.from({ length: 15 }, (_, i) => (i < 14 ? 3625 - i * 0.1 : 3611));
  const bars = m1Path(prices, { first: 3625 }).map((b) => ({ ...b, low: Math.max(b.low, 3621) }));
  bars[14] = { ...bars[14], low: 3621, close: 3611 }; // close below SL 3612 without printing a low at entry (synthetic)
  const r = trackScenario(BUY, { asOf: AS_OF, bars, now: AS_OF + 16 * M1 });
  assert.equal(r.status, "INVALIDATED");
  assert.equal(r.outcome, "CANCELLED");
  assert.equal(r.final, true);
  assert.equal(r.closedAt, AS_OF + 15 * M1);
});

test("expiry after 24h: no fill -> EXPIRED_NO_FILL, open -> EXPIRED_OPEN marked to the last close", () => {
  const flat = Array.from({ length: 1441 }, () => 3630);
  const r = trackScenario(SELL, { asOf: AS_OF, bars: m1Path(flat), now: AS_OF + 1441 * M1 });
  assert.equal(r.status, "EXPIRED_NO_FILL");
  assert.equal(r.outcome, "NO_FILL");
  assert.equal(r.final, true);
  const open = trackScenario(SELL, { asOf: AS_OF, bars: m1Path([3637, ...Array.from({ length: 1440 }, () => 3633)]), now: AS_OF + 1441 * M1 });
  assert.equal(open.status, "EXPIRED_OPEN");
  assert.equal(open.outcome, "OPEN_EXPIRED");
  assert.ok(open.r > 0);
});

test("still waiting before expiry when no bars have reached 24h", () => {
  const r = trackScenario(SELL, { asOf: AS_OF, bars: m1Path([3630, 3631]), now: AS_OF + 3 * M1 });
  assert.equal(r.status, "WAITING_ENTRY");
  assert.ok(r.expiresAt === AS_OF + 24 * 60 * M1);
});

test("a fresh live quote updates the status before the next bar closes; a stale quote is ignored", () => {
  const bars = m1Path([3632, 3637]); // filled, active
  const now = AS_OF + 2 * M1 + 20_000;
  const live = trackScenario(SELL, { asOf: AS_OF, bars, quote: { bid: 3655, ask: 3655.3, at: now - 1_000 }, now });
  assert.equal(live.status, "SL_HIT");
  assert.equal(live.source, "QUOTE");
  const stale = trackScenario(SELL, { asOf: AS_OF, bars, quote: { bid: 3655, ask: 3655.3, at: now - 10 * 60_000 }, now });
  assert.equal(stale.status, "ACTIVE");
  assert.equal(stale.source, "BARS");
  const waiting = trackScenario(SELL, { asOf: AS_OF, bars: m1Path([3630]), quote: { bid: 3636.2, ask: 3636.5, at: now }, now });
  assert.equal(waiting.status, "ACTIVE");
  assert.equal(live.price, 3655);
});

test("bars at or before asOf are ignored", () => {
  const before = m1Path([3650, 3650], { start: AS_OF - 2 * M1 });
  const r = trackScenario(SELL, { asOf: AS_OF, bars: before, now: AS_OF + M1 });
  assert.equal(r.status, "WAITING_ENTRY");
});

test("on M15 bars the tracker agrees with the offline self-grading (simulateScenario)", () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const map = { WIN: "WIN", LOSS: "LOSS", NO_FILL: "NO_FILL", CANCELLED: "CANCELLED", OPEN_EXPIRED: "OPEN_EXPIRED" };
  for (let n = 0; n < 200; n += 1) {
    const m15 = [];
    let p = 3630;
    for (let k = 0; k < 120; k += 1) {
      const o = p; p += (rnd() - 0.5) * 8;
      m15.push({ openTime: AS_OF + (k - 1) * M15, closeTime: AS_OF + k * M15, open: o, close: p, high: Math.max(o, p) + rnd() * 3, low: Math.min(o, p) - rnd() * 3 });
    }
    const s = rnd() < 0.5 ? { ...SELL, entry: 3632 + rnd() * 6, stopLoss: 3642, takeProfit1: 3622 } : { ...BUY, entry: 3628 - rnd() * 6, stopLoss: 3618, takeProfit1: 3638 };
    const offline = simulateScenario(s, m15, 0, { expiryBars: 96, cost: 0.3 });
    const live = trackScenario(s, { asOf: AS_OF, bars: m15.slice(1), now: AS_OF + 200 * M15, barMs: M15 });
    assert.equal(live.outcome, map[offline.outcome], `case ${n}: ${JSON.stringify({ s, offline, live })}`);
    assert.ok(Math.abs((live.r ?? 0) - offline.r) < 1e-9, `case ${n} r`);
  }
});

test("isFinalStatus", () => {
  for (const s of ["TP1_HIT", "SL_HIT", "INVALIDATED", "EXPIRED_NO_FILL", "EXPIRED_OPEN"]) assert.equal(isFinalStatus(s), true);
  for (const s of ["WAITING_ENTRY", "ACTIVE"]) assert.equal(isFinalStatus(s), false);
});

test("scenarioContext keeps the fields used to re-evaluate scenarios", () => {
  const ctx = scenarioContext({ ...SELL, rr1: 2.7, m15: { status: "TRIGGERED" }, botStopRule: { stopDistance: 6.16, withinRule: true } }, { h4: { state: "TREND_DOWN" }, h1: { state: "PULLBACK" } });
  assert.deepEqual(ctx, { h4: "TREND_DOWN", h1: "PULLBACK", m15Status: "TRIGGERED", stopDistance: 6.16, withinBotRule: true, invalidation: 3642.31 });
});

test("sameScenarioLevels dedups a re-issued scenario with the same levels", () => {
  assert.equal(sameScenarioLevels(SELL, { ...SELL, entry: SELL.entry + 0.3 }), true);
  assert.equal(sameScenarioLevels(SELL, { ...SELL, stopLoss: SELL.stopLoss + 2 }), false);
  assert.equal(sameScenarioLevels(SELL, { ...SELL, direction: "BUY" }), false);
});

test("scenarioStats: overall, groups, failures and the 3-year baseline", () => {
  const row = (outcome, r, extra = {}) => ({ role: "PRIMARY", direction: "SELL", confidence: 55, outcome, r, status: { WIN: "TP1_HIT", LOSS: "SL_HIT", NO_FILL: "EXPIRED_NO_FILL", CANCELLED: "INVALIDATED", OPEN_EXPIRED: "EXPIRED_OPEN" }[outcome], reason: `${outcome} reason`, asOf: AS_OF, context: { h4: "TREND_DOWN", m15Status: "WAITING", withinBotRule: true }, ...extra });
  const rows = [row("WIN", 2), row("LOSS", -1), row("LOSS", -1.05), row("NO_FILL", 0), row("CANCELLED", 0), row("WIN", 1.5, { direction: "BUY", role: "ALTERNATE", confidence: 72 })];
  const s = scenarioStats(rows);
  assert.equal(s.overall.scenarios, 6);
  assert.equal(s.overall.filled, 4);
  assert.equal(s.overall.tp1BeforeSl, 50);
  assert.equal(s.overall.pfR, 1.71);
  assert.equal(s.byRole.PRIMARY.scenarios, 5);
  assert.equal(s.byDirection.BUY.tp1BeforeSl, 100);
  assert.ok(s.byConfidence["70-90"]);
  assert.ok(s.byH4.TREND_DOWN);
  assert.ok(s.byBotRule.SL_6_10);
  assert.equal(s.failures.length, 3); // LOSS x2 + CANCELLED
  assert.ok(s.failures.every((f) => f.reason));
  assert.deepEqual(s.baseline, SCENARIO_BASELINE);
  assert.equal(SCENARIO_BASELINE.tp1BeforeSl, 32.1);
  assert.equal(s.enoughSample, false);
});
