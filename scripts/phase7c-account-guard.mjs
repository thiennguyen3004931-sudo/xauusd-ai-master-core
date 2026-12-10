// Phase 7C account guard — automatic kill-switch for NEW entries (TREND and SIDEWAY).
//
// Blocks a new position when any of these is true:
//   1. Equity drawdown from the stored equity peak >= maxDrawdownPercent.
//      This block does NOT clear by itself: the operator must review and reset
//      the peak (delete the state file or edit peakEquity). It is the kill-switch.
//   2. Realized bot P/L over the last rollingWindowDays <= -rollingLossPercent of
//      the peak. Clears by itself as losing trades leave the window.
//   3. The last maxConsecutiveLosses closed bot positions all lost, and the last
//      loss closed less than lossCooldownHours ago. Clears after the cooldown.
//
// Open positions are never touched: SL/BE/partial/trailing continue as before.
//
// Fail closed: invalid configuration throws at controller start; missing equity,
// unreadable deal history or an unwritable state file blocks new entries.
//
// The peak is stored per account login, so switching DEMO <-> LIVE (or to
// another login) starts a fresh peak instead of comparing different accounts.

import fs from "node:fs";
import path from "node:path";

export const ACCOUNT_GUARD_STATE_FILE_ENV = "ZIQ_PHASE7C_ACCOUNT_GUARD_STATE_FILE";
export const ACCOUNT_GUARD_STATE_FILE_NAME = "phase7c-account-guard-state.json";

export const ACCOUNT_GUARD_DEFAULTS = Object.freeze({
  enabled: true,
  maxDrawdownPercent: 20,
  rollingLossPercent: 10,
  rollingWindowDays: 7,
  maxConsecutiveLosses: 5,
  lossCooldownHours: 12,
});

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function parseBool(raw, fallback, name) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const value = String(raw).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  throw new Error(`${name} must be true or false.`);
}

function parseNumber(raw, fallback, name, { min, max, integer = false }) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const value = Number(String(raw).trim());
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`${name} must be ${integer ? "an integer " : ""}between ${min} and ${max}.`);
  }
  return value;
}

/** Reads the guard limits from env. Throws on any invalid value (fail closed at start). */
export function resolveAccountGuardConfig(env = process.env) {
  return Object.freeze({
    enabled: parseBool(env.ZIQ_PHASE7C_ACCOUNT_GUARD_ENABLED, ACCOUNT_GUARD_DEFAULTS.enabled, "ZIQ_PHASE7C_ACCOUNT_GUARD_ENABLED"),
    maxDrawdownPercent: parseNumber(env.ZIQ_PHASE7C_ACCOUNT_GUARD_MAX_DD_PERCENT, ACCOUNT_GUARD_DEFAULTS.maxDrawdownPercent, "ZIQ_PHASE7C_ACCOUNT_GUARD_MAX_DD_PERCENT", { min: 1, max: 50 }),
    rollingLossPercent: parseNumber(env.ZIQ_PHASE7C_ACCOUNT_GUARD_ROLLING_LOSS_PERCENT, ACCOUNT_GUARD_DEFAULTS.rollingLossPercent, "ZIQ_PHASE7C_ACCOUNT_GUARD_ROLLING_LOSS_PERCENT", { min: 0.5, max: 50 }),
    rollingWindowDays: parseNumber(env.ZIQ_PHASE7C_ACCOUNT_GUARD_ROLLING_DAYS, ACCOUNT_GUARD_DEFAULTS.rollingWindowDays, "ZIQ_PHASE7C_ACCOUNT_GUARD_ROLLING_DAYS", { min: 1, max: 31, integer: true }),
    maxConsecutiveLosses: parseNumber(env.ZIQ_PHASE7C_ACCOUNT_GUARD_MAX_CONSECUTIVE_LOSSES, ACCOUNT_GUARD_DEFAULTS.maxConsecutiveLosses, "ZIQ_PHASE7C_ACCOUNT_GUARD_MAX_CONSECUTIVE_LOSSES", { min: 2, max: 50, integer: true }),
    lossCooldownHours: parseNumber(env.ZIQ_PHASE7C_ACCOUNT_GUARD_LOSS_COOLDOWN_HOURS, ACCOUNT_GUARD_DEFAULTS.lossCooldownHours, "ZIQ_PHASE7C_ACCOUNT_GUARD_LOSS_COOLDOWN_HOURS", { min: 1, max: 168 }),
  });
}

