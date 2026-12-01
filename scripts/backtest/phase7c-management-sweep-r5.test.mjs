// Round 5 helpers: pre-registered plan, live-lot rescale, chart (synthetic, no MT5).
import test from "node:test";
import assert from "node:assert/strict";
import { configKey, gridConfigs } from "./phase7c-management-sweep.mjs";
import { PLAN, rescaleToLots, renderEquitySvg, renderPfHeatmapSvg } from "./phase7c-management-sweep-r5.mjs";

test("plan is the pre-registered one", () => {
  assert.equal(new Date(PLAN.splitAt).toISOString().slice(0, 10), "2025-12-31");
  assert.equal(PLAN.maxEntrySpreadPrice, 0.5);
  assert.deepEqual(PLAN.spreadSensitivity, [0.65, null]);
  assert.equal(PLAN.volume, 0.12);
  assert.deepEqual(PLAN.liveLots, { TREND: 0.3, SIDEWAY: 0.03 });
  assert.equal(PLAN.baselineKey, configKey({ breakEvenTriggerPrice: 6, breakEvenOffsetPrice: 0, maxInitialStopPrice: 10, fixedTpPrice: null }));
  assert.equal(gridConfigs().length, 108);
});

test("live-lot rescale scales USD per strategy and keeps R", () => {
  const trades = [
    { strategy: "TREND", pnlUsd: 12, riskUsd: 10, r: 1.2 },
    { strategy: "SIDEWAY", pnlUsd: -8, riskUsd: 8, r: -1 },
  ];
  const out = rescaleToLots(trades, 0.12, { TREND: 0.3, SIDEWAY: 0.03 });
  assert.equal(out[0].pnlUsd, 30);
  assert.equal(out[0].riskUsd, 25);
  assert.equal(out[0].r, 1.2);
  assert.equal(out[1].pnlUsd, -2);
  assert.equal(out[1].r, -1);
  assert.equal(trades[0].pnlUsd, 12, "input not mutated");
});

test("charts render", () => {
  const svg = renderEquitySvg({ current: [[1, -5], [2, -5]], candidate: [[2, 4]] }, [["current", "Hiện tại", "#8a8f98"], ["candidate", "Chọn", "#f47230"]]);
  assert.match(svg, /^<svg/);
  assert.match(svg, /Hiện tại: -10 USD/);
  const rows = gridConfigs().map((c) => ({ key: configKey(c), config: c, inSample: { profitFactor: 1 }, outOfSample: { profitFactor: 0.9 } }));
  const hm = renderPfHeatmapSvg(rows);
  assert.match(hm, /^<svg/);
  assert.match(hm, /0,90/);
});
