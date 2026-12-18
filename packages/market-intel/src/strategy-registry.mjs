// Brain P1 — strategy registry, lifecycle gates, health scoring and risk-reduce-only actions.
// Advisory only: nothing here sends, modifies or closes orders, or changes runtime / BOT_MODE.
// The registry DECLARES the running Phase 7C baseline; it does not configure it.
import { EVIDENCE_RULE } from "./proposals.mjs";

export const STRATEGY_REGISTRY_VERSION = "strategy-registry-v1";
export const STRATEGY_REGISTRY_FLAG = "ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED";

/** Default OFF: only the literal "true" (any case, trimmed) enables the registry. */
export function isStrategyRegistryEnabled(env = process.env) {
  return String(env?.[STRATEGY_REGISTRY_FLAG] ?? "").trim().toLowerCase() === "true";
}

/** Ordered from no risk to full risk; RETIRED sits outside the ladder. */
export const LIFECYCLE = Object.freeze(["RESEARCH", "SHADOW", "DEMO", "LIVE_SMALL", "LIVE", "RETIRED"]);
const LADDER = LIFECYCLE.slice(0, 5);
/** Stages that place orders (demo or live account). */
export const RISK_BEARING_STAGES = Object.freeze(["DEMO", "LIVE_SMALL", "LIVE"]);
/** Minimum demo trades before a strategy may leave DEMO (task sheet T6). */
export const MIN_DEMO_TRADES = 30;
/** Lot step of the baseline (lot is always a multiple of 0.03). */
export const LOT_STEP = 0.03;

const freeze = (o) => Object.freeze({ ...o, regimes: Object.freeze([...(o.regimes ?? [])]), evidence: Object.freeze([...(o.evidence ?? [])]) });

/**
 * Declared strategies. `runtime: true` means the Phase 7C runtime runs it today; values mirror
 * PHASE7C-FINAL-RUNTIME-BASELINE.md and are descriptive only (changing them here changes no bot).
 */
export const STRATEGIES = Object.freeze([
  freeze({
    id: "TREND", label: "TREND — mẫu M15 THREE→TWO→ENGULFING + SuperTrend M15/M5", family: "TREND",
    regimes: ["TRENDING", "BREAKOUT"], stage: "LIVE", runtime: true, sizing: "FIXED_LOT", lot: 0.12, riskPct: null,
    note: "Baseline Phase 7C. Sweep vòng 5: PF ngoài mẫu 0,84, chưa có lợi thế.",
    evidence: ["docs/research/phase7c-management-sweep-r5-report.md"],
  }),
  freeze({
    id: "SIDEWAY", label: "SIDEWAY — biên range + xác nhận M5", family: "SIDEWAY",
    regimes: ["RANGING"], stage: "LIVE", runtime: true, sizing: "RISK_PCT", lot: 0.3, riskPct: 1,
    note: "Baseline Phase 7C (rủi ro 1%, trần 0,30 lot). Báo cáo 25/11: PF ngoài mẫu 0,45.",
    evidence: ["docs/operations/phase7c-project-assessment-20261125.md"],
  }),
  freeze({
    id: "N10_DONCHIAN_ATR", label: "N10 — phá Donchian 30 M15 + SuperTrend H1 + ATR mở rộng", family: "TREND",
    regimes: ["TRENDING", "BREAKOUT"], stage: "RESEARCH", runtime: false, sizing: "FIXED_LOT", lot: 0.03, riskPct: null,
    note: "Walk-forward PF 1,80 trên 58 lệnh nhưng gốc không sạch; chờ chấm một lần trên dữ liệu mù.",
    evidence: ["docs/operations/phase7c-entry-signals-r3-report.md"],
  }),
  freeze({
    id: "TREND_WITH_TREND_GATE", label: "TREND chỉ khi cùng xu hướng thư viện mẫu", family: "TREND",
    regimes: ["TRENDING", "BREAKOUT"], stage: "RETIRED", runtime: false, sizing: "FIXED_LOT", lot: 0.12, riskPct: null,
    note: "Vòng 4 trong mẫu PF 1,32; kiểm mù 2021–2023 (báo cáo research của dự án): PF 0,96, 2/6 block dương. Bỏ giả thuyết theo kế hoạch đã khoá.",
    evidence: ["docs/research/phase7c-trend-gate-management-r4-report.md"],
  }),
]);

