// Brain P3: per-strategy health. Reads the local trade journal (closed trades) and the offline backtest
// dataset, scores each declared strategy and shows the risk-reducing action the brain would take.
// Read-only: it never sends, modifies or closes orders and never changes BOT_MODE, LIVE ARM, lot or strategy.
// OFF unless ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED = true.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isJournalEnabled, isStrategyRegistryEnabled, strategyHealthReport, weeklyInsight, regimeAllocation, HEALTH_RULE } from "@xauusd/market-intel";
import { openJournal } from "@xauusd/market-intel/journal-store";
import { journalPath as defaultJournalPath } from "./market-intel-journal.service";
import { datasetPath as defaultDatasetPath } from "./market-intel-proposals.service";
import {
  BRAIN_RISK_GUARD_SCHEMA,
  mergeAutoActions,
  readBrainRiskGuard,
  resolveBrainRiskGuardFile,
  resumeStrategy,
  writeBrainRiskGuard,
  type BrainAutoAction,
} from "../../../../scripts/phase7c-brain-risk-guard.mjs";
import { notifyTelegram } from "./market-intel-telegram";
import { weeklyInsightText } from "./market-intel-brain-llm.service";

type Env = Record<string, string | undefined>;
const SAFETY = { readOnly: true, advisoryOnly: true, orderMutation: false, runtimeMutation: false, botConfigMutation: false } as const;

function loadBacktestDataset(file: string): { trades: unknown[]; splitAt: number | null } {
  if (!existsSync(file)) return { trades: [], splitAt: null };
  const d = JSON.parse(readFileSync(file, "utf8")) as { schema?: string; trades?: unknown[]; splitAt?: number };
  if (d.schema !== "market-intel-proposal-dataset-v1" || !Array.isArray(d.trades)) {
    throw new Error("Dataset backtest không đúng định dạng market-intel-proposal-dataset-v1.");
  }
  return { trades: d.trades, splitAt: Number.isFinite(Number(d.splitAt)) ? Number(d.splitAt) : null };
}

function loadBacktestTrades(file: string): unknown[] {
  return loadBacktestDataset(file).trades;
}

export async function getBrainHealth({
  env = process.env, journalPath = defaultJournalPath(env), datasetPath = defaultDatasetPath(env), now = Date.now(),
}: { env?: Env; journalPath?: string; datasetPath?: string; now?: number } = {}) {
  if (!isStrategyRegistryEnabled(env)) return { enabled: false as const, safety: SAFETY };
  const backtestTrades = loadBacktestTrades(datasetPath);
  let trades: unknown[] = [];
  const journalOn = isJournalEnabled(env) && existsSync(journalPath);
  if (journalOn) {
    const journal = await openJournal(journalPath);
    try { trades = journal.listTrades({ since: null }); } finally { journal.close(); }
  }
  const report = strategyHealthReport({ trades: trades as never[], backtestTrades: backtestTrades as never[], now });
  return {
    enabled: true as const,
    ...report,
    sources: { journalTrades: trades.length, journalEnabled: journalOn, backtestTrades: backtestTrades.length },
    rule: HEALTH_RULE,
    note: "Hành động tự động chỉ được giảm rủi ro và chỉ cho lệnh mới. Bot chỉ thi hành việc tạm dừng khi bật ZIQ_BRAIN_AUTO_RISK_REDUCE_ENABLED; giảm lot luôn là đề xuất cho chủ dự án.",
    safety: SAFETY,
  };
}

// ---- Brain P5: automatic risk reduction (owner decision 17/12/2026) ----
// Writes only the brain risk guard file. The controllers read it right before a new order and can only
// pause new entries of a strategy. A "reduce lot" verdict is kept as a recommendation for the owner.
// A pause is lifted only by the owner (resumeBrainStrategy). OFF unless ZIQ_BRAIN_AUTO_RISK_REDUCE_ENABLED = true
// (and the registry flag).

