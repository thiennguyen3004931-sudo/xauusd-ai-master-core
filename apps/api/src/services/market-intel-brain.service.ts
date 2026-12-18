// Brain P3: per-strategy health. Reads the local trade journal (closed trades) and the offline backtest
// dataset, scores each declared strategy and shows the risk-reducing action the brain would take.
// Read-only: it never sends, modifies or closes orders and never changes BOT_MODE, LIVE ARM, lot or strategy.
// OFF unless ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED = true.
import { existsSync, readFileSync } from "node:fs";
import { isJournalEnabled, isStrategyRegistryEnabled, strategyHealthReport, HEALTH_RULE } from "@xauusd/market-intel";
import { openJournal } from "@xauusd/market-intel/journal-store";
import { journalPath as defaultJournalPath } from "./market-intel-journal.service";
import { datasetPath as defaultDatasetPath } from "./market-intel-proposals.service";

type Env = Record<string, string | undefined>;
const SAFETY = { readOnly: true, advisoryOnly: true, orderMutation: false, runtimeMutation: false, botConfigMutation: false } as const;

function loadBacktestTrades(file: string): unknown[] {
  if (!existsSync(file)) return [];
  const d = JSON.parse(readFileSync(file, "utf8")) as { schema?: string; trades?: unknown[] };
  if (d.schema !== "market-intel-proposal-dataset-v1" || !Array.isArray(d.trades)) {
    throw new Error("Dataset backtest không đúng định dạng market-intel-proposal-dataset-v1.");
  }
  return d.trades;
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
    note: "Hành động tự động chỉ được giảm rủi ro và chỉ cho lệnh mới. Bản này chỉ hiển thị; chưa nối vào bot.",
    safety: SAFETY,
  };
}