export function strategyById(id) {
  return STRATEGIES.find((s) => s.id === id) ?? null;
}

/** Out-of-sample evidence against the task-sheet thresholds (same rule as proposals). */
export function evidencePasses(e) {
  if (!e) return { ok: false, reasons: ["Chưa có bằng chứng ngoài mẫu."] };
  const reasons = [];
  if (!(e.oosTrades >= EVIDENCE_RULE.minOutOfSampleTrades)) reasons.push(`Lệnh ngoài mẫu < ${EVIDENCE_RULE.minOutOfSampleTrades}.`);
  if (!(e.oosProfitFactor > EVIDENCE_RULE.minOutOfSampleProfitFactor)) reasons.push(`PF ngoài mẫu chưa > ${EVIDENCE_RULE.minOutOfSampleProfitFactor}.`);
  if (!(e.oosExpectancy > 0)) reasons.push("Expectancy ngoài mẫu chưa > 0.");
  if (!(e.oosAvgR > 0)) reasons.push("R trung bình ngoài mẫu chưa > 0.");
  if (!(e.positiveFolds >= EVIDENCE_RULE.minPositiveFolds)) reasons.push(`Fold walk-forward dương < ${EVIDENCE_RULE.minPositiveFolds}/${EVIDENCE_RULE.walkForwardFolds}.`);
  return { ok: reasons.length === 0, reasons };
}

const approved = (a) => typeof a === "string" && a.trim().length > 0;

/**
 * Lifecycle gate. Moving down (or to RETIRED) only reduces risk and needs no approval.
 * Moving up is one step at a time, always needs the owner's approval, and beyond SHADOW needs
 * out-of-sample evidence; leaving DEMO also needs MIN_DEMO_TRADES demo trades.
 */
export function canTransition(from, to, { evidence = null, approvedBy = null, demoTrades = 0 } = {}) {
  if (!LIFECYCLE.includes(from) || !LIFECYCLE.includes(to)) return { ok: false, reasons: ["Trạng thái không hợp lệ."] };
  if (from === to) return { ok: false, reasons: ["Không đổi trạng thái."] };
  if (to === "RETIRED") return { ok: true, direction: "DOWN", reasons: [] };
  if (from === "RETIRED") {
    if (to !== "RESEARCH") return { ok: false, reasons: ["Chiến lược đã nghỉ chỉ được quay lại NGHIÊN CỨU."] };
    return approved(approvedBy) ? { ok: true, direction: "UP", reasons: [] } : { ok: false, reasons: ["Cần chủ dự án duyệt."] };
  }
  const a = LADDER.indexOf(from);
  const b = LADDER.indexOf(to);
  if (b < a) return { ok: true, direction: "DOWN", reasons: [] };
  const reasons = [];
  if (b !== a + 1) reasons.push("Chỉ được lên từng bậc một.");
  if (!approved(approvedBy)) reasons.push("Cần chủ dự án duyệt.");
  if (to !== "SHADOW") reasons.push(...evidencePasses(evidence).reasons);
  if (from === "DEMO" && !(demoTrades >= MIN_DEMO_TRADES)) reasons.push(`Cần ít nhất ${MIN_DEMO_TRADES} lệnh DEMO.`);
  return { ok: reasons.length === 0, direction: "UP", reasons };
}

/** Health rule, fixed before any run on real data. R = trade result / initial risk. */
export const HEALTH_RULE = Object.freeze({
  minTrades: 30,
  recentWindow: 30,
  degradedProfitFactor: 0.8,
  watchMarginR: 0.05,
  cusumSlackR: 0.25,
  cusumLimitR: 5,
});

/**
 * trades: [{ openedAt, r }] closed trades of one strategy. expectation: { avgR, maxDrawdownR } from its backtest.
 * HEALTHY / WATCH / DEGRADED / BROKEN, or INSUFFICIENT when the sample is too small to judge.
 */
