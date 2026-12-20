import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runLab, toMarkdown } from "./hypothesis-lab.mjs";

const DAY = 86_400_000;
const registry = JSON.parse(readFileSync(new URL("../../docs/market-intel/hypotheses/2026-12.json", import.meta.url), "utf8"));

test("the committed registry is valid and runs on a synthetic dataset", () => {
  const trades = Array.from({ length: 300 }, (_, i) => ({ id: String(i), openedAt: i * DAY, strategy: i % 4 ? "TREND" : "SIDEWAY", side: "BUY", libraryState: i % 3 ? "UPTREND" : "TRANSITION", alignment: i % 3 ? "WITH_TREND" : "TRANSITION", netPnl: i % 2 ? 10 : -9 }));
  const dataset = { schema: "market-intel-proposal-dataset-v1", splitAt: 200 * DAY, trades };
  const results = runLab({ dataset, registry, evaluatedAt: Date.UTC(2027, 0, 1) });
  assert.equal(results.length, registry.hypotheses.length);
  assert.deepEqual(results.map((r) => r.testedInWindow), results.map((_, i) => i + 1));
  assert.match(toMarkdown(results, { dataset, registry }), /Phòng thí nghiệm giả thuyết/);
});

test("over-budget registries are refused", () => {
  const big = { ...registry, hypotheses: Array(11).fill(registry.hypotheses[0]) };
  assert.throws(() => runLab({ dataset: { schema: "market-intel-proposal-dataset-v1", splitAt: 0, trades: [] }, registry: big }), /ngân sách/);
});
