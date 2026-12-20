// Type declarations for the TypeScript apps (API, web). The package itself is plain ESM JavaScript.
export interface Bar { openTime: number; closeTime: number; open: number; high: number; low: number; close: number; tickVolume?: number }
export type RegimeState = "UPTREND" | "DOWNTREND" | "SIDEWAY" | "TRANSITION";
export interface Safety { readOnly: true; advisoryOnly: true; orderMutation: false; runtimeMutation: false }
export interface CriterionResult { id: string; description: string; weight: number; passed: boolean; value: unknown }
export interface TimeframeClassification {
  state: RegimeState; confidence: number; bestTemplate?: string; scores: Record<string, number>;
  criteria: Record<string, CriterionResult[]>; reasons: string[]; features: Record<string, unknown> | null;
}
export interface MarketClassification {
  libraryVersion: string; state: RegimeState; alignment: "ALIGNED" | "NEUTRAL" | "CONFLICT"; confidence: number;
  reasons: string[]; h4: TimeframeClassification; h1: TimeframeClassification; safety: Safety;
}
export interface Scenario {
  role: "PRIMARY" | "ALTERNATE"; direction: "BUY" | "SELL";
  entryZone: { low: number; high: number; sources: string[] }; entry: number; stopLoss: number;
  takeProfit1: number; takeProfit2: number; targetsSource: { tp1: string; tp2: string }; rr1: number; rr2: number;
  invalidation: { price: number; text: string }; m15: { status: "TRIGGERED" | "TOUCHED_NO_TRIGGER" | "WAITING"; triggers: { type: string; index: number }[] };
  confidence: number; confidenceBreakdown: { factor: string; points: number }[]; confidenceNote: string;
  botStopRule: { stopDistance: number; withinRule: boolean; note: string }; pricePositionInH1Leg: number | null;
}
export interface Level { price: number; low: number; high: number; touches: number; kind: "SUPPORT" | "RESISTANCE" }
export interface OrderBlock { index: number; direction: "BULLISH" | "BEARISH"; low: number; high: number }
export interface ScenarioResult {
  version: string; asOf: number; safety: Safety;
  h4: { state: RegimeState; confidence: number; bias: "BUY" | "SELL" | "RANGE" | "NONE"; keyLevels: Level[]; orderBlocks: OrderBlock[]; index: number };
  h1: { state: RegimeState; confidence: number; agreement: "AGREE" | "DISAGREE" | "NEUTRAL"; phase: string; keyLevels: Level[]; orderBlocks: OrderBlock[]; index: number };
  m15: { close: number; index: number }; scenarios: Scenario[]; notes: string[];
}
export const REGIME_LIBRARY_VERSION: string;
export const MTF_VERSION: string;
export const REGIME_LIBRARY_FLAG: string;
export const MTF_FLAG: string;
export const H1_MS: number;
export const H4_MS: number;
export const M15_MS: number;
export function isRegimeLibraryEnabled(env?: Record<string, string | undefined>): boolean;
export function isMtfEnabled(env?: Record<string, string | undefined>): boolean;
export function classifyMarket(input: { h4: Bar[]; h1: Bar[]; asOf?: number }): MarketClassification;
export function buildScenarios(input: { h4: Bar[]; h1: Bar[]; m15: Bar[]; asOf?: number }): ScenarioResult;
export function renderScenarioCharts(frames: { h4: Bar[]; h1: Bar[]; m15: Bar[] }, result: ScenarioResult, options?: { compact?: boolean; theme?: "light" | "dark"; bars?: { h4: number; h1: number; m15: number } }): { h4: string; h1: string; m15: string };
export interface NearLevel { price: number; low: number; high: number; touches: number; tf: "H4" | "H1" | "H4+H1"; kind: "SUPPORT" | "RESISTANCE" }
export function nearestLevels(result: ScenarioResult, options?: { perSide?: number }): { resistance: NearLevel[]; support: NearLevel[] };
export interface FrameSummary {
  openTime: number; closeTime: number; open: number; high: number; low: number; close: number;
  change: number; changePct: number; candle: "UP" | "DOWN" | "FLAT"; state: RegimeState; confidence: number;
}
export function frameSummaries(frames: { h4?: Bar[]; h1?: Bar[]; m15?: Bar[] }, asOf?: number): { h4: FrameSummary | null; h1: FrameSummary | null; m15: FrameSummary | null };
export function lastClosedIndex(bars: Bar[], asOf: number): number;

