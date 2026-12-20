// Brain P1: strategy registry, lifecycle gates, health scoring and risk-reduce-only actions.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STRATEGY_REGISTRY_FLAG, isStrategyRegistryEnabled, LIFECYCLE, STRATEGIES, HEALTH_RULE,
  strategyById, canTransition, classifyHealth, autoRiskAction, reducedLot, LOT_STEP,
} from "../src/strategy-registry.mjs";

const passing = { oosTrades: 40, oosProfitFactor: 1.35, oosExpectancy: 4.2, oosAvgR: 0.12, positiveFolds: 4, folds: 6 };

test("registry flag is off unless exactly true", () => {
  assert.equal(STRATEGY_REGISTRY_FLAG, "ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED");
  assert.equal(isStrategyRegistryEnabled({}), false);
  assert.equal(isStrategyRegistryEnabled({ [STRATEGY_REGISTRY_FLAG]: "1" }), false);
  assert.equal(isStrategyRegistryEnabled({ [STRATEGY_REGISTRY_FLAG]: " TRUE " }), true);
});

test("registry declares the running baseline unchanged and research candidates as non-runtime", () => {
  assert.deepEqual(LIFECYCLE, ["RESEARCH", "SHADOW", "DEMO", "LIVE_SMALL", "LIVE", "RETIRED"]);
  const trend = strategyById("TREND");
  const sideway = strategyById("SIDEWAY");
  assert.equal(trend.runtime, true);
  assert.equal(sideway.runtime, true);
  assert.equal(trend.lot, 0.12);
  for (const s of STRATEGIES) {
    assert.ok(LIFECYCLE.includes(s.stage), s.id);
    if (!s.runtime) assert.ok(["RESEARCH", "SHADOW", "RETIRED"].includes(s.stage), `${s.id} must not carry risk`);
  }
  assert.equal(strategyById("N10_DONCHIAN_ATR").runtime, false);
  assert.ok(Object.isFrozen(STRATEGIES) && STRATEGIES.every(Object.isFrozen));
  assert.equal(strategyById("NOPE"), null);
});

test("promotion is one step, needs out-of-sample evidence and an owner approval", () => {
  assert.equal(canTransition("RESEARCH", "SHADOW", { evidence: passing, approvedBy: "owner" }).ok, true);
  assert.equal(canTransition("RESEARCH", "SHADOW", { evidence: passing }).ok, false, "no approval");
  assert.equal(canTransition("RESEARCH", "DEMO", { evidence: passing, approvedBy: "owner" }).ok, false, "skips a step");
  for (const bad of [
    { ...passing, oosTrades: 29 }, { ...passing, oosProfitFactor: 1.2 }, { ...passing, oosExpectancy: 0 },
    { ...passing, oosAvgR: -0.01 }, { ...passing, positiveFolds: 3 }, null,
  ]) {
    assert.equal(canTransition("SHADOW", "DEMO", { evidence: bad, approvedBy: "owner" }).ok, false, JSON.stringify(bad));
  }
});

test("leaving DEMO needs at least 30 demo trades on top of the evidence", () => {
  assert.equal(canTransition("DEMO", "LIVE_SMALL", { evidence: passing, approvedBy: "owner", demoTrades: 29 }).ok, false);
  assert.equal(canTransition("DEMO", "LIVE_SMALL", { evidence: passing, approvedBy: "owner", demoTrades: 30 }).ok, true);
});

test("demotion needs no approval (risk-reducing); leaving RETIRED does", () => {
  assert.equal(canTransition("LIVE", "SHADOW", { reason: "BROKEN" }).ok, true);
  assert.equal(canTransition("DEMO", "RETIRED", {}).ok, true);
  assert.equal(canTransition("RETIRED", "RESEARCH", {}).ok, false);
  assert.equal(canTransition("RETIRED", "RESEARCH", { approvedBy: "owner" }).ok, true);
  assert.equal(canTransition("LIVE", "LIVE", {}).ok, false);
  assert.equal(canTransition("LIVE", "UNKNOWN", {}).ok, false);
});

