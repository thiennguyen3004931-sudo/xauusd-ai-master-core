// Brain M6 runtime hook: pause new TREND entries while the H1/H4 regime is TRANSITION.
// Default OFF (no fetch at all); fail closed when ON and the regime can't be read; only blocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BRAIN_REGIME_PAUSE_ENV, BRAIN_REGIME_PAUSE_RULES, BRAIN_REGIME_PAUSE_BARS, checkBrainRegimePause,
} from "./phase7c-brain-regime-pause.mjs";
import { barsFromPath, upPath, downPath, H1_MS } from "../packages/market-intel/test/helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const H4_MS = 4 * H1_MS;
const ON = { [BRAIN_REGIME_PAUSE_ENV]: "true" };
const start = Date.UTC(2026, 0, 5);

function loaderFor({ h4Path, h1Path }) {
  const calls = [];
  const h4 = barsFromPath(BRAIN_REGIME_PAUSE_BARS, h4Path, { periodMs: H4_MS, start, wick: 2 });
  const h1 = barsFromPath(BRAIN_REGIME_PAUSE_BARS, h1Path, { periodMs: H1_MS, start: h4.at(-1).closeTime - BRAIN_REGIME_PAUSE_BARS * H1_MS });
  const loadBars = async (tf, count) => { calls.push([tf, count]); return tf === "H4" ? h4 : h1; };
  return { loadBars, calls, now: Math.max(h4.at(-1).closeTime, h1.at(-1).closeTime) };
}

test("rule is the v1 allocator suggestion only: TREND in TRANSITION", () => {
  assert.equal(BRAIN_REGIME_PAUSE_ENV, "PHASE7C_BRAIN_REGIME_PAUSE_ENABLED");
  assert.deepEqual(BRAIN_REGIME_PAUSE_RULES, { TREND: ["TRANSITION"] });
  assert.ok(Object.isFrozen(BRAIN_REGIME_PAUSE_RULES) && Object.isFrozen(BRAIN_REGIME_PAUSE_RULES.TREND));
});

test("flag off (default): never blocks and fetches nothing", async () => {
  const l = loaderFor({ h4Path: downPath(), h1Path: upPath() });
  for (const env of [{}, { [BRAIN_REGIME_PAUSE_ENV]: "false" }, { [BRAIN_REGIME_PAUSE_ENV]: "1" }]) {
    const r = await checkBrainRegimePause({ strategyId: "TREND", loadBars: l.loadBars, env, now: l.now });
    assert.equal(r.blocked, false);
    assert.equal(r.reason, "DISABLED");
  }
  assert.equal(l.calls.length, 0);
});

test("strategy without a rule (SIDEWAY) is never blocked and fetches nothing", async () => {
  const l = loaderFor({ h4Path: downPath(), h1Path: upPath() });
  const r = await checkBrainRegimePause({ strategyId: "SIDEWAY", loadBars: l.loadBars, env: ON, now: l.now });
  assert.equal(r.blocked, false);
  assert.equal(r.reason, "NO_RULE");
  assert.equal(l.calls.length, 0);
});

test("H1 up against H4 down is TRANSITION: TREND entry is blocked", async () => {
  const l = loaderFor({ h4Path: downPath(2600, 4, 30), h1Path: upPath(2000, 0.8, 12) });
  const r = await checkBrainRegimePause({ strategyId: "TREND", loadBars: l.loadBars, env: ON, now: l.now });
  assert.equal(r.regime, "TRANSITION");
  assert.equal(r.blocked, true);
  assert.equal(r.reason, "REGIME_PAUSED");
  assert.deepEqual(l.calls.map((c) => c[0]).sort(), ["H1", "H4"]);
});

test("aligned uptrend is allowed", async () => {
  const l = loaderFor({ h4Path: upPath(2000, 4, 30), h1Path: upPath(2000, 0.8, 12) });
  const r = await checkBrainRegimePause({ strategyId: "TREND", loadBars: l.loadBars, env: ON, now: l.now });
  assert.notEqual(r.regime, "TRANSITION");
  assert.equal(r.blocked, false);
  assert.equal(r.reason, "REGIME_ALLOWED");
});

test("flag on but bars unavailable or too short: fail closed", async () => {
  const boom = async () => { throw new Error("bridge down"); };
  const r1 = await checkBrainRegimePause({ strategyId: "TREND", loadBars: boom, env: ON });
  assert.equal(r1.blocked, true);
  assert.equal(r1.reason, "REGIME_UNAVAILABLE");
  const short = async () => barsFromPath(20, upPath(), { start });
  const r2 = await checkBrainRegimePause({ strategyId: "TREND", loadBars: short, env: ON, now: start + 100 * H4_MS });
  assert.equal(r2.blocked, true);
  assert.equal(r2.reason, "REGIME_UNAVAILABLE");
});

test("the still-forming bar is ignored (only closed bars)", async () => {
  const l = loaderFor({ h4Path: upPath(2000, 4, 30), h1Path: upPath(2000, 0.8, 12) });
  const r = await checkBrainRegimePause({ strategyId: "TREND", loadBars: l.loadBars, env: ON, now: l.now - 1 });
  assert.ok(r.asOfH1 < l.now, "last H1 bar closes after now, so it must be dropped");
});

test("TREND controller consults the regime pause right after the brain risk guard and only blocks", () => {
  const src = readFileSync(path.join(here, "run-phase7b-demo-controller.ts"), "utf8");
  assert.match(src, /import \{ checkBrainRegimePause \} from "\.\/phase7c-brain-regime-pause\.mjs";/);
  const guard = src.indexOf('checkBrainRiskGuard({ strategyId: "TREND" })');
  const pause = src.indexOf('checkBrainRegimePause({');
  const recovery = src.indexOf("resolveDailyRecoveryPlan(quote, spec)", guard);
  assert.ok(guard > 0 && pause > guard && recovery > pause, "order: risk guard -> regime pause -> lot/TP planning");
  const block = src.slice(pause, recovery);
  assert.match(block, /strategyId: "TREND"/);
  assert.match(block, /ENTRY_BRAIN_REGIME_PAUSE_BLOCK/);
  assert.match(block, /return "REJECTED";/);
  assert.doesNotMatch(block, /volume|stopLoss\s*=|takeProfit\s*=|BOT_MODE|LIVE_ARM/);
});

test("SIDEWAY controller is untouched by the regime pause", () => {
  const src = readFileSync(path.join(here, "run-phase7c-sideway-controller.mjs"), "utf8");
  assert.doesNotMatch(src, /checkBrainRegimePause/);
});
