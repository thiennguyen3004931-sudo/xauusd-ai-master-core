export const BRAIN_REGIME_PAUSE_ENV: "PHASE7C_BRAIN_REGIME_PAUSE_ENABLED";
export const BRAIN_REGIME_PAUSE_VERSION: string;
export const BRAIN_REGIME_PAUSE_RULES: Readonly<Record<string, readonly string[]>>;
export const BRAIN_REGIME_PAUSE_BARS: number;
export interface BrainRegimePauseResult {
  blocked: boolean;
  reason: "DISABLED" | "NO_RULE" | "REGIME_PAUSED" | "REGIME_ALLOWED" | "REGIME_UNAVAILABLE";
  strategyId: string; regime?: string; h4?: string | null; h1?: string | null; asOfH1?: number; error?: string; version?: string;
}
export function checkBrainRegimePause(input: {
  strategyId: string;
  loadBars: (timeframe: string, count: number) => Promise<unknown[]>;
  env?: Record<string, string | undefined>;
  now?: number;
}): Promise<BrainRegimePauseResult>;
