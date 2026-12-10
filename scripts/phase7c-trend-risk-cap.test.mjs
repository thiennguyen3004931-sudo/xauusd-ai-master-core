import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { evaluateTrendRiskCap, resolveTrendMaxRiskPercent } from "./phase7c-trend-risk-cap.mjs";

// XAUUSD: 100 oz per lot -> 100 USD per 1.00 price per lot.
const base = { stopDistance: 10, cashPerPriceUnitPerLot: 100, volume: 0.3, accountBalance: 10_000, maxRiskPercent: 2 };

test("default cap is 2% and invalid caps fail closed at start", () => {
  assert.equal(resolveTrendMaxRiskPercent({}), 2);
  assert.equal(resolveTrendMaxRiskPercent({ ZIQ_PHASE7C_TREND_MAX_RISK_PERCENT: "1.5" }), 1.5);
  for (const bad of ["0", "-1", "11", "abc", "NaN"]) {
    assert.throws(() => resolveTrendMaxRiskPercent({ ZIQ_PHASE7C_TREND_MAX_RISK_PERCENT: bad }), /ZIQ_PHASE7C_TREND_MAX_RISK_PERCENT/);
  }
});

test("0.30 lot with SL 10 on 10,000 USD risks 3% and is blocked at a 2% cap", () => {
  const decision = evaluateTrendRiskCap(base);
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, "TREND_RISK_CAP_EXCEEDED");
  assert.equal(decision.riskUsd, 300);
  assert.equal(decision.riskPercent, 3);
});

test("risk at or under the cap is allowed", () => {
  assert.equal(evaluateTrendRiskCap({ ...base, volume: 0.12 }).allowed, true); // 120 USD = 1.2%
  assert.equal(evaluateTrendRiskCap({ ...base, volume: 0.2 }).allowed, true); // exactly 2%
});

test("unknown balance or cash value blocks instead of reading as zero risk", () => {
  for (const patch of [{ accountBalance: 0 }, { accountBalance: NaN }, { cashPerPriceUnitPerLot: 0 }, { stopDistance: 0 }]) {
    const decision = evaluateTrendRiskCap({ ...base, ...patch });
    assert.equal(decision.allowed, false);
    assert.equal(decision.reason, "TREND_RISK_UNKNOWN");
  }
});

test("TREND controller checks the cap before the durable pending entry and the order", () => {
  const source = fs.readFileSync(new URL("./run-phase7b-demo-controller.ts", import.meta.url), "utf8");
  const cap = source.indexOf("evaluateTrendRiskCap({");
  const block = source.indexOf('journal("ENTRY_RISK_CAP_BLOCK"');
  const pending = source.indexOf("state.pendingEntry = pendingEntry;");
  const order = source.indexOf('post<OrderResponse>("/v1/orders"');
  assert.ok(cap > 0 && block > cap && pending > block && order > pending);
  assert.match(source, /const trendMaxRiskPercent = resolveTrendMaxRiskPercent\(\);/);
});
