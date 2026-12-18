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
