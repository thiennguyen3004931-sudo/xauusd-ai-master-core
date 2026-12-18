// Phase 7C brain risk guard (Brain P5) — the only runtime hook of the market-intel "brain".
//
// Owner decision 17/12/2026: the brain may REDUCE risk on its own; increasing risk needs the owner.
// This guard can only PAUSE NEW ENTRIES of one strategy (TREND or SIDEWAY). It never changes lot,
// SL, TP, BE, trailing, BOT_MODE or LIVE ARM, and never touches open positions.
// A "reduce lot" verdict is stored as a recommendation for the owner only: TREND management
// (1/3 partial, FastMove) is sized from the configured fixed lot, so a per-trade lot change would need
// its own reviewed PR.
//
// Default OFF: no file, or enabled=false -> controllers behave exactly as the frozen baseline.
// Fail closed while the file exists: an unreadable or invalid file blocks new entries.
// A pause is lifted only by resumeStrategy() with an approver (owner), never by a later healthy report.
import fs from "node:fs";
import path from "node:path";
import { writeStateFileAtomicSync } from "./phase7c-atomic-state-write.mjs";

export const BRAIN_RISK_GUARD_SCHEMA = "phase7c-brain-risk-guard-v1";
export const BRAIN_RISK_GUARD_FILE_ENV = "PHASE7C_BRAIN_RISK_GUARD_FILE";
export const BRAIN_RISK_GUARD_DEFAULT_FILE_NAME = "phase7c-brain-risk-guard.json";
export const BRAIN_RISK_GUARD_STRATEGIES = Object.freeze(["TREND", "SIDEWAY"]);

const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function resolveBrainRiskGuardFile(env = process.env) {
  const configured = env?.[BRAIN_RISK_GUARD_FILE_ENV];
  if (typeof configured === "string" && configured.trim()) return path.resolve(configured.trim());
  const runtimeRoot = env?.PHASE7C_RUNTIME_ROOT;
  if (typeof runtimeRoot === "string" && runtimeRoot.trim()) return path.resolve(runtimeRoot.trim(), BRAIN_RISK_GUARD_DEFAULT_FILE_NAME);
  return path.resolve(process.cwd(), ".runtime", BRAIN_RISK_GUARD_DEFAULT_FILE_NAME);
}

function validate(state) {
  if (!isRecord(state) || state.schema !== BRAIN_RISK_GUARD_SCHEMA) return "schema";
  if (typeof state.enabled !== "boolean") return "enabled";
  if (state.strategies !== undefined && !isRecord(state.strategies)) return "strategies";
  return null;
}

/** { exists, valid, state, error } */
export function readBrainRiskGuard(filePath = resolveBrainRiskGuardFile()) {
  if (!fs.existsSync(filePath)) return { exists: false, valid: true, state: null, error: null };
  try {
    const state = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const bad = validate(state);
    return bad ? { exists: true, valid: false, state: null, error: `invalid ${bad}` } : { exists: true, valid: true, state, error: null };
  } catch (error) {
    return { exists: true, valid: false, state: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Called by a controller right before a NEW order. Returns { blocked, reason, ... }; never a lot. */
export function checkBrainRiskGuard({ strategyId, filePath = resolveBrainRiskGuardFile() }) {
  const read = readBrainRiskGuard(filePath);
  if (!read.exists) return { blocked: false, reason: "DISABLED", strategyId };
  if (!read.valid) return { blocked: true, reason: "CONFIG_INVALID", error: read.error, strategyId, filePath };
  if (!read.state.enabled) return { blocked: false, reason: "DISABLED", strategyId };
  const entry = read.state.strategies?.[strategyId];
  if (isRecord(entry) && entry.pauseNewEntries === true) {
    return { blocked: true, reason: "BRAIN_PAUSED", strategyId, since: entry.pausedAt ?? null, detail: entry.reasons ?? [] };
  }
  return { blocked: false, reason: "ACTIVE", strategyId };
}

/**
 * Folds the brain's auto actions into the guard state. Adds pauses only; REDUCE_RISK becomes a
 * recommendation; NONE never lifts an existing pause. Returns the new state plus `changed`.
 */
export function mergeAutoActions(prev, actions, { now = Date.now() } = {}) {
  const base = isRecord(prev) ? prev : { schema: BRAIN_RISK_GUARD_SCHEMA, enabled: true, strategies: {} };
  const strategies = { ...(base.strategies ?? {}) };
  const changed = [];
  const recommendations = [];
  for (const a of actions ?? []) {
    if (!BRAIN_RISK_GUARD_STRATEGIES.includes(a?.strategyId)) continue;
    if (a.action === "PAUSE_NEW_ENTRIES") {
      if (strategies[a.strategyId]?.pauseNewEntries !== true) {
        strategies[a.strategyId] = { pauseNewEntries: true, pausedAt: now, pausedBy: "BRAIN", reasons: a.reasons ?? [] };
        changed.push({ strategyId: a.strategyId, action: "PAUSE_NEW_ENTRIES", reasons: a.reasons ?? [] });
      }
    } else if (a.action === "REDUCE_RISK") {
      recommendations.push({ strategyId: a.strategyId, lotBefore: a.lotBefore ?? null, lotAfter: a.lotAfter ?? null, reasons: a.reasons ?? [], at: now });
    }
  }
  return { ...base, schema: BRAIN_RISK_GUARD_SCHEMA, strategies, recommendations, updatedAt: now, changed };
}

/** Owner-only: lift a pause. */
export function resumeStrategy(prev, strategyId, { approvedBy, now = Date.now() } = {}) {
  if (typeof approvedBy !== "string" || !approvedBy.trim()) throw new Error("Bật lại chiến lược cần chủ dự án duyệt.");
  if (!BRAIN_RISK_GUARD_STRATEGIES.includes(strategyId)) throw new Error(`Chiến lược ${strategyId} không hợp lệ.`);
  const strategies = { ...(prev?.strategies ?? {}) };
  strategies[strategyId] = { ...(strategies[strategyId] ?? {}), pauseNewEntries: false, resumedAt: now, resumedBy: approvedBy.trim() };
  return { ...prev, schema: BRAIN_RISK_GUARD_SCHEMA, strategies, updatedAt: now };
}

export function writeBrainRiskGuard(filePath, state) {
  const { changed: _changed, ...persist } = state ?? {};
  const bad = validate(persist);
  if (bad) throw new Error(`Brain risk guard state invalid: ${bad}`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  return writeStateFileAtomicSync(filePath, `${JSON.stringify(persist, null, 2)}\n`);
}
