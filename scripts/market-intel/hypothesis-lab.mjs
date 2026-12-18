#!/usr/bin/env node
// Brain P4 — evaluate pre-registered hypotheses once on a backtest dataset (offline, read-only).
//
// SAFETY: offline only. Reads JSON files, writes under .runtime/ (git-ignored) or a given --out.
// No broker, no network, no orders, no runtime state.
//
// Usage:
//   node scripts/market-intel/hypothesis-lab.mjs --dataset .runtime/market-intel/proposal-dataset.json \
//        --registry docs/market-intel/hypotheses/2026-12.json [--out .runtime/market-intel/hypothesis-lab.json] [--md report.md]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerHypothesis, evaluateHypothesis, LAB_RULE } from "../../packages/market-intel/src/hypothesis-lab.mjs";

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--")) { out[a.slice(2)] = argv[i + 1]; i += 1; }
  }
  return out;
}

const day = (ms) => (ms == null ? "–" : new Date(ms).toISOString().slice(0, 10));
const s = (x) => `${x.trades} / ${x.profitFactorInfinite ? "∞" : x.profitFactor ?? "–"} / ${x.netPnl}`;

export function runLab({ dataset, registry, evaluatedAt = Date.now() }) {
  if (dataset.schema !== "market-intel-proposal-dataset-v1") throw new Error("Dataset sai định dạng.");
  if (registry.schema !== "brain-hypotheses-v1") throw new Error("Registry sai định dạng.");
  if (registry.hypotheses.length > LAB_RULE.monthlyBudget) throw new Error(`Vượt ngân sách ${LAB_RULE.monthlyBudget} giả thuyết mỗi kỳ.`);
  return registry.hypotheses.map((raw, i) =>
    evaluateHypothesis(registerHypothesis(raw), dataset.trades, { splitAt: dataset.splitAt, testedInWindow: i + 1, seed: 1 + i, evaluatedAt }));
}

export function toMarkdown(results, { dataset, registry }) {
  const lines = [
    `# Phòng thí nghiệm giả thuyết — kỳ ${registry.window}`, "",
    `Dataset: ${dataset.trades.length} lệnh backtest, mốc tách ${day(dataset.splitAt)}. ${registry.note ?? ""}`, "",
    "Cột: lệnh / PF / ròng USD.", "",
    "| Giả thuyết | Chọn: trước → sau | Chưa dùng: trước → sau | Fold dương | p ngẫu nhiên | Bỏ 5 lệnh lời nhất (PF) | Ngưỡng PF | Kết luận |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const r of results) {
    lines.push(`| ${r.hypothesis.id} — ${r.hypothesis.title} | ${s(r.inSample.before)} → ${s(r.inSample.after)} | ${s(r.outOfSample.before)} → ${s(r.outOfSample.after)} | ${r.positiveFolds}/${r.walkForward.length} | ${r.nullPValue} | ${r.withoutTopWinners.profitFactor ?? "–"} | ${r.requiredProfitFactor} | **${r.verdict === "PASS" ? "ĐẠT" : "KHÔNG ĐẠT"}** |`);
  }
  for (const r of results) {
    lines.push("", `## ${r.hypothesis.id}`, "", `Hash đăng ký: \`${r.hypothesis.hash.slice(0, 16)}…\``, "");
    for (const c of r.checks) lines.push(`- ${c.passed ? "✅" : "❌"} ${c.text}`);
    lines.push("", "| Fold | Từ | Đến | Trước | Sau |", "|---|---|---|---|---|");
    for (const f of r.walkForward) lines.push(`| ${f.fold} | ${day(f.from)} | ${day(f.to)} | ${s(f.before)} | ${s(f.after)} |`);
  }
  lines.push("", "Backtest không phải bằng chứng sinh lời. Giả thuyết ĐẠT chỉ được đề xuất chạy bóng/DEMO, không bật LIVE.");
  return lines.join("\n");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.dataset || !args.registry) {
    console.log("Usage: --dataset <proposal-dataset.json> --registry <hypotheses.json> [--out <file.json>] [--md <file.md>]");
    process.exit(2);
  }
  const dataset = JSON.parse(fs.readFileSync(path.resolve(args.dataset), "utf8"));
  const registry = JSON.parse(fs.readFileSync(path.resolve(args.registry), "utf8"));
  const results = runLab({ dataset, registry });
  const out = path.resolve(args.out ?? ".runtime/market-intel/hypothesis-lab.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ registry: registry.window, results }, null, 2));
  const md = toMarkdown(results, { dataset, registry });
  if (args.md) fs.writeFileSync(path.resolve(args.md), md + "\n");
  console.log(md);
}