// Advisory trade management: stop steps and partial closes for a scenario. Never an order.
export interface ManagementPartial { id: "PLUS_10" | "TP1" | "TP2"; label: string; price: number; fraction: number; lot: number | null; reason: string }
export interface ManagementStopStep {
  id: "BREAK_EVEN" | "AFTER_TP1" | "TRAIL_M15_SWING"; when: string; triggerPrice: number | null; newStop: number | null;
  swingPrice?: number | null; currentCandidate?: number | null; reason: string;
}
export interface ManagementPlan {
  version: string; role: "PRIMARY" | "ALTERNATE"; direction: "BUY" | "SELL"; entry: number; initialStop: number;
  partials: ManagementPartial[]; stopSteps: ManagementStopStep[]; exit: { text: string }; notes: string[]; safety: Safety;
}
export const MANAGEMENT_PLAN_VERSION: string;
export function managementPlan(
  scenario: Pick<Scenario, "role" | "direction" | "entry" | "stopLoss" | "takeProfit1" | "takeProfit2" | "invalidation">,
  options?: { m15?: Bar[]; breakEvenTriggerPrice?: number; breakEvenOffsetPrice?: number; lot?: number | null; swingBars?: number },
): ManagementPlan;

// Feature 1 (C1): trade journal statistics.
export interface PerformanceStats {
  trades: number; wins: number; losses: number; breakeven: number; winRatePct: number | null;
  grossProfit: number; grossLoss: number; profitFactor: number | null; profitFactorInfinite: boolean;
  netPnl: number; expectancy: number | null; avgWin: number | null; avgLoss: number | null;
  payoffRatio: number | null; maxConsecutiveLosses: number; enoughSample: boolean;
}
export type GroupStats = PerformanceStats & { key: string };
export type Alignment = "WITH_TREND" | "AGAINST_TREND" | "SIDEWAY" | "TRANSITION" | "UNKNOWN";
export interface JournalTradeInput { id: string; side: string; openedAt: number }
export interface JournalTradeContext {
  libraryState: RegimeState | null; libraryH4: RegimeState | null; libraryH1: RegimeState | null;
  libraryScore: number | null; libraryAsOfH1: number | null; libraryVersion: string; alignment: Alignment;
}
export interface JournalBreakdown {
  overall: PerformanceStats; byLibraryState: GroupStats[]; byProductionRegime: GroupStats[]; byStrategy: GroupStats[];
  bySide: GroupStats[]; byAlignment: GroupStats[]; byStrategyAndLibraryState: GroupStats[];
}
export const JOURNAL_FLAG: string;
export const JOURNAL_MIN_SAMPLE: number;
export function isJournalEnabled(env?: Record<string, string | undefined>): boolean;
export function performanceStats(trades: { netPnl: number }[]): PerformanceStats;
export function groupStats<T extends { netPnl: number }>(trades: T[], keyOf: (t: T) => unknown): GroupStats[];
export function alignmentOf(state: string | null, side: string): Alignment;
export function journalBreakdown(trades: object[]): JournalBreakdown;
export function enrichTradesWithContext<T extends JournalTradeInput>(input: { trades: T[]; h4: Bar[]; h1: Bar[] }): (T & JournalTradeContext)[];

