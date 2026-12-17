export interface BrainRiskGuardEntry { pauseNewEntries?: boolean; pausedAt?: number; pausedBy?: string; reasons?: string[]; resumedAt?: number; resumedBy?: string }
export interface BrainRiskGuardRecommendation { strategyId: string; lotBefore: number | null; lotAfter: number | null; reasons: string[]; at: number }
export interface BrainRiskGuardState {
  schema: "phase7c-brain-risk-guard-v1"; enabled: boolean; strategies?: Record<string, BrainRiskGuardEntry>;
  recommendations?: BrainRiskGuardRecommendation[]; updatedAt?: number;
}
export interface BrainAutoAction { strategyId: string | null; action: "NONE" | "REDUCE_RISK" | "PAUSE_NEW_ENTRIES"; lotBefore?: number; lotAfter?: number; reasons?: string[] }
export const BRAIN_RISK_GUARD_SCHEMA: "phase7c-brain-risk-guard-v1";
export const BRAIN_RISK_GUARD_FILE_ENV: "PHASE7C_BRAIN_RISK_GUARD_FILE";
export const BRAIN_RISK_GUARD_DEFAULT_FILE_NAME: string;
export const BRAIN_RISK_GUARD_STRATEGIES: readonly string[];
export function resolveBrainRiskGuardFile(env?: Record<string, string | undefined>): string;
export function readBrainRiskGuard(filePath?: string): { exists: boolean; valid: boolean; state: BrainRiskGuardState | null; error: string | null };
export function checkBrainRiskGuard(input: { strategyId: string; filePath?: string }): { blocked: boolean; reason: string; strategyId: string; [k: string]: unknown };
export function mergeAutoActions(prev: BrainRiskGuardState | null, actions: BrainAutoAction[], opts?: { now?: number }): BrainRiskGuardState & { changed: Array<{ strategyId: string; action: string; reasons: string[] }> };
export function resumeStrategy(prev: BrainRiskGuardState, strategyId: string, opts: { approvedBy: string; now?: number }): BrainRiskGuardState;
export function writeBrainRiskGuard(filePath: string, state: BrainRiskGuardState): unknown;
