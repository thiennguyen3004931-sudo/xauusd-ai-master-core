import { test } from "node:test";
import assert from "node:assert/strict";
import { weeklyInsight } from "../src/brain-insight.mjs";

const strat = (id, status, action = { action: "NONE" }, extra = {}) => ({
  strategyId: id, runtime: true, noEdge: false, expectation: { avgR: 0.1, maxDrawdownR: 10, trades: 100 },
  health: { status, trades: 40, recentProfitFactor: 0.7, recentAvgR: -0.1, reasons: ["PF thấp."] }, action, ...extra,
});
const lab = (verdict) => ({ verdict, hypothesis: { id: "H1", title: "Giả thuyết 1" }, outOfSample: { before: { profitFactor: 0.84 }, after: { profitFactor: 1.4 } }, nullPValue: 0.01, checks: [{ id: "OOS_PF", passed: verdict === "PASS" }] });

test("a broken strategy leads the note and gets a pause proposal; nothing proposes more risk", () => {
  const r = weeklyInsight({ health: { strategies: [strat("SIDEWAY", "BROKEN", { action: "PAUSE_NEW_ENTRIES" }), strat("TREND", "DEGRADED", { action: "REDUCE_RISK", lotBefore: 0.12, lotAfter: 0.06 })] }, lab: [lab("FAIL")], now: 0 });
  assert.match(r.headline, /SIDEWAY đang hỏng/);
  assert.deepEqual(r.proposals.map((p) => p.kind), ["PAUSE", "REDUCE_LOT", "NO_STRATEGY_CHANGE"]);
  assert.doesNotMatch(r.text, /tăng lot|tăng rủi ro cho/i);
  assert.match(r.text, /không tăng rủi ro/);
});

test("a passing hypothesis becomes a shadow proposal that needs approval", () => {
  const r = weeklyInsight({ health: { strategies: [strat("TREND", "HEALTHY")] }, lab: [lab("PASS")], now: 0 });
  assert.equal(r.proposals[0].kind, "SHADOW");
  assert.match(r.proposals[0].text, /duyệt/);
});

test("every number in the note comes from the inputs", () => {
  const r = weeklyInsight({ health: { strategies: [strat("TREND", "WATCH")] }, lab: [lab("FAIL")], now: 0 });
  const allowed = new Set(["0.7", "-0.1", "0.1", "40", "0.84", "1.4", "0.01", "1", "30", "1970", "01"]);
  const nums = r.text.replace(/H1|\d{4}-\d{2}-\d{2}/g, "").match(/-?\d+(?:\.\d+)?/g) ?? [];
  for (const n of nums) assert.ok(allowed.has(n), `unexpected number ${n}`);
});