// Feature 1 (C2): proposals.
export type ProposalParams = Record<string, string>;
export interface ProposalParameter { id: string; scope: "ENTRY_FILTER" | "REGIME_FILTER"; label: string; values: readonly string[]; valueLabels: Record<string, string> }
export interface SidesStats { before: PerformanceStats; after: PerformanceStats; removed: number }
export interface WalkForwardFold { fold: number; from: number | null; to: number | null; before: PerformanceStats; after: PerformanceStats; netDelta: number; improved: boolean }
export interface EvidenceCheck { id: string; passed: boolean; text: string }
export interface ChangeEvaluation {
  parameterId: string; oldValue: string; newValue: string; splitAt: number;
  inSample: SidesStats; outOfSample: SidesStats; full: SidesStats; removed: number; walkForward: WalkForwardFold[];
  evidence: { label: "ENOUGH_EVIDENCE" | "NOT_ENOUGH_EVIDENCE"; checks: EvidenceCheck[] };
}
export interface Proposal {
  id: string; version: string; parameterId: string; scope: string; label: string; oldValue: string; newValue: string;
  oldLabel: string; newLabel: string; allowedValues: string[]; reason: string; evaluation: ChangeEvaluation;
  evidenceLabel: "ENOUGH_EVIDENCE" | "NOT_ENOUGH_EVIDENCE";
  dataWindow: { from: number | null; to: number | null; trades: number; splitAt: number; source: string };
  applyTo: "NEW_POSITIONS_ONLY"; caveats: string[]; createdAt: number;
}
export const PROPOSALS_FLAG: string;
export const PROPOSALS_VERSION: string;
export const PROPOSAL_PARAMETERS: readonly ProposalParameter[];
export const BASELINE_PARAMS: Readonly<ProposalParams>;
export const EVIDENCE_RULE: Readonly<{ minInSampleTrades: number; minOutOfSampleTrades: number; minOutOfSampleProfitFactor: number; walkForwardFolds: number; minPositiveFolds: number }>;
export const ANALYSIS_CADENCE: Readonly<{ weeklyMs: number; everyClosedTrades: number }>;
export function isProposalsEnabled(env?: Record<string, string | undefined>): boolean;
export function validateParamValue(id: string, value: string): { ok: boolean; error?: string };
export function validateParams(params: ProposalParams): { ok: boolean; error?: string };
export function applyParams<T>(trades: T[], params: ProposalParams): T[];
export function evaluateChange(trades: object[], parameterId: string, newValue: string, opts: { splitAt: number; currentParams?: ProposalParams }): ChangeEvaluation;
export function generateProposals(input: { trades: object[]; currentParams?: ProposalParams; splitAt: number; now?: number; source?: string }): Proposal[];
export function proposalId(p: object): string;
export function analysisDue(input: { lastRunAt: number | null; closedTradesSinceLastRun: number; now?: number }): { due: boolean; reason: "FIRST_RUN" | "TRADES_30" | "WEEKLY" | "NOT_DUE" };
export type ScenarioLiveStatus = "WAITING_ENTRY" | "ACTIVE" | "TP1_HIT" | "SL_HIT" | "INVALIDATED" | "EXPIRED_NO_FILL" | "EXPIRED_OPEN";
export type ScenarioOutcome = "WIN" | "LOSS" | "CANCELLED" | "NO_FILL" | "OPEN_EXPIRED";
export interface ScenarioTrack {
  version: string; status: ScenarioLiveStatus; outcome: ScenarioOutcome | null; final: boolean; source: "BARS" | "QUOTE";
  filledAt: number | null; closedAt: number | null; r: number | null; mfeR: number | null; maeR: number | null;
  price: number | null; lastBarAt: number | null; expiresAt: number; reason: string;
}
export interface LiveQuote { bid: number; ask: number; at: number }
export interface ScenarioContext { h4: string | null; h1: string | null; m15Status: string | null; stopDistance: number | null; withinBotRule: boolean | null; invalidation: number | null }
export interface ScenarioSummary {
  scenarios: number; filled: number; wins: number; losses: number; cancelled: number; noFill: number;
  fillRate: number | null; tp1BeforeSl: number | null; avgR: number | null; pfR: number | null; sumR: number | null;
}
export interface LoggedScenario {
  id: string; asOf: number; role: "PRIMARY" | "ALTERNATE"; direction: "BUY" | "SELL"; entry: number; stopLoss: number; takeProfit1: number; takeProfit2: number;
  rr1: number | null; confidence: number; m15Status: string | null; version: string | null; recordedAt?: number; context: ScenarioContext | null;
  status: ScenarioLiveStatus | null; outcome: ScenarioOutcome | null; r: number | null; filledAt: number | null; closedAt: number | null;
  reason: string | null; mfeR: number | null; maeR: number | null; trackerVersion: string | null;
}
export interface ScenarioStats {
  version: string; overall: ScenarioSummary; byRole: Record<string, ScenarioSummary>; byDirection: Record<string, ScenarioSummary>;
  byConfidence: Record<string, ScenarioSummary>; byH4: Record<string, ScenarioSummary>; byM15: Record<string, ScenarioSummary>;
  byBotRule: Record<string, ScenarioSummary>; failures: LoggedScenario[];
  baseline: { tp1BeforeSl: number; pfR: number; pfRUnseen: number; source: string }; minSample: number; enoughSample: boolean;
}
export const TRACKER_VERSION: string;
export const SCENARIO_LOG_FLAG: "ZIQ_MARKET_INTEL_SCENARIO_LOG_ENABLED";
export const SCENARIO_EXPIRY_MS: number;
export const SCENARIO_COST: number;
export const QUOTE_MAX_AGE_MS: number;
export const SCENARIO_MIN_SAMPLE: number;
export const SCENARIO_BASELINE: { tp1BeforeSl: number; pfR: number; pfRUnseen: number; source: string };
export function isScenarioLogEnabled(env?: Record<string, string | undefined>): boolean;
export function isFinalStatus(status: string): boolean;
export function trackScenario(
  s: Pick<Scenario, "direction" | "entry" | "stopLoss" | "takeProfit1"> & Partial<Pick<Scenario, "invalidation">>,
  opts: { asOf: number; bars?: Bar[]; quote?: LiveQuote | null; now?: number; expiryMs?: number; cost?: number; barMs?: number },
): ScenarioTrack;
export function scenarioContext(s: Partial<Scenario>, result?: Partial<ScenarioResult> | null): ScenarioContext;
export function sameScenarioLevels(a: Pick<Scenario, "role" | "direction" | "entry" | "stopLoss" | "takeProfit1">, b: Pick<Scenario, "role" | "direction" | "entry" | "stopLoss" | "takeProfit1">, tolerance?: number): boolean;
export function scenarioStats(rows: Partial<LoggedScenario>[], opts?: { failureLimit?: number }): ScenarioStats;

