// node --test apps/web/test/phase7c-offline-backtest-ready.test.ts  (Node ≥ 22.18 strips the types)
import test from "node:test";
import assert from "node:assert/strict";
import { runBlockedReason } from "../src/phase7c-offline-backtest-ready.ts";

const files = { dataDir: "C:\\bot\\backtest-data", m5: null, m15: null };
const dataset = { m5Bars: 1000, m15Bars: 500, from: "2024-01-01", to: "2024-06-01", cacheReady: true };

test("no reason when data and cache are ready", () => {
  assert.equal(runBlockedReason({ files, dataset, problem: null }, false), null);
});

test("each disabled state says why", () => {
  assert.match(runBlockedReason({ files, dataset: null, problem: { code: "DATA_MISSING", error: "x" } }, false) ?? "", /chưa thấy file CSV M5 và M15 trong C:\\bot\\backtest-data/);
  assert.match(runBlockedReason({ files, dataset: null, problem: { code: "DATA_TOO_SHORT", error: "Dữ liệu quá ít" } }, false) ?? "", /Dữ liệu quá ít/);
  assert.match(runBlockedReason({ files, dataset: { ...dataset, cacheReady: false }, problem: null }, false) ?? "", /chưa có cache regime/);
  assert.match(runBlockedReason({ files, dataset, problem: null }, true) ?? "", /Đang chạy/);
});
