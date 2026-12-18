// Brain P3 — per-strategy health report from closed trades, against the strategy's own backtest.
// Advisory only: nothing here sends, modifies or closes orders, or changes runtime / BOT_MODE.
import { STRATEGIES, classifyHealth, autoRiskAction } from "./strategy-registry.mjs";
import { performanceStats } from "./journal-stats.mjs";

export const BRAIN_HEALTH_VERSION = "brain-health-v1";
/** XAUUSD: 1 lot moves 100 USD per 1.00 of price. */
export const USD_PER_PRICE_PER_LOT = 100;
/** Fallback initial stop (price) when a live trade carries no R: the middle of the 6..10 baseline band. */
export const DEFAULT_STOP_PRICE = 8;

/** R of a trade: its own `r` when present, else netPnl / (volume * 100 * stopPrice). */
export function tradeR(trade, { stopPrice = DEFAULT_STOP_PRICE } = {}) {
  const own = Number(trade?.r);
  if (trade?.r !== null && trade?.r !== undefined && Number.isFinite(own)) return own;
  const volume = Number(trade?.volume);
  const pnl = Number(trade?.netPnl);
  if (!(volume > 0) || !Number.isFinite(pnl)) return null;
  return pnl / (volume * USD_PER_PRICE_PER_LOT * stopPrice);
}

/** Expectation from backtest trades: average R and the worst peak-to-trough drawdown in R. */
export function expectationFromTrades(trades, opts) {
  const rs = [...(trades ?? [])].sort((a, b) => a.openedAt - b.openedAt).map((t) => tradeR(t, opts)).filter((r) => r !== null);
  if (!rs.length) return null;
  let eq = 0, peak = 0, dd = 0;
  for (const r of rs) {
    eq += r;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
  }
  return { avgR: round(rs.reduce((s, r) => s + r, 0) / rs.length, 4), maxDrawdownR: round(dd, 2), trades: rs.length };
}

const strategyKey = (t) => String(t?.strategy ?? "").toUpperCase();

/**
 * trades: closed live/demo trades (journal rows). backtestTrades: the same strategies' backtest trades.
 * Returns one entry per declared strategy: health, the auto (risk-reducing) action, and breakdowns.
 */
export function strategyHealthReport({ trades = [], backtestTrades = [], strategies = STRATEGIES, now = Date.now(), stopPrice } = {}) {
  const opts = { stopPrice };
  const entries = strategies.map((s) => {
    const own = trades.filter((t) => strategyKey(t) === s.id);
    const bt = backtestTrades.filter((t) => strategyKey(t) === s.id);
    const expectation = expectationFromTrades(bt, opts);
    const rows = own.map((t) => ({ openedAt: Number(t.openedAt), r: tradeR(t, opts) })).filter((t) => t.r !== null);
    const health = classifyHealth(rows, expectation);
    const noEdge = expectation !== null && expectation.avgR <= 0;
    const reasons = [...health.reasons];
    if (noEdge) reasons.push(`Backtest của chiến lược này có R TB ${expectation.avgR} (chưa có lợi thế).`);
    if (!expectation) reasons.push("Chưa có backtest để so sánh.");
    return {
      strategyId: s.id, label: s.label, stage: s.stage, runtime: s.runtime,
      health: { ...health, reasons }, noEdge, expectation,
      action: autoRiskAction(s, health),
      stats: performanceStats(own),
      byRegime: groupBy(own, (t) => t.productionRegime ?? "UNKNOWN"),
      bySide: groupBy(own, (t) => t.side ?? "UNKNOWN"),
    };
  });
  return { version: BRAIN_HEALTH_VERSION, generatedAt: now, strategies: entries, applyTo: "NEW_POSITIONS_ONLY" };
}

function groupBy(trades, keyOf) {
  const m = new Map();
  for (const t of trades) {
    const k = String(keyOf(t));
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(t);
  }
  return [...m.entries()].map(([key, list]) => ({ key, ...performanceStats(list) })).sort((a, b) => b.trades - a.trades);
}

function round(v, d) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}