// Brain P1 — strategy registry (advisory only).
export type LifecycleStage = "RESEARCH" | "SHADOW" | "DEMO" | "LIVE_SMALL" | "LIVE" | "RETIRED";
export type HealthStatus = "INSUFFICIENT" | "HEALTHY" | "WATCH" | "DEGRADED" | "BROKEN";
export interface StrategyDeclaration {
  id: string; label: string; family: "TREND" | "SIDEWAY"; regimes: readonly string[]; stage: LifecycleStage; runtime: boolean;
  sizing: "FIXED_LOT" | "RISK_PCT"; lot: number; riskPct: number | null; note: string; evidence: readonly string[];
}
export interface OutOfSampleEvidence { oosTrades: number; oosProfitFactor: number; oosExpectancy: number; oosAvgR: number; positiveFolds: number; folds?: number }
export interface GateResult { ok: boolean; direction?: "UP" | "DOWN"; reasons: string[] }
export interface HealthResult {
  status: HealthStatus; reasons: string[]; trades: number; expectation: { avgR: number; maxDrawdownR: number } | null | undefined;
  maxDrawdownR?: number; cusumR?: number; maxCusumR?: number; recentProfitFactor?: number | null; recentAvgR?: number;
}
export interface AutoRiskAction {
  action: "NONE" | "REDUCE_RISK" | "PAUSE_NEW_ENTRIES"; strategyId: string | null; applyTo: "NEW_POSITIONS_ONLY";
  stageAfter?: LifecycleStage; lotBefore?: number; lotAfter?: number; riskPctAfter?: number | null; reasons?: string[];
}
export const STRATEGY_REGISTRY_VERSION: string;
export const STRATEGY_REGISTRY_FLAG: "ZIQ_MARKET_INTEL_STRATEGY_REGISTRY_ENABLED";
export function isStrategyRegistryEnabled(env?: Record<string, string | undefined>): boolean;
export const LIFECYCLE: readonly LifecycleStage[];
export const RISK_BEARING_STAGES: readonly LifecycleStage[];
export const MIN_DEMO_TRADES: number;
export const LOT_STEP: number;
export const STRATEGIES: readonly StrategyDeclaration[];
export function strategyById(id: string): StrategyDeclaration | null;
export function evidencePasses(e: OutOfSampleEvidence | null | undefined): { ok: boolean; reasons: string[] };
export function canTransition(from: LifecycleStage, to: LifecycleStage, opts?: { evidence?: OutOfSampleEvidence | null; approvedBy?: string | null; demoTrades?: number }): GateResult;
export const HEALTH_RULE: { minTrades: number; recentWindow: number; degradedProfitFactor: number; watchMarginR: number; cusumSlackR: number; cusumLimitR: number };
export function classifyHealth(trades: { openedAt: number; r: number }[], expectation: { avgR: number; maxDrawdownR: number } | null | undefined, rule?: typeof HEALTH_RULE): HealthResult;
export function reducedLot(lot: number, multiplier: number): number;
export function autoRiskAction(strategy: StrategyDeclaration | null, health: Pick<HealthResult, "status"> & Partial<HealthResult>): AutoRiskAction;