/** Same runtime-root rule as the daily P/L stop, so TREND and SIDEWAY share one peak. */
export function resolveAccountGuardStateFile(env = process.env, cwd = process.cwd()) {
  const configured = env?.[ACCOUNT_GUARD_STATE_FILE_ENV];
  if (typeof configured === "string" && configured.trim()) return path.resolve(configured.trim());
  const runtimeRoot = env?.PHASE7C_RUNTIME_ROOT;
  if (typeof runtimeRoot === "string" && runtimeRoot.trim()) {
    return path.resolve(runtimeRoot.trim(), ACCOUNT_GUARD_STATE_FILE_NAME);
  }
  const demoDir = env?.PHASE7B_DEMO_WORK_DIR;
  if (typeof demoDir === "string" && demoDir.trim()) {
    return path.resolve(demoDir.trim(), "..", ACCOUNT_GUARD_STATE_FILE_NAME);
  }
  return path.resolve(cwd, ".runtime", ACCOUNT_GUARD_STATE_FILE_NAME);
}

/**
 * Groups broker deals into closed bot positions.
 * A position belongs to the bot when any of its trading deals carries a bot magic
 * (broker SL/TP exits keep the position magic; bridge closes may use another one).
 * Callers pass only history taken while no bot position is open.
 */
export function summarizeClosedBotPositions(deals, botMagicNumbers) {
  const magics = new Set(Array.from(botMagicNumbers, Number));
  const byPosition = new Map();
  for (const deal of Array.isArray(deals) ? deals : []) {
    if (!deal || deal.isTradingDeal !== true) continue;
    const id = String(deal.positionId ?? "");
    if (!id || id === "0") continue;
    const row = byPosition.get(id) ?? { positionId: id, owned: false, hasExit: false, netPnl: 0, closeTime: 0 };
    if (magics.has(Number(deal.magic))) row.owned = true;
    const entry = String(deal.entry ?? "").toUpperCase();
    if (entry === "OUT" || entry === "OUT_BY" || entry === "INOUT") row.hasExit = true;
    row.netPnl += Number(deal.netPnl) || 0;
    row.closeTime = Math.max(row.closeTime, Number(deal.timestamp) || 0);
    byPosition.set(id, row);
  }
  return [...byPosition.values()]
    .filter((row) => row.owned && row.hasExit)
    .map(({ positionId, netPnl, closeTime }) => ({ positionId, netPnl, closeTime }))
    .sort((a, b) => a.closeTime - b.closeTime);
}