export const BRAIN_AUTO_RISK_FLAG = "ZIQ_BRAIN_AUTO_RISK_REDUCE_ENABLED";

export function isBrainAutoRiskEnabled(env: Env = process.env): boolean {
  return isStrategyRegistryEnabled(env) && String(env[BRAIN_AUTO_RISK_FLAG] ?? "").trim().toLowerCase() === "true";
}

export async function runBrainAutoRisk({
  env = process.env, guardFile = resolveBrainRiskGuardFile(env), now = Date.now(), notify = (t: string) => notifyTelegram(t, env),
  health,
}: { env?: Env; guardFile?: string; now?: number; notify?: (text: string) => Promise<void>; health?: Awaited<ReturnType<typeof getBrainHealth>> } = {}) {
  if (!isBrainAutoRiskEnabled(env)) return { enabled: false as const };
  const report = health ?? (await getBrainHealth({ env, now }));
  if (!report.enabled) return { enabled: false as const };
  const prev = readBrainRiskGuard(guardFile);
  if (!prev.valid) {
    await notify(`⚠️ Bộ não: file khoá rủi ro không đọc được (${prev.error}). Bot đang chặn lệnh mới cho tới khi sửa file.`).catch(() => undefined);
    return { enabled: true as const, written: false, error: prev.error };
  }
  const actions: BrainAutoAction[] = report.strategies
    .filter((s) => s.runtime)
    .map((s) => ({ strategyId: s.strategyId, action: s.action.action, lotBefore: s.action.lotBefore, lotAfter: s.action.lotAfter, reasons: s.health.reasons }));
  const base = prev.state ?? { schema: BRAIN_RISK_GUARD_SCHEMA, enabled: true, strategies: {} };
  const next = mergeAutoActions({ ...base, enabled: true }, actions, { now });
  const { changed, ...state } = next;
  writeBrainRiskGuard(guardFile, state);
  for (const c of changed) {
    await notify(`🧠 Bộ não đã TẠM DỪNG lệnh mới của ${c.strategyId} (lệnh đang mở giữ nguyên quản lý).\nLý do: ${c.reasons.join(" ")}\nBật lại cần chủ dự án duyệt trên web.`).catch(() => undefined);
  }
  const previousRecs = new Set((prev.state?.recommendations ?? []).map((r) => `${r.strategyId}:${r.lotAfter}`));
  for (const r of state.recommendations ?? []) {
    if (previousRecs.has(`${r.strategyId}:${r.lotAfter}`)) continue;
    await notify(`🧠 Bộ não đề xuất giảm lot ${r.strategyId}: ${r.lotBefore} → ${r.lotAfter} cho lệnh mới.\nLý do: ${r.reasons.join(" ")}\nBộ não không tự đổi lot; chủ dự án đổi trong cài đặt lot nếu đồng ý.`).catch(() => undefined);
  }
  return { enabled: true as const, written: true, changed, recommendations: state.recommendations ?? [] };
}

export function getBrainRiskGuard({ env = process.env, guardFile = resolveBrainRiskGuardFile(env) }: { env?: Env; guardFile?: string } = {}) {
  const read = readBrainRiskGuard(guardFile);
  return { autoEnabled: isBrainAutoRiskEnabled(env), ...read, safety: SAFETY };
}

export function resumeBrainStrategy({
  env = process.env, guardFile = resolveBrainRiskGuardFile(env), strategyId, approvedBy, now = Date.now(),
}: { env?: Env; guardFile?: string; strategyId: string; approvedBy: string; now?: number }) {
  const read = readBrainRiskGuard(guardFile);
  if (!read.valid) throw new Error(`File khoá rủi ro không hợp lệ: ${read.error}`);
  if (!read.state) throw new Error("Chưa có file khoá rủi ro.");
  const next = resumeStrategy(read.state, strategyId, { approvedBy, now });
  writeBrainRiskGuard(guardFile, next);
  return { resumed: strategyId, state: next };
}