// Brain P3 — strategy health report.
export interface StrategyHealthEntry {
  strategyId: string; label: string; stage: LifecycleStage; runtime: boolean; health: HealthResult; noEdge: boolean;
  expectation: { avgR: number; maxDrawdownR: number; trades: number } | null; action: AutoRiskAction;
  stats: PerformanceStats; byRegime: GroupStats[]; bySide: GroupStats[];
}
export interface StrategyHealthReport { version: string; generatedAt: number; strategies: StrategyHealthEntry[]; applyTo: "NEW_POSITIONS_ONLY" }
export const BRAIN_HEALTH_VERSION: string;
export const USD_PER_PRICE_PER_LOT: number;
export const DEFAULT_STOP_PRICE: number;
export function tradeR(trade: { r?: number | null; netPnl?: number; volume?: number }, opts?: { stopPrice?: number }): number | null;
export function expectationFromTrades(trades: Array<{ openedAt: number; r?: number | null; netPnl?: number; volume?: number }>, opts?: { stopPrice?: number }): { avgR: number; maxDrawdownR: number; trades: number } | null;
export function strategyHealthReport(input?: { trades?: Array<Record<string, unknown>>; backtestTrades?: Array<Record<string, unknown>>; strategies?: readonly StrategyDeclaration[]; now?: number; stopPrice?: number }): StrategyHealthReport;

// Brain P6 — weekly insight (deterministic).
export interface BrainInsight {
  version: string; generatedAt: number; headline: string; sections: Array<{ title: string; lines: string[] }>;
  proposals: Array<{ kind: "PAUSE" | "REDUCE_LOT" | "KEEP_SMALL" | "SHADOW" | "NO_STRATEGY_CHANGE" | "PAUSE_IN_REGIME"; strategyId?: string; hypothesisId?: string; regime?: string; text: string }>; text: string;
}
export const BRAIN_INSIGHT_VERSION: string;
export function weeklyInsight(input?: { health?: { strategies: StrategyHealthEntry[] }; lab?: unknown[]; allocation?: RegimeAllocation | null; now?: number }): BrainInsight;

// Brain M6 — regime allocator (reduce-only, advisory).
export interface RegimeHalfStats { trades: number; profitFactor: number | null; profitFactorInfinite: boolean; netPnl: number; avgR: number | null }
export interface RegimeCell { strategyId: string; regime: string; inSample: RegimeHalfStats; outOfSample: RegimeHalfStats; verdict: "KEEP" | "PAUSE_SUGGESTED" | "INSUFFICIENT"; reason: string }
export interface RegimeAllocation {
  version: string; rule: { minTradesPerHalf: number; pauseBelowProfitFactor: number }; splitAt: number; cells: RegimeCell[];
  suggestions: Array<{ strategyId: string; regime: string; riskDirection: "REDUCE"; reason: string }>; note: string;
}
export const REGIME_ALLOCATOR_VERSION: string;
export const ALLOCATOR_RULE: Readonly<{ minTradesPerHalf: number; pauseBelowProfitFactor: number }>;
export function regimeAllocation(input: { trades?: Array<Record<string, unknown>>; splitAt: number; strategies?: readonly StrategyDeclaration[] }): RegimeAllocation;
