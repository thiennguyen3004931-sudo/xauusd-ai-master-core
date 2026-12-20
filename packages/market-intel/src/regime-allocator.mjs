// Brain M6 — regime allocator. For each runtime strategy x H1/H4 library regime, compares the
// backtest before and after the split date and suggests pausing a strategy in a regime only when
// it loses in BOTH halves with enough trades. It never suggests adding risk (owner decision
// 17/12/2026: the brain may reduce risk on its own; any increase needs the owner's approval).
// Advisory only: nothing here sends, modifies or closes orders, or changes runtime / BOT_MODE.
import { STRATEGIES } from "./strategy-registry.mjs";
import { performanceStats } from "./journal-stats.mjs";

export const REGIME_ALLOCATOR_VERSION = "regime-allocator-v1";

/** Fixed for v1. Note: chosen after a first look at the 2023-2026 cell stats, so that dataset is not a blind test of this rule. Change only with a new version. */
export const ALLOCATOR_RULE = Object.freeze({
  /** Each half (before and after the split) needs at least this many trades. */
  minTradesPerHalf: 30,
  /** Both halves must have PF below this to suggest a pause. */
  pauseBelowProfitFactor: 0.9,
});

const avgR = (trades) => {
  const rs = trades.map((t) => Number(t.r)).filter(Number.isFinite);
  return rs.length ? Math.round((rs.reduce((s, v) => s + v, 0) / rs.length) * 1000) / 1000 : null;
};

function half(trades) {
  const s = performanceStats(trades);
  return { trades: s.trades, profitFactor: s.profitFactor, profitFactorInfinite: s.profitFactorInfinite, netPnl: s.netPnl, avgR: avgR(trades) };
}

const losing = (h) => !h.profitFactorInfinite && h.profitFactor !== null && h.profitFactor < ALLOCATOR_RULE.pauseBelowProfitFactor;

/**
 * trades: backtest trades with { strategy, libraryState, openedAt, netPnl, r }.
 * splitAt: ms timestamp separating the halves (the dataset's own split).
 */
export function regimeAllocation({ trades = [], splitAt, strategies = STRATEGIES } = {}) {
  if (!Number.isFinite(Number(splitAt))) throw new Error("regimeAllocation cần splitAt (mốc tách dữ liệu).");
  const runtimeIds = new Set(strategies.filter((s) => s.runtime).map((s) => s.id));
  const groups = new Map();
  for (const t of trades) {
    const strategyId = String(t?.strategy ?? "").toUpperCase();
    const regime = t?.libraryState;
    if (!runtimeIds.has(strategyId) || !regime) continue;
    const key = `${strategyId}|${regime}`;
    if (!groups.has(key)) groups.set(key, { strategyId, regime, before: [], after: [] });
    groups.get(key)[Number(t.openedAt) < Number(splitAt) ? "before" : "after"].push(t);
  }
  const cells = [...groups.values()]
    .sort((a, b) => a.strategyId.localeCompare(b.strategyId) || String(a.regime).localeCompare(String(b.regime)))
    .map(({ strategyId, regime, before, after }) => {
      const inSample = half(before);
      const outOfSample = half(after);
      let verdict = "KEEP";
      let reason;
      if (inSample.trades < ALLOCATOR_RULE.minTradesPerHalf || outOfSample.trades < ALLOCATOR_RULE.minTradesPerHalf) {
        verdict = "INSUFFICIENT";
        reason = `Chưa đủ ${ALLOCATOR_RULE.minTradesPerHalf} lệnh mỗi nửa (${inSample.trades} / ${outOfSample.trades}).`;
      } else if (losing(inSample) && losing(outOfSample)) {
        verdict = "PAUSE_SUGGESTED";
        reason = `Lỗ ở cả hai nửa: PF ${inSample.profitFactor} (${inSample.trades} lệnh) và ${outOfSample.profitFactor} (${outOfSample.trades} lệnh), dưới ${ALLOCATOR_RULE.pauseBelowProfitFactor}.`;
      } else {
        reason = `Không lỗ nhất quán ở cả hai nửa (PF ${inSample.profitFactor ?? "–"} / ${outOfSample.profitFactor ?? "–"}).`;
      }
      return { strategyId, regime, inSample, outOfSample, verdict, reason };
    });
  const suggestions = cells
    .filter((c) => c.verdict === "PAUSE_SUGGESTED")
    .map((c) => ({ strategyId: c.strategyId, regime: c.regime, riskDirection: "REDUCE", reason: c.reason }));
  return {
    version: REGIME_ALLOCATOR_VERSION,
    rule: ALLOCATOR_RULE,
    splitAt: Number(splitAt),
    cells,
    suggestions,
    note: "Chỉ đề xuất giảm rủi ro (tạm dừng chiến lược trong một regime); bộ phân bổ không tăng rủi ro. Backtest không phải bằng chứng sinh lời.",
  };
}
