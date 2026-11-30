#!/usr/bin/env node
// Phase 7C research round 5 — T3/T4 management grid on 3 years with the PRODUCTION entry rules (no trend gate),
// the live entry spread gate (50 points), and USD at the live lots. Offline only.
// Pre-registered plan: docs/research/phase7c-management-sweep-r5-plan.md (rules must not change after a run).
//
// SAFETY: reads MT5 CSV exports, writes under --out (default .runtime/, git-ignored).
// No broker, no network, no orders, no runtime state, no BOT_MODE.
//
// usage:
//   node scripts/backtest/phase7c-management-sweep-r5.mjs --m5 M5.csv --m15 M15.csv \
//        [--cache .runtime/backtest/phase7c-replay-cache.json] [--out .runtime/backtest/phase7c-r5.json] \
//        [--svg-equity file.svg] [--svg-heatmap file.svg]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { metrics, simulate } from "./phase7c-management-sim.mjs";
import { GRID, configKey, gridConfigs, inWindow, selectStable } from "./phase7c-management-sweep.mjs";
import { M15_MS, M5_MS, loadCache, loadMt5Bars, precomputeReplay, saveCache } from "./phase7c-replay-data.mjs";
import { acceptanceOf } from "./phase7c-trend-gate-r4.mjs";

export const PLAN = Object.freeze({
  splitAt: Date.UTC(2025, 11, 31), // same cut as round 4, so the two rounds compare
  volume: 0.12,
  maxEntrySpreadPrice: 0.5, // live gate: 50 points x 0.01
  spreadSensitivity: Object.freeze([0.65, null]),
  liveLots: Object.freeze({ TREND: 0.3, SIDEWAY: 0.03 }),
  minTrainTrades: 20,
  baselineKey: configKey({ breakEvenTriggerPrice: 6, breakEvenOffsetPrice: 0, maxInitialStopPrice: 10, fixedTpPrice: null }),
});

/** USD at other lots. P/L, commission and risk are linear in volume (1/3 partials stay exact for 0.12/0.30/0.03). */
export function rescaleToLots(trades, simVolume, lots) {
  return trades.map((t) => {
    const k = (lots[t.strategy] ?? simVolume) / simVolume;
    return { ...t, pnlUsd: Math.round(t.pnlUsd * k * 100) / 100, riskUsd: Math.round(t.riskUsd * k * 100) / 100 };
  });
}

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
function groupBy(trades, keyOf) {
  const g = {};
  for (const t of trades) (g[keyOf(t)] ??= []).push(t);
  return Object.fromEntries(Object.entries(g).sort().map(([k, ts]) => [k, metrics(ts)]));
}
const breakdown = (ts) => ({
  bySide: groupBy(ts, (t) => t.side),
  byStrategy: groupBy(ts, (t) => t.strategy),
  byStrategySide: groupBy(ts, (t) => `${t.strategy}/${t.side}`),
  byRegime: groupBy(ts, (t) => t.regime ?? "null"),
  exitReasons: ts.reduce((o, t) => ({ ...o, [t.exitReason]: (o[t.exitReason] ?? 0) + 1 }), {}),
  top5Removed: metrics([...ts].sort((a, b) => b.pnlUsd - a.pnlUsd).slice(5).sort((a, b) => a.entryTime - b.entryTime)),
});
const monthly = (trades) => {
  const out = {};
  for (const t of trades) { const m = iso(t.entryTime).slice(0, 7); out[m] = Math.round(((out[m] ?? 0) + t.pnlUsd) * 100) / 100; }
  return out;
};

