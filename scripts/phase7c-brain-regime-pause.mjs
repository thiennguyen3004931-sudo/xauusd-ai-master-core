// Phase 7C brain regime pause (Brain M6 runtime hook).
//
// Owner decision 20/12/2026: pause NEW TREND entries while the H1/H4 template-library regime is
// TRANSITION (the only suggestion of regime-allocator v1, see
// docs/research/brain-regime-allocator-2026-12-report.md). Test on DEMO first.
//
// This hook can only BLOCK a new entry. It never changes lot, SL, TP, BE, trailing, BOT_MODE or
// LIVE ARM and never touches open positions. It loosens no existing gate.
//
// Default OFF: unless PHASE7C_BRAIN_REGIME_PAUSE_ENABLED is exactly "true", it returns at once and
// fetches nothing, so the controller behaves exactly as the frozen baseline.
// Fail closed while ON: if the H1/H4 bars can't be read or are too short, the new entry is blocked.
import { classifyMarket } from "../packages/market-intel/src/classifier.mjs";

export const BRAIN_REGIME_PAUSE_ENV = "PHASE7C_BRAIN_REGIME_PAUSE_ENABLED";
export const BRAIN_REGIME_PAUSE_VERSION = "brain-regime-pause-v1";
/** Strategy -> regimes in which its new entries are paused. From regime-allocator v1. */
export const BRAIN_REGIME_PAUSE_RULES = Object.freeze({ TREND: Object.freeze(["TRANSITION"]) });
/** Same history length as the market-intel snapshot (enough for EMA200 + slope on H1 and H4). */
export const BRAIN_REGIME_PAUSE_BARS = 400;

const PERIOD_MS = { H1: 60 * 60_000, H4: 4 * 60 * 60_000 };

function closedBars(raw, timeframe, now) {
  if (!Array.isArray(raw)) throw new Error(`${timeframe} bars are not a list`);
  return raw
    .map((b) => ({
      openTime: Number(b.openTime ?? Number(b.closeTime) - PERIOD_MS[timeframe]),
      closeTime: Number(b.closeTime),
      open: Number(b.open), high: Number(b.high), low: Number(b.low), close: Number(b.close),
    }))
    .filter((b) => Number.isFinite(b.close) && Number.isFinite(b.closeTime) && b.closeTime <= now)
    .sort((a, b) => a.openTime - b.openTime);
}

/**
 * Called by the TREND controller right before a NEW order, after the brain risk guard.
 * loadBars(timeframe, count) returns bridge candles. Returns { blocked, reason, ... }; never a lot.
 */
export async function checkBrainRegimePause({ strategyId, loadBars, env = process.env, now = Date.now() }) {
  if (env?.[BRAIN_REGIME_PAUSE_ENV] !== "true") return { blocked: false, reason: "DISABLED", strategyId };
  const paused = BRAIN_REGIME_PAUSE_RULES[strategyId];
  if (!paused) return { blocked: false, reason: "NO_RULE", strategyId };
  try {
    const [rawH4, rawH1] = await Promise.all([loadBars("H4", BRAIN_REGIME_PAUSE_BARS), loadBars("H1", BRAIN_REGIME_PAUSE_BARS)]);
    const h4 = closedBars(rawH4, "H4", now);
    const h1 = closedBars(rawH1, "H1", now);
    if (!h4.length || !h1.length) throw new Error("no closed H1/H4 bars");
    const c = classifyMarket({ h4, h1 });
    if (c.h1?.reasons?.includes("INSUFFICIENT_DATA")) throw new Error(`H1 history too short (${h1.length} bars)`);
    const base = { strategyId, regime: c.state, h4: c.h4?.state ?? null, h1: c.h1?.state ?? null, asOfH1: h1.at(-1).closeTime, version: BRAIN_REGIME_PAUSE_VERSION };
    return paused.includes(c.state) ? { ...base, blocked: true, reason: "REGIME_PAUSED" } : { ...base, blocked: false, reason: "REGIME_ALLOWED" };
  } catch (error) {
    return { blocked: true, reason: "REGIME_UNAVAILABLE", strategyId, error: error instanceof Error ? error.message : String(error), version: BRAIN_REGIME_PAUSE_VERSION };
  }
}
