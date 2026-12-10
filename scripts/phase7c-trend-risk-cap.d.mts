export declare const TREND_MAX_RISK_PERCENT_ENV: "ZIQ_PHASE7C_TREND_MAX_RISK_PERCENT";
export declare const TREND_MAX_RISK_PERCENT_DEFAULT: number;
export declare const TREND_MAX_RISK_PERCENT_LIMIT: number;

export interface Phase7CTrendRiskCapDecision {
  allowed: boolean;
  reason: "WITHIN_RISK_CAP" | "TREND_RISK_CAP_EXCEEDED" | "TREND_RISK_UNKNOWN";
  maxRiskPercent: number;
  riskUsd?: number;
  riskPercent?: number;
  detail?: string;
}

export function resolveTrendMaxRiskPercent(env?: Record<string, string | undefined>): number;
export function evaluateTrendRiskCap(input: {
  stopDistance: number;
  cashPerPriceUnitPerLot: number;
  volume: number;
  accountBalance: number;
  maxRiskPercent: number;
}): Phase7CTrendRiskCapDecision;