export function runRound5({ m5, m15, pre, plan = PLAN, stress = true }) {
  const base = { volume: plan.volume, maxEntrySpreadPrice: plan.maxEntrySpreadPrice };
  const start = m5[0].openTime;
  const end = m5.at(-1).closeTime;
  const isWin = [start, plan.splitAt];
  const oosWin = [plan.splitAt, end];

  const results = new Map();
  for (const config of gridConfigs()) {
    results.set(configKey(config), { config, trades: simulate({ m15, m5, pre, config: { ...base, ...config } }) });
  }
  const current = results.get(plan.baselineKey);
  const pick = selectStable(results, isWin, plan.minTrainTrades);
  const cand = results.get(pick.key);

  const span = end - start;
  const blocks = Array.from({ length: 7 }, (_, b) => [start + Math.round(span * b / 7), start + Math.round(span * (b + 1) / 7)]);
  const folds = [];
  for (let f = 1; f <= 6; f += 1) {
    const train = [blocks[0][0], blocks[f - 1][1]];
    const test = blocks[f];
    const p = selectStable(results, train, Math.max(10, Math.round(plan.minTrainTrades * f / 4)));
    folds.push({
      fold: f, train: train.map(iso), testWindow: test.map(iso), picked: p?.key ?? null,
      test: p ? metrics(inWindow(results.get(p.key).trades, test)) : null,
      current: metrics(inWindow(current.trades, test)),
      candidate: metrics(inWindow(cand.trades, test)),
    });
  }
  const wfTrades = folds.flatMap((f, i) => (f.picked ? inWindow(results.get(f.picked).trades, blocks[i + 1]) : []));

  const oosCur = inWindow(current.trades, oosWin);
  const oosCand = inWindow(cand.trades, oosWin);
  const window3 = (ts) => ({ full: metrics(ts), inSample: metrics(inWindow(ts, isWin)), outOfSample: metrics(inWindow(ts, oosWin)) });
  const live = (ts) => window3(rescaleToLots(ts, plan.volume, plan.liveLots));

  let sensitivity = null;
  if (stress) {
    const run = (config, extra = {}, m5x = m5) => metrics(inWindow(simulate({ m15, m5: m5x, pre, config: { ...base, ...config, ...extra } }), oosWin));
    const wideSpread = m5.map((b) => ({ ...b, spreadPoints: (Number(b.spreadPoints) || 0) * 1.5 }));
    const both = (extra, m5x) => ({ current: run(current.config, extra, m5x), candidate: run(cand.config, extra, m5x) });
    sensitivity = {
      spreadGate: Object.fromEntries(plan.spreadSensitivity.map((g) => [g === null ? "off" : String(g), both({ maxEntrySpreadPrice: g })])),
      slippage0_30: both({ slippagePrice: 0.3 }),
      commission10: both({ commissionPerLotRoundTurn: 10 }),
      spreadX1_5: both({}, wideSpread),
      allWorse: both({ slippagePrice: 0.3, commissionPerLotRoundTurn: 10 }, wideSpread),
      zeroCommissionSlippage: both({ slippagePrice: 0, commissionPerLotRoundTurn: 0 }),
    };
  }

  const table = [...results.values()].map(({ config, trades }) => ({
    key: configKey(config), config, inSample: metrics(inWindow(trades, isWin)), outOfSample: metrics(inWindow(trades, oosWin)),
  }));

  return {
    generatedAt: new Date().toISOString(),
    plan: { ...plan, splitAt: iso(plan.splitAt) },
    data: { m5Bars: m5.length, m15Bars: m15.length, from: iso(start), to: iso(end) },
    windows: { inSample: isWin.map(iso), outOfSample: oosWin.map(iso) },
    current: { key: plan.baselineKey, ...window3(current.trades), oos: breakdown(oosCur), liveLots: live(current.trades), oosMonthly: monthly(oosCur) },
    candidate: {
      key: pick.key, config: pick.config, inSampleNeighbourMedianPf: Math.round(pick.score * 1000) / 1000,
      ...window3(cand.trades), oos: breakdown(oosCand), liveLots: live(cand.trades), oosMonthly: monthly(oosCand),
    },
    walkForward: { folds, pooled: metrics(wfTrades), pooledBySide: groupBy(wfTrades, (t) => t.side), pooledByRegime: groupBy(wfTrades, (t) => t.regime ?? "null") },
    acceptance: acceptanceOf(metrics(oosCand), folds),
    acceptanceFixedCandidate: acceptanceOf(metrics(oosCand), folds.map((f) => ({ test: f.candidate }))),
    gridOosPfAbove1_2: table.filter((r) => r.outOfSample.trades >= 30 && r.outOfSample.profitFactor > 1.2).map((r) => r.key),
    sensitivity,
    table,
    series: {
      current: current.trades.map((t) => [t.exitTime, t.pnlUsd]),
      candidate: cand.trades.map((t) => [t.exitTime, t.pnlUsd]),
    },
  };
}