const day = 86_400_000;
const mk = (rs) => rs.map((r, i) => ({ openedAt: i * day, r }));
const expectation = { avgR: 0.1, maxDrawdownR: 10 };

test("health: too few trades is INSUFFICIENT, never an action", () => {
  const h = classifyHealth(mk(Array(HEALTH_RULE.minTrades - 1).fill(-1)), expectation);
  assert.equal(h.status, "INSUFFICIENT");
  assert.equal(autoRiskAction(strategyById("TREND"), h).action, "NONE");
});

test("health: in line with expectation is HEALTHY", () => {
  const rs = Array.from({ length: 40 }, (_, i) => (i % 2 ? 1.2 : -1));
  assert.equal(classifyHealth(mk(rs), expectation).status, "HEALTHY");
});

test("health: slightly below expectation is WATCH", () => {
  const rs = Array.from({ length: 40 }, (_, i) => (i % 2 ? 1 : -1));
  assert.equal(classifyHealth(mk(rs), expectation).status, "WATCH");
});

test("health: weak recent PF is DEGRADED, drawdown beyond backtest worst is BROKEN", () => {
  const weak = Array.from({ length: 40 }, (_, i) => (i % 3 === 0 ? 1 : -0.7));
  assert.equal(classifyHealth(mk(weak), { avgR: 0.1, maxDrawdownR: 100 }).status, "DEGRADED");
  const crash = [...Array.from({ length: 20 }, (_, i) => (i % 2 ? 1.2 : -1)), ...Array(12).fill(-1)];
  assert.equal(classifyHealth(mk(crash), expectation).status, "BROKEN");
});

test("health uses trades in time order regardless of input order", () => {
  const crash = mk([...Array.from({ length: 20 }, (_, i) => (i % 2 ? 1.2 : -1)), ...Array(12).fill(-1)]);
  assert.equal(classifyHealth([...crash].reverse(), expectation).status, "BROKEN");
});

test("auto action only ever reduces risk and applies to new positions only", () => {
  const trend = strategyById("TREND");
  const degraded = autoRiskAction(trend, { status: "DEGRADED" });
  assert.equal(degraded.action, "REDUCE_RISK");
  assert.equal(degraded.applyTo, "NEW_POSITIONS_ONLY");
  assert.ok(degraded.lotAfter < trend.lot && degraded.lotAfter > 0);
  const broken = autoRiskAction(trend, { status: "BROKEN" });
  assert.equal(broken.action, "PAUSE_NEW_ENTRIES");
  assert.equal(broken.stageAfter, "SHADOW");
  assert.equal(broken.lotAfter, 0);
  for (const status of ["HEALTHY", "WATCH", "INSUFFICIENT"]) assert.equal(autoRiskAction(trend, { status }).action, "NONE");
  // Already non-risk-bearing: nothing to reduce.
  assert.equal(autoRiskAction(strategyById("N10_DONCHIAN_ATR"), { status: "BROKEN" }).action, "NONE");
});

test("reduced lot floors to the 0.03 step and pauses below the minimum", () => {
  assert.equal(LOT_STEP, 0.03);
  assert.equal(reducedLot(0.12, 0.5), 0.06);
  assert.equal(reducedLot(0.3, 0.5), 0.15);
  assert.equal(reducedLot(0.09, 0.5), 0.03);
  assert.equal(reducedLot(0.03, 0.5), 0);
  assert.throws(() => reducedLot(0.12, 1.5), /tăng/);
});

test("every evidence reference points to a report in the repo", async () => {
  const { existsSync } = await import("node:fs");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  for (const s of STRATEGIES) for (const p of s.evidence) assert.ok(existsSync(join(root, p)), `${s.id}: ${p}`);
});
