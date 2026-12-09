export interface Phase7CAccountGuardConfig {
  enabled: boolean;
  maxDrawdownPercent: number;
  rollingLossPercent: number;
  rollingWindowDays: number;
  maxConsecutiveLosses: number;
  lossCooldownHours: number;
}

export interface Phase7CAccountGuardDecision {
  blocked: boolean;
  reason:
    | "DISABLED"
    | "WITHIN_LIMITS"
    | "ACCOUNT_DRAWDOWN_LIMIT"
    | "ROLLING_LOSS_LIMIT"
    | "CONSECUTIVE_LOSS_COOLDOWN"
    | "ACCOUNT_GUARD_DATA_UNAVAILABLE";
  detail?: string;
  [key: string]: unknown;
}

export interface Phase7CClosedBotPosition {
  positionId: string;
  netPnl: number;
  closeTime: number;
}

export declare const ACCOUNT_GUARD_STATE_FILE_ENV: "ZIQ_PHASE7C_ACCOUNT_GUARD_STATE_FILE";
export declare const ACCOUNT_GUARD_STATE_FILE_NAME: string;
export declare const ACCOUNT_GUARD_DEFAULTS: Readonly<Phase7CAccountGuardConfig>;

export function resolveAccountGuardConfig(env?: Record<string, string | undefined>): Phase7CAccountGuardConfig;
export function resolveAccountGuardStateFile(env?: Record<string, string | undefined>, cwd?: string): string;
export function summarizeClosedBotPositions(deals: readonly unknown[], botMagicNumbers: Iterable<number>): Phase7CClosedBotPosition[];
export function evaluateAccountGuard(input: {
  config: Phase7CAccountGuardConfig;
  positions: readonly Phase7CClosedBotPosition[];
  equity: number;
  peakEquity: number;
  nowMs: number;
}): Phase7CAccountGuardDecision;
export function updatePeakEquity(input: { stateFile: string; accountLogin: unknown; equity: number; nowMs: number }): number;
export function checkAccountGuard(input: {
  config: Phase7CAccountGuardConfig;
  stateFile?: string;
  accountLogin: unknown;
  equity: number;
  nowMs: number;
  botMagicNumbers: Iterable<number>;
  fetchDeals: (fromMs: number, toMs: number) => Promise<unknown>;
}): Promise<Phase7CAccountGuardDecision>;