const fmt2 = (v) => (Number.isFinite(v) ? v.toFixed(2).replace(".", ",") : "∞");

/** Cumulative P/L lines (USD) with an optional vertical marker (IS/OOS split). */
export function renderEquitySvg(series, lines, { width = 760, height = 320, marker = null } = {}) {
  const cum = Object.fromEntries(lines.map(([k]) => {
    let s = 0;
    return [k, (series[k] ?? []).map(([t, p]) => [t, (s += p)])];
  }));
  const all = Object.values(cum).flat();
  if (!all.length) return "<svg xmlns=\"http://www.w3.org/2000/svg\"/>";
  const t0 = Math.min(...all.map((p) => p[0])), t1 = Math.max(...all.map((p) => p[0]));
  const y0 = Math.min(0, ...all.map((p) => p[1])), y1 = Math.max(0, ...all.map((p) => p[1]));
  const L = 64, R = 16, T = 40, B = 32;
  const x = (t) => L + ((t - t0) / Math.max(1, t1 - t0)) * (width - L - R);
  const y = (v) => T + (1 - (v - y0) / Math.max(1, y1 - y0)) * (height - T - B);
  const grid = Array.from({ length: 6 }, (_, i) => y0 + (i * (y1 - y0)) / 5).map((v) =>
    `<line x1="${L}" x2="${width - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#e5e7eb"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#6b7280">${Math.round(v)}</text>`).join("");
  const paths = lines.map(([k, , c]) => {
    const pts = cum[k];
    if (!pts.length) return "";
    return `<path d="${pts.map(([t, v], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join("")}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>`;
  }).join("");
  const legend = lines.map(([k, label, c], i) => {
    const last = cum[k].at(-1)?.[1] ?? 0;
    const lx = L + i * 300;
    return `<rect x="${lx}" y="10" width="14" height="3" rx="1" fill="${c}"/><text x="${lx + 20}" y="14" font-size="11" fill="#191919">${label}: ${Math.round(last)} USD</text>`;
  }).join("");
  const mk = marker && marker > t0 && marker < t1
    ? `<line x1="${x(marker).toFixed(1)}" x2="${x(marker).toFixed(1)}" y1="${T}" y2="${height - B}" stroke="#6b7280" stroke-dasharray="4 4"/><text x="${(x(marker) + 4).toFixed(1)}" y="${T + 12}" font-size="11" fill="#6b7280">ngoài mẫu →</text>`
    : "";
  const xl = [[t0, "start"], [(t0 + t1) / 2, "middle"], [t1, "end"]].map(([t, a]) => `<text x="${x(t).toFixed(1)}" y="${height - 10}" text-anchor="${a}" font-size="11" fill="#6b7280">${iso(t)}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui,sans-serif"><rect width="100%" height="100%" fill="#fff"/>${grid}<line x1="${L}" x2="${width - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#9ca3af"/>${mk}${paths}${legend}${xl}</svg>\n`;
}

/** Out-of-sample PF heatmap: rows BE/OFF/SL, columns fixed TP. Diverging around PF 1 (red < 1 < blue). */
export function renderPfHeatmapSvg(table, { cell = 54, rowH = 18 } = {}) {
  const tps = GRID.fixedTpPrice;
  const rows = [];
  for (const sl of GRID.maxInitialStopPrice) for (const be of GRID.breakEvenTriggerPrice) for (const off of GRID.breakEvenOffsetPrice) rows.push({ be, off, sl });
  const byKey = new Map(table.map((r) => [r.key, r]));
  const L = 120, T = 44;
  const width = L + cell * tps.length + 16;
  const height = T + rowH * rows.length + 16;
  const color = (pf) => {
    const d = Math.max(-1, Math.min(1, (pf - 1) / 0.3));
    const mix = (a, b, w) => Math.round(a + (b - a) * w);
    const [r, g, b] = d < 0 ? [mix(255, 214, -d), mix(255, 69, -d), mix(255, 65, -d)] : [mix(255, 37, d), mix(255, 125, d), mix(255, 224, d)];
    return `rgb(${r},${g},${b})`;
  };
  const head = tps.map((tp, i) => `<text x="${L + i * cell + cell / 2}" y="${T - 8}" text-anchor="middle" font-size="11" fill="#191919">TP ${tp ?? "tắt"}</text>`).join("");
  const body = rows.map((r, ri) => {
    const yy = T + ri * rowH;
    const label = `<text x="${L - 6}" y="${yy + rowH - 5}" text-anchor="end" font-size="11" fill="#191919">BE${r.be}/OFF${r.off}/SL${r.sl}</text>`;
    const cells = tps.map((tp, i) => {
      const row = byKey.get(configKey({ breakEvenTriggerPrice: r.be, breakEvenOffsetPrice: r.off, maxInitialStopPrice: r.sl, fixedTpPrice: tp }));
      const pf = row?.outOfSample?.profitFactor ?? 0;
      return `<rect x="${L + i * cell + 1}" y="${yy + 1}" width="${cell - 2}" height="${rowH - 2}" fill="${color(pf)}"/><text x="${L + i * cell + cell / 2}" y="${yy + rowH - 5}" text-anchor="middle" font-size="10" fill="#191919">${fmt2(pf)}</text>`;
    }).join("");
    return label + cells;
  }).join("");
  const title = `<text x="8" y="16" font-size="12" fill="#191919">PF ngoài mẫu (đỏ &lt; 1 &lt; xanh)</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui,sans-serif"><rect width="100%" height="100%" fill="#fff"/>${title}${head}${body}</svg>\n`;
}

async function main() {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
  if (!args.m5 || !args.m15) {
    console.error("usage: --m5 <M5.csv> --m15 <M15.csv> [--cache file] [--out file] [--svg-equity file] [--svg-heatmap file]");
    process.exit(2);
  }
  const m5 = loadMt5Bars(args.m5, M5_MS);
  const m15 = loadMt5Bars(args.m15, M15_MS);
  const cacheFile = args.cache ?? ".runtime/backtest/phase7c-replay-cache.json";
  let pre = loadCache(cacheFile, m15, m5);
  if (!pre) {
    pre = await precomputeReplay({ m15, m5, onProgress: (i, n) => console.error(`  ${i}/${n}`) });
    saveCache(cacheFile, pre);
  }
  const report = runRound5({ m5, m15, pre });
  const out = args.out ?? ".runtime/backtest/phase7c-r5.json";
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  if (args["svg-equity"]) {
    fs.writeFileSync(args["svg-equity"], renderEquitySvg(report.series, [
      ["current", "Hiện tại (BE6/OFF0/SL10/TPoff)", "#8a8f98"],
      ["candidate", `Chọn trên trong mẫu (${report.candidate.key})`, "#f47230"],
    ], { marker: PLAN.splitAt }));
  }
  if (args["svg-heatmap"]) fs.writeFileSync(args["svg-heatmap"], renderPfHeatmapSvg(report.table));
  console.log(JSON.stringify({
    current: report.current.outOfSample, candidate: report.candidate.key, oos: report.candidate.outOfSample,
    wf: report.walkForward.pooled, acceptance: report.acceptance, gridOosPfAbove1_2: report.gridOosPfAbove1_2,
  }, null, 2));
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(self).href) await main();
