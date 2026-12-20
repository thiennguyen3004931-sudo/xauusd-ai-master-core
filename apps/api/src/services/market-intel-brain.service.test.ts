import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openJournal } from "@xauusd/market-intel/journal-store";
import { getBrainHealth } from "./market-intel-brain.service";

const DAY = 86_400_000;
const ON = { ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED: "true", ZIQ_MARKET_INTEL_JOURNAL_ENABLED: "true" };

function tmp() {
  const dir = mkdtempSync(path.join(tmpdir(), "mi-brain-api-"));
  return { dir, journal: path.join(dir, "j.sqlite"), dataset: path.join(dir, "ds.json") };
}

test("brain health is off by default and touches no file", async () => {
  const { dir, journal, dataset } = tmp();
  try {
    const r = await getBrainHealth({ env: {}, journalPath: journal, datasetPath: dataset });
    assert.equal(r.enabled, false);
    assert.equal(existsSync(journal), false);
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test("brain health scores journal trades against the backtest dataset; actions only reduce risk", async () => {
  const { dir, journal, dataset } = tmp();
  try {
    const bt = [...Array(8).fill(-1), ...Array.from({ length: 200 }, (_, i) => (i % 2 ? 1.3 : -1))]
      .map((r, i) => ({ id: `b${i}`, strategy: "TREND", side: "BUY", openedAt: i * DAY, netPnl: r * 96, r, alignment: "UNKNOWN", libraryState: null }));
    writeFileSync(dataset, JSON.stringify({ schema: "market-intel-proposal-dataset-v1", splitAt: 100 * DAY, generatedAt: 0, source: {}, trades: bt }));
    const j = await openJournal(journal);
    try {
      j.upsertTrades(Array.from({ length: 40 }, (_, i) => ({
        id: `t${i}`, symbol: "XAUUSD", side: "SELL", strategy: "TREND", openedAt: 1e12 + i * DAY, closedAt: 1e12 + i * DAY + 3600_000,
        volume: 0.12, entry: 2400, exit: 2401, netPnl: (i % 3 === 0 ? 1 : -0.7) * 96, productionRegime: "TRENDING",
      })) as never);
    } finally { j.close(); }
    const r = await getBrainHealth({ env: ON, journalPath: journal, datasetPath: dataset, now: 5 });
    assert.equal(r.enabled, true);
    if (!r.enabled) return;
    assert.equal(r.sources.journalTrades, 40);
    const trend = r.strategies.find((s) => s.strategyId === "TREND")!;
    assert.equal(trend.health.status, "DEGRADED");
    assert.equal(trend.action.action, "REDUCE_RISK");
    assert.equal(r.safety.orderMutation, false);
    assert.ok(r.strategies.every((s) => s.action.applyTo === "NEW_POSITIONS_ONLY"));
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test("auto risk: off by default; on, it only pauses and recommends; resume needs the operator path", async () => {
  const { runBrainAutoRisk, resumeBrainStrategy, isBrainAutoRiskEnabled } = await import("./market-intel-brain.service");
  const { readBrainRiskGuard, checkBrainRiskGuard } = await import("../../../../scripts/phase7c-brain-risk-guard.mjs");
  const { dir } = tmp();
  const guardFile = path.join(dir, "guard.json");
  try {
    assert.equal(isBrainAutoRiskEnabled({}), false);
    assert.equal((await runBrainAutoRisk({ env: {}, guardFile })).enabled, false);
    assert.equal(existsSync(guardFile), false);
    const env = { ...ON, ZIQ_BRAIN_AUTO_RISK_REDUCE_ENABLED: "true" };
    const sent: string[] = [];
    const mk = (status: string, action: string) => ({
      enabled: true as const, generatedAt: 0, version: "x", applyTo: "NEW_POSITIONS_ONLY" as const, rule: {} as never, note: "", safety: {} as never,
      sources: { journalTrades: 0, journalEnabled: true, backtestTrades: 0 },
      strategies: [
        { strategyId: "SIDEWAY", runtime: true, action: { action, strategyId: "SIDEWAY", applyTo: "NEW_POSITIONS_ONLY" }, health: { status, reasons: ["sụt vượt backtest"] } },
        { strategyId: "TREND", runtime: true, action: { action: "REDUCE_RISK", strategyId: "TREND", applyTo: "NEW_POSITIONS_ONLY", lotBefore: 0.12, lotAfter: 0.06 }, health: { status: "DEGRADED", reasons: ["PF thấp"] } },
      ],
    }) as never;
    const r = await runBrainAutoRisk({ env, guardFile, notify: async (t) => { sent.push(t); }, health: mk("BROKEN", "PAUSE_NEW_ENTRIES"), now: 7 });
    assert.equal(r.enabled && r.written, true);
    assert.equal(checkBrainRiskGuard({ strategyId: "SIDEWAY", filePath: guardFile }).blocked, true);
    assert.equal(checkBrainRiskGuard({ strategyId: "TREND", filePath: guardFile }).blocked, false, "reduce = recommendation only");
    assert.equal(sent.length, 2);
    // A healthy report later does not lift the pause.
    await runBrainAutoRisk({ env, guardFile, notify: async (t) => { sent.push(t); }, health: mk("HEALTHY", "NONE"), now: 8 });
    assert.equal(checkBrainRiskGuard({ strategyId: "SIDEWAY", filePath: guardFile }).blocked, true);
    assert.equal(sent.length, 2, "no repeated messages");
    resumeBrainStrategy({ env, guardFile, strategyId: "SIDEWAY", approvedBy: "operator", now: 9 });
    assert.equal(readBrainRiskGuard(guardFile).state?.strategies?.SIDEWAY?.pauseNewEntries, false);
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test("weekly insight is off by default and, on, says no strategy change when every hypothesis failed", async () => {
  const { getBrainInsight } = await import("./market-intel-brain.service");
  const { dir, journal, dataset } = tmp();
  try {
    assert.equal((await getBrainInsight({ env: {}, journalPath: journal, datasetPath: dataset })).enabled, false);
    const labFile = path.join(dir, "lab.json");
    writeFileSync(labFile, JSON.stringify({ results: [{ verdict: "FAIL", hypothesis: { id: "H", title: "t" }, outOfSample: { before: { profitFactor: 0.84 }, after: { profitFactor: 0.98 } }, nullPValue: 0.07, checks: [{ id: "OOS_PF", passed: false }] }] }));
    const r = await getBrainInsight({ env: { ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED: "true" }, journalPath: journal, datasetPath: dataset, labFile, now: 0 });
    assert.equal(r.enabled, true);
    if (!r.enabled) return;
    assert.ok(r.proposals.some((p) => p.kind === "NO_STRATEGY_CHANGE"));
    assert.match(r.text, /không tăng rủi ro/);
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test("weekly insight adds the reduce-only regime allocation from the backtest dataset", async () => {
  const { getBrainInsight } = await import("./market-intel-brain.service");
  const { dir, journal, dataset } = tmp();
  try {
    const split = 1000 * DAY;
    const mk = (before: boolean) => Array.from({ length: 40 }, (_, i) => ({
      id: `${before ? "a" : "b"}${i}`, strategy: "TREND", side: "BUY", openedAt: (before ? 0 : split) + i * DAY,
      netPnl: i % 10 < 4 ? 10 : -10, r: i % 10 < 4 ? 1 : -1, alignment: "UNKNOWN", libraryState: "TRANSITION",
    }));
    writeFileSync(dataset, JSON.stringify({ schema: "market-intel-proposal-dataset-v1", splitAt: split, generatedAt: 0, source: {}, trades: [...mk(true), ...mk(false)] }));
    const r = await getBrainInsight({ env: { ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED: "true" }, journalPath: journal, datasetPath: dataset, labFile: path.join(dir, "none.json"), now: 0 });
    assert.equal(r.enabled, true);
    if (!r.enabled) return;
    assert.equal(r.allocation?.suggestions.length, 1);
    assert.ok(r.allocation?.suggestions.every((s) => s.riskDirection === "REDUCE"));
    assert.ok(r.proposals.some((p) => p.kind === "PAUSE_IN_REGIME"));
    assert.ok(r.sections.some((s) => s.title === "Phân bổ theo regime"));
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test("weekly Telegram note uses the deterministic text when the LLM layer is off", async () => {
  const { startBrainWeeklyInsight } = await import("./market-intel-brain.service");
  const src = (await import("node:fs")).readFileSync(new URL("./market-intel-brain.service.ts", import.meta.url), "utf8");
  assert.match(src, /weeklyInsightText\(r\.text, \{ env \}\)/);
  assert.equal(typeof startBrainWeeklyInsight, "function");
});