export function classifyHealth(trades, expectation, rule = HEALTH_RULE) {
  const rows = [...(trades ?? [])].filter((t) => Number.isFinite(Number(t.r))).sort((x, y) => x.openedAt - y.openedAt);
  const rs = rows.map((t) => Number(t.r));
  const base = { trades: rs.length, expectation };
  if (rs.length < rule.minTrades) return { ...base, status: "INSUFFICIENT", reasons: [`Mới có ${rs.length}/${rule.minTrades} lệnh.`] };

  let equity = 0, peak = 0, maxDrawdownR = 0, cusum = 0, maxCusum = 0;
  const mu0 = Number(expectation?.avgR) || 0;
  for (const r of rs) {
    equity += r;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
    cusum = Math.max(0, cusum + (mu0 - rule.cusumSlackR) - r);
    maxCusum = Math.max(maxCusum, cusum);
  }
  const recent = rs.slice(-rule.recentWindow);
  const gain = recent.filter((r) => r > 0).reduce((s, r) => s + r, 0);
  const loss = -recent.filter((r) => r < 0).reduce((s, r) => s + r, 0);
  const recentProfitFactor = loss > 0 ? gain / loss : Infinity;
  const recentAvgR = recent.reduce((s, r) => s + r, 0) / recent.length;
  const metrics = {
    ...base,
    maxDrawdownR: round(maxDrawdownR), cusumR: round(cusum), maxCusumR: round(maxCusum),
    recentProfitFactor: Number.isFinite(recentProfitFactor) ? round(recentProfitFactor) : null, recentAvgR: round(recentAvgR),
  };

  const limitDD = Number(expectation?.maxDrawdownR);
  if (Number.isFinite(limitDD) && maxDrawdownR > limitDD) {
    return { ...metrics, status: "BROKEN", reasons: [`Sụt ${round(maxDrawdownR)} R, vượt mức tệ nhất của backtest ${limitDD} R.`] };
  }
  const degraded = [];
  if (recentProfitFactor < rule.degradedProfitFactor) degraded.push(`PF ${rule.recentWindow} lệnh gần nhất ${round(recentProfitFactor)} < ${rule.degradedProfitFactor}.`);
  if (cusum > rule.cusumLimitR) degraded.push(`CUSUM ${round(cusum)} R vượt ngưỡng ${rule.cusumLimitR} R.`);
  if (degraded.length) return { ...metrics, status: "DEGRADED", reasons: degraded };
  if (recentAvgR < mu0 - rule.watchMarginR) {
    return { ...metrics, status: "WATCH", reasons: [`R TB gần đây ${round(recentAvgR)} thấp hơn kỳ vọng ${mu0}.`] };
  }
  return { ...metrics, status: "HEALTHY", reasons: [] };
}

/** Floors lot * multiplier to the 0.03 step; below the step means pause (0). Never increases. */
export function reducedLot(lot, multiplier) {
  if (!(multiplier >= 0 && multiplier <= 1)) throw new Error("Không được tăng rủi ro: hệ số phải trong 0..1.");
  const steps = Math.floor((lot * multiplier) / LOT_STEP + 1e-9);
  return steps >= 1 ? Math.round(steps * LOT_STEP * 100) / 100 : 0;
}

/**
 * The only action the brain may take on its own (owner decision 17/12/2026): reduce risk.
 * DEGRADED halves size; BROKEN pauses new entries and moves the strategy to SHADOW.
 * Always NEW_POSITIONS_ONLY; open positions keep their own SL/TP management.
 */
export function autoRiskAction(strategy, health) {
  const none = { action: "NONE", strategyId: strategy?.id ?? null, applyTo: "NEW_POSITIONS_ONLY" };
  if (!strategy || !RISK_BEARING_STAGES.includes(strategy.stage)) return none;
  const status = health?.status;
  const reasons = health?.reasons ?? [];
  if (status === "DEGRADED") {
    const lotAfter = reducedLot(strategy.lot, 0.5);
    if (lotAfter > 0) {
      return {
        ...none, action: "REDUCE_RISK", stageAfter: strategy.stage, lotBefore: strategy.lot, lotAfter,
        riskPctAfter: strategy.riskPct == null ? null : strategy.riskPct / 2, reasons,
      };
    }
  }
  if (status === "DEGRADED" || status === "BROKEN") {
    return { ...none, action: "PAUSE_NEW_ENTRIES", stageAfter: "SHADOW", lotBefore: strategy.lot, lotAfter: 0, riskPctAfter: 0, reasons };
  }
  return none;
}

function round(v) {
  return Math.round(v * 100) / 100;
}