/** Pure decision. `positions` = closed bot positions inside the rolling window, oldest first. */
export function evaluateAccountGuard({ config, positions, equity, peakEquity, nowMs }) {
  if (!config.enabled) return { blocked: false, reason: "DISABLED" };
  if (!(Number.isFinite(equity) && equity > 0) || !(Number.isFinite(peakEquity) && peakEquity > 0)) {
    return { blocked: true, reason: "ACCOUNT_GUARD_DATA_UNAVAILABLE", detail: "equity or peak equity is missing" };
  }
  if (!Array.isArray(positions) || !Number.isFinite(nowMs)) {
    return { blocked: true, reason: "ACCOUNT_GUARD_DATA_UNAVAILABLE", detail: "deal history is missing" };
  }

  const drawdownPercent = Math.max(0, (peakEquity - equity) / peakEquity * 100);
  const windowStart = nowMs - config.rollingWindowDays * DAY_MS;
  const rollingPnl = positions
    .filter((row) => row.closeTime >= windowStart)
    .reduce((sum, row) => sum + row.netPnl, 0);
  const rollingLossLimitUsd = peakEquity * config.rollingLossPercent / 100;

  let streak = 0;
  for (let i = positions.length - 1; i >= 0 && positions[i].netPnl < 0; i -= 1) streak += 1;
  const lastLossAt = streak > 0 ? positions[positions.length - 1].closeTime : null;

  const metrics = {
    equity,
    peakEquity,
    drawdownPercent: Math.round(drawdownPercent * 100) / 100,
    rollingPnl: Math.round(rollingPnl * 100) / 100,
    rollingLossLimitUsd: Math.round(rollingLossLimitUsd * 100) / 100,
    consecutiveLosses: streak,
    lastLossAt,
  };

  if (drawdownPercent >= config.maxDrawdownPercent - 1e-9) {
    return { blocked: true, reason: "ACCOUNT_DRAWDOWN_LIMIT", resetRequired: true, ...metrics };
  }
  if (-rollingPnl >= rollingLossLimitUsd - 1e-9) {
    return { blocked: true, reason: "ROLLING_LOSS_LIMIT", ...metrics };
  }
  if (
    streak >= config.maxConsecutiveLosses &&
    lastLossAt !== null &&
    nowMs - lastLossAt < config.lossCooldownHours * HOUR_MS
  ) {
    return {
      blocked: true,
      reason: "CONSECUTIVE_LOSS_COOLDOWN",
      cooldownUntil: lastLossAt + config.lossCooldownHours * HOUR_MS,
      ...metrics,
    };
  }
  return { blocked: false, reason: "WITHIN_LIMITS", ...metrics };
}

function readPeakState(stateFile) {
  try {
    const value = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    throw new Error("state must be a JSON object");
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

/** Raises the stored peak to the current equity (per login) and returns the peak to use. */
export function updatePeakEquity({ stateFile, accountLogin, equity, nowMs }) {
  const login = Number(accountLogin);
  if (!Number.isSafeInteger(login) || login <= 0) throw new Error("account login is missing");
  if (!(Number.isFinite(equity) && equity > 0)) throw new Error("account equity is missing");
  const current = readPeakState(stateFile);
  const stored = current && Number(current.accountLogin) === login && Number(current.peakEquity) > 0
    ? Number(current.peakEquity)
    : null;
  const peakEquity = stored === null ? equity : Math.max(stored, equity);
  if (peakEquity !== stored) {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const temp = `${stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify({ version: 1, accountLogin: login, peakEquity, updatedAt: nowMs }, null, 2)}\n`, "utf8");
    fs.renameSync(temp, stateFile);
  }
  return peakEquity;
}

/**
 * Controller-side pre-entry gate.
 *   fetchDeals(fromMs, toMs) -> broker deal rows (bridge /v1/history/deals)
 */
export async function checkAccountGuard({
  config,
  stateFile = resolveAccountGuardStateFile(),
  accountLogin,
  equity,
  nowMs,
  botMagicNumbers,
  fetchDeals,
}) {
  if (!config.enabled) return { blocked: false, reason: "DISABLED" };
  try {
    const peakEquity = updatePeakEquity({ stateFile, accountLogin, equity: Number(equity), nowMs });
    const fromMs = nowMs - config.rollingWindowDays * DAY_MS;
    const deals = await fetchDeals(fromMs, nowMs);
    if (!Array.isArray(deals)) throw new Error("deal history response is not an array");
    const positions = summarizeClosedBotPositions(deals, botMagicNumbers);
    return evaluateAccountGuard({ config, positions, equity: Number(equity), peakEquity, nowMs });
  } catch (error) {
    return {
      blocked: true,
      reason: "ACCOUNT_GUARD_DATA_UNAVAILABLE",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}
