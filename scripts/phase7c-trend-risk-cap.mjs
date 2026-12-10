// Phase 7C TREND risk cap — the TREND lot is fixed (0.03..1.20), so the cash
// risk of one trade depends on the stop distance and the account size. This gate
// blocks a new TREND entry whose loss at the initial SL would exceed
// maxRiskPercent of the account balance.
//
// Fail closed: an invalid cap throws at controller start; an unknown balance or
// an unknown cash value per price unit blocks the entry (the old code logged a
// risk of 0 in that case and still sent the order).

export const TREND_MAX_RISK_PERCENT_ENV = "ZIQ_PHASE7C_TREND_MAX_RISK_PERCENT";
export const TREND_MAX_RISK_PERCENT_DEFAULT = 2;
export const TREND_MAX_RISK_PERCENT_LIMIT = 10;

export function resolveTrendMaxRiskPercent(env = process.env) {
  const raw = env?.[TREND_MAX_RISK_PERCENT_ENV];
  if (raw === undefined || raw === null || String(raw).trim() === "") return TREND_MAX_RISK_PERCENT_DEFAULT;
  const value = Number(String(raw).trim());
  if (!Number.isFinite(value) || value <= 0 || value > TREND_MAX_RISK_PERCENT_LIMIT) {
    throw new Error(`${TREND_MAX_RISK_PERCENT_ENV} must be greater than 0 and at most ${TREND_MAX_RISK_PERCENT_LIMIT}.`);
  }
  return value;
}

export function evaluateTrendRiskCap({ stopDistance, cashPerPriceUnitPerLot, volume, accountBalance, maxRiskPercent }) {
  const values = { stopDistance, cashPerPriceUnitPerLot, volume, accountBalance };
  for (const [name, value] of Object.entries(values)) {
    if (!(Number.isFinite(Number(value)) && Number(value) > 0)) {
      return { allowed: false, reason: "TREND_RISK_UNKNOWN", detail: `${name} is missing or not positive`, maxRiskPercent };
    }
  }
  const riskUsd = Number(stopDistance) * Number(cashPerPriceUnitPerLot) * Number(volume);
  const riskPercent = riskUsd / Number(accountBalance) * 100;
  const result = {
    riskUsd: Math.round(riskUsd * 100) / 100,
    riskPercent: Math.round(riskPercent * 1000) / 1000,
    maxRiskPercent,
  };
  if (riskPercent > maxRiskPercent + 1e-9) {
    return { allowed: false, reason: "TREND_RISK_CAP_EXCEEDED", ...result };
  }
  return { allowed: true, reason: "WITHIN_RISK_CAP", ...result };
}
