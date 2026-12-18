// Brain P4: pre-registered hypotheses, one-shot evaluation, random null, budget-adjusted bar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHypothesis, verifyRegistration, keepsTrade, requiredProfitFactor, evaluateHypothesis, LAB_RULE } from "../src/hypothesis-lab.mjs";

const DAY = 86_400_000;
const base = { id: "NO_TRANSITION", title: "Không vào khi Chuyển tiếp", rationale: "Nhóm Chuyển tiếp PF 0,79", rules: [{ field: "libraryState", op: "notIn", values: ["TRANSITION"] }], registeredAt: 0 };

// Every 3rd trade is TRANSITION. Non-transition trades win 60/40 with +1.5/-1; transition trades lose.
function dataset(n = 900, { transitionLoses = true } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const transition = i % 3 === 0;
    const win = transition ? !transitionLoses && i % 2 === 0 : i % 5 < 3;
    return { id: String(i), openedAt: i * DAY, libraryState: transition ? "TRANSITION" : "UPTREND", side: "BUY", strategy: "TREND", netPnl: win ? 15 : -10 };
  });
}

test("registration validates fields and pins content with a hash", () => {
  const h = registerHypothesis(base);
  assert.equal(h.hash.length, 64);
  assert.equal(verifyRegistration(h), true);
  assert.equal(verifyRegistration({ ...h, rules: [{ field: "side", op: "in", values: ["BUY"] }] }), false);
  assert.throws(() => registerHypothesis({ ...base, rules: [{ field: "netPnl", op: "in", values: ["1"] }] }), /không được phép/);
  assert.throws(() => registerHypothesis({ ...base, rules: [{ field: "side", op: "gt", values: ["1"] }] }), /không được phép/);
  assert.throws(() => registerHypothesis({ ...base, id: "bad id" }), /Mã/);
});

test("filter keeps and drops by declared rules only", () => {
  const h = registerHypothesis(base);
  assert.equal(keepsTrade(h, { libraryState: "TRANSITION" }), false);
  assert.equal(keepsTrade(h, { libraryState: "UPTREND" }), true);
  assert.equal(keepsTrade(h, {}), true, "missing field reads as UNKNOWN");
});

test("PF bar rises with the number of hypotheses tested in the window", () => {
  assert.equal(requiredProfitFactor(1), 1.2);
  assert.equal(requiredProfitFactor(5), 1.4);
  assert.equal(LAB_RULE.nullRuns, 400);
});

test("a real effect passes every check", () => {
  const trades = dataset();
  const r = evaluateHypothesis(registerHypothesis(base), trades, { splitAt: 600 * DAY, evaluatedAt: 1 });
  assert.equal(r.verdict, "PASS", JSON.stringify(r.checks));
  assert.ok(r.nullPValue <= 0.05);
});

test("no effect fails the random null and the PF bar", () => {
  const trades = dataset(900).map((t, i) => ({ ...t, netPnl: i % 2 ? 10 : -10 }));
  const r = evaluateHypothesis(registerHypothesis(base), trades, { splitAt: 600 * DAY, evaluatedAt: 1 });
  assert.equal(r.verdict, "FAIL");
  assert.equal(r.checks.find((c) => c.id === "RANDOM_NULL").passed, false);
});

test("evaluation is reproducible and refuses tampered or future-dated registrations", () => {
  const h = registerHypothesis(base);
  const a = evaluateHypothesis(h, dataset(), { splitAt: 600 * DAY, seed: 7, evaluatedAt: 1 });
  const b = evaluateHypothesis(h, dataset(), { splitAt: 600 * DAY, seed: 7, evaluatedAt: 1 });
  assert.equal(a.nullPValue, b.nullPValue);
  assert.throws(() => evaluateHypothesis({ ...h, title: "khác" }, dataset(), { splitAt: 1 }), /hash/);
  assert.throws(() => evaluateHypothesis(registerHypothesis({ ...base, registeredAt: 10 }), dataset(), { splitAt: 1, evaluatedAt: 5 }), /sau/);
});
