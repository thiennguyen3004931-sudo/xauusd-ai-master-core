// Brain P5: runtime risk guard. Default OFF; can only pause new entries; resume needs the owner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  BRAIN_RISK_GUARD_FILE_ENV, resolveBrainRiskGuardFile, readBrainRiskGuard, checkBrainRiskGuard,
  mergeAutoActions, resumeStrategy, writeBrainRiskGuard,
} from "./phase7c-brain-risk-guard.mjs";

const tmp = () => path.join(mkdtempSync(path.join(tmpdir(), "brain-guard-")), "guard.json");
const put = (file, value) => { writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); return file; };

test("file path: explicit env > runtime root > cwd .runtime", () => {
  assert.equal(resolveBrainRiskGuardFile({ [BRAIN_RISK_GUARD_FILE_ENV]: "/x/g.json" }), path.resolve("/x/g.json"));
  assert.equal(resolveBrainRiskGuardFile({ PHASE7C_RUNTIME_ROOT: "/rt" }), path.resolve("/rt", "phase7c-brain-risk-guard.json"));
  assert.match(resolveBrainRiskGuardFile({}), /\.runtime[\\/]phase7c-brain-risk-guard\.json$/);
});

test("no file or disabled file: never blocks (baseline unchanged)", () => {
  assert.equal(checkBrainRiskGuard({ strategyId: "TREND", filePath: tmp() }).blocked, false);
  const f = put(tmp(), { schema: "phase7c-brain-risk-guard-v1", enabled: false, strategies: { TREND: { pauseNewEntries: true } } });
  assert.equal(checkBrainRiskGuard({ strategyId: "TREND", filePath: f }).blocked, false);
});

test("enabled guard pauses only the named strategy", () => {
  const f = put(tmp(), { schema: "phase7c-brain-risk-guard-v1", enabled: true, strategies: { SIDEWAY: { pauseNewEntries: true, reason: "BROKEN" } } });
  assert.equal(checkBrainRiskGuard({ strategyId: "SIDEWAY", filePath: f }).blocked, true);
  assert.equal(checkBrainRiskGuard({ strategyId: "TREND", filePath: f }).blocked, false);
});

test("enabled but unreadable guard fails closed (blocks new entries)", () => {
  const f = put(tmp(), "{not json");
  const bad = checkBrainRiskGuard({ strategyId: "TREND", filePath: f });
  assert.equal(bad.blocked, true, "the file only exists once the operator turned the guard on");
  assert.equal(bad.reason, "CONFIG_INVALID");
  const f2 = put(tmp(), { schema: "wrong", enabled: true });
  assert.equal(checkBrainRiskGuard({ strategyId: "TREND", filePath: f2 }).blocked, true);
  assert.equal(checkBrainRiskGuard({ strategyId: "TREND", filePath: f2 }).reason, "CONFIG_INVALID");
});

test("auto actions only ever add pauses; REDUCE_RISK becomes a recommendation, never a lot change", () => {
  const prev = { schema: "phase7c-brain-risk-guard-v1", enabled: true, strategies: {} };
  const next = mergeAutoActions(prev, [
    { strategyId: "SIDEWAY", action: "PAUSE_NEW_ENTRIES", reasons: ["sụt"] },
    { strategyId: "TREND", action: "REDUCE_RISK", lotBefore: 0.12, lotAfter: 0.06, reasons: ["PF"] },
    { strategyId: "N10", action: "NONE" },
  ], { now: 5 });
  assert.equal(next.strategies.SIDEWAY.pauseNewEntries, true);
  assert.equal(next.strategies.TREND?.pauseNewEntries ?? false, false);
  assert.deepEqual(next.recommendations.map((r) => r.strategyId), ["TREND"]);
  assert.equal(next.changed.length, 1);
  // A later HEALTHY report never lifts a pause by itself.
  const later = mergeAutoActions(next, [{ strategyId: "SIDEWAY", action: "NONE" }], { now: 6 });
  assert.equal(later.strategies.SIDEWAY.pauseNewEntries, true);
  assert.equal(later.changed.length, 0);
});

test("resume needs an approver and is recorded", () => {
  const paused = { schema: "phase7c-brain-risk-guard-v1", enabled: true, strategies: { SIDEWAY: { pauseNewEntries: true } } };
  assert.throws(() => resumeStrategy(paused, "SIDEWAY", { approvedBy: "" }), /duyệt/);
  const r = resumeStrategy(paused, "SIDEWAY", { approvedBy: "owner", now: 9 });
  assert.equal(r.strategies.SIDEWAY.pauseNewEntries, false);
  assert.equal(r.strategies.SIDEWAY.resumedBy, "owner");
});

test("writer round-trips through the atomic writer", () => {
  const f = tmp();
  writeBrainRiskGuard(f, { schema: "phase7c-brain-risk-guard-v1", enabled: true, strategies: { TREND: { pauseNewEntries: true } } });
  assert.equal(existsSync(f), true);
  assert.equal(readBrainRiskGuard(f).state.strategies.TREND.pauseNewEntries, true);
  assert.equal(JSON.parse(readFileSync(f, "utf8")).schema, "phase7c-brain-risk-guard-v1");
});

test("both controllers consult the guard right after the daily P/L stop and only block", () => {
  for (const [file, id] of [["run-phase7b-demo-controller.ts", "TREND"], ["run-phase7c-sideway-controller.mjs", "SIDEWAY"]]) {
    const src = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
    assert.match(src, /import \{ checkBrainRiskGuard \} from "\.\/phase7c-brain-risk-guard\.mjs";/, file);
    const daily = src.indexOf("ENTRY_DAILY_PNL_STOP_BLOCK");
    const guard = src.indexOf(`checkBrainRiskGuard({ strategyId: "${id}" })`);
    assert.ok(daily > 0 && guard > daily, `${file}: guard after daily stop`);
    assert.ok(src.indexOf("ENTRY_BRAIN_RISK_GUARD_BLOCK", guard) > guard, `${file}: journals the block`);
  }
});