let autoRiskTimer: ReturnType<typeof setInterval> | null = null;
export function startBrainAutoRiskScheduler(env: Env = process.env): boolean {
  if (!isBrainAutoRiskEnabled(env) || autoRiskTimer) return false;
  const tick = () => {
    void runBrainAutoRisk({ env }).catch((error) => {
      console.warn(`BRAIN_AUTO_RISK=ERROR|${error instanceof Error ? error.message : String(error)}`);
    });
  };
  autoRiskTimer = setInterval(tick, 60 * 60_000);
  autoRiskTimer.unref?.();
  setTimeout(tick, 90_000).unref?.();
  return true;
}

// ---- Brain P6: weekly insight (deterministic text from P3 health + P4 lab results) ----
export function hypothesisLabResultPath(env: Env = process.env): string {
  const configured = env.ZIQ_BRAIN_HYPOTHESIS_LAB_RESULT?.trim();
  if (configured) return path.resolve(configured);
  const root = env.PHASE7C_RUNTIME_ROOT?.trim();
  return root ? path.resolve(root, "market-intel", "hypothesis-lab.json") : path.resolve(process.cwd(), ".runtime", "market-intel", "hypothesis-lab.json");
}

function loadLabResults(file: string): unknown[] {
  if (!existsSync(file)) return [];
  const d = JSON.parse(readFileSync(file, "utf8")) as { results?: unknown[] };
  return Array.isArray(d.results) ? d.results : [];
}

export async function getBrainInsight({ env = process.env, labFile = hypothesisLabResultPath(env), now = Date.now(), ...rest }: { env?: Env; labFile?: string; now?: number; journalPath?: string; datasetPath?: string } = {}) {
  const health = await getBrainHealth({ env, now, ...rest });
  if (!health.enabled) return { enabled: false as const };
  const dataset = loadBacktestDataset(rest.datasetPath ?? defaultDatasetPath(env));
  const allocation = dataset.splitAt !== null && dataset.trades.length
    ? regimeAllocation({ trades: dataset.trades as never[], splitAt: dataset.splitAt })
    : null;
  return { enabled: true as const, ...weeklyInsight({ health: health as never, lab: loadLabResults(labFile), allocation, now }), allocation, safety: SAFETY };
}

let insightTimer: ReturnType<typeof setInterval> | null = null;
export function startBrainWeeklyInsight(env: Env = process.env, notify = (t: string) => notifyTelegram(t, env)): boolean {
  if (!isStrategyRegistryEnabled(env) || String(env.ZIQ_BRAIN_WEEKLY_INSIGHT_TELEGRAM ?? "").trim().toLowerCase() !== "true" || insightTimer) return false;
  let lastSentWeek = -1;
  const tick = () => {
    const week = Math.floor(Date.now() / (7 * 86_400_000));
    if (week === lastSentWeek) return;
    lastSentWeek = week;
    void getBrainInsight({ env }).then(async (r) => {
      if (!r.enabled) return undefined;
      // Optional LLM rewrite (default OFF, cheapest model, once a week); falls back to the deterministic text.
      const out = await weeklyInsightText(r.text, { env });
      console.log(out.llm.ok
        ? `BRAIN_INSIGHT_LLM=OK|MODEL=${out.llm.model}|IN=${out.llm.usage.input_tokens ?? "?"}|OUT=${out.llm.usage.output_tokens ?? "?"}`
        : `BRAIN_INSIGHT_LLM=SKIPPED|${out.llm.reason}`);
      return notify(out.text);
    }).catch((error) => {
      console.warn(`BRAIN_INSIGHT=ERROR|${error instanceof Error ? error.message : String(error)}`);
    });
  };
  insightTimer = setInterval(tick, 6 * 60 * 60_000);
  insightTimer.unref?.();
  setTimeout(tick, 120_000).unref?.();
  return true;
}
