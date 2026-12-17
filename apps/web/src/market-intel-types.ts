// Mirrors apps/api/src/services/market-intel.service.ts (read-only snapshot).
export type MarketIntelState = "UPTREND" | "DOWNTREND" | "SIDEWAY" | "TRANSITION";

export interface MarketIntelCriterion { id: string; description: string; weight: number; passed: boolean; value: unknown }
export interface MarketIntelFrame {
  openTime: number; closeTime: number; open: number; high: number; low: number; close: number;
  change: number; changePct: number; candle: "UP" | "DOWN" | "FLAT"; state: MarketIntelState; confidence: number;
}
export interface MarketIntelLevel { price: number; low: number; high: number; touches: number; tf: string; kind: "SUPPORT" | "RESISTANCE" }
export interface MarketIntelTimeframe {
  state: MarketIntelState; confidence: number; bestTemplate?: string; scores: Record<string, number>;
  criteria: Record<string, MarketIntelCriterion[]>; reasons: string[];
}
export interface MarketIntelScenario {
  role: "PRIMARY" | "ALTERNATE"; direction: "BUY" | "SELL";
  entryZone: { low: number; high: number; sources: string[] }; entry: number; stopLoss: number;
  takeProfit1: number; takeProfit2: number; targetsSource: { tp1: string; tp2: string }; rr1: number; rr2: number;
  invalidation: { price: number; text: string }; m15: { status: "TRIGGERED" | "TOUCHED_NO_TRIGGER" | "WAITING" };
  confidence: number; confidenceBreakdown: { factor: string; points: number }[]; confidenceNote: string;
  botStopRule: { stopDistance: number; withinRule: boolean; note: string };
}
/** Advisory stop / partial-close plan for one scenario (never an order). */
export interface MarketIntelManagementPlan {
  version: string;
  role: "PRIMARY" | "ALTERNATE";
  direction: "BUY" | "SELL";
  entry: number;
  initialStop: number;
  partials: { id: "PLUS_10" | "TP1" | "TP2"; label: string; price: number; fraction: number; lot: number | null; reason: string }[];
  stopSteps: {
    id: "BREAK_EVEN" | "AFTER_TP1" | "TRAIL_M15_SWING"; when: string; triggerPrice: number | null; newStop: number | null;
    swingPrice?: number | null; currentCandidate?: number | null; reason: string;
  }[];
  exit: { text: string };
  notes: string[];
}

export interface MarketIntelSnapshot {
  enabled: { regimeLibrary: boolean; mtf: boolean };
  versions: { regimeLibrary: string; mtf: string };
  symbol: string;
  generatedAt: number;
  regime: null | { state: MarketIntelState; alignment: "ALIGNED" | "NEUTRAL" | "CONFLICT"; confidence: number; reasons: string[]; h4: MarketIntelTimeframe; h1: MarketIntelTimeframe };
  mtf: null | {
    asOf: number;
    h4: { state: MarketIntelState; confidence: number; bias: string };
    h1: { state: MarketIntelState; confidence: number; agreement: string; phase: string };
    m15: { close: number };
    scenarios: MarketIntelScenario[];
    notes: string[];
  };
  charts: { h4: string; h1: string; m15: string } | null;
  /** Last closed bar and library trend per timeframe (absent on an older API). */
  frames?: { h4: MarketIntelFrame | null; h1: MarketIntelFrame | null; m15: MarketIntelFrame | null } | null;
  /** Nearest H4 / H1 resistance above and support below the M15 close (absent on an older API). */
  levels?: { resistance: MarketIntelLevel[]; support: MarketIntelLevel[] } | null;
  /** Advisory management plan per scenario, same order as mtf.scenarios (absent on an older API). */
  managementPlans?: MarketIntelManagementPlan[] | null;
  lastM15CloseAt: number;
  nextM15CloseAt: number;
  refreshed: boolean;
}

// Feature 1 (C1) journal.
export interface JournalStats {
  trades: number; wins: number; losses: number; breakeven: number; winRatePct: number | null;
  profitFactor: number | null; profitFactorInfinite: boolean; netPnl: number; expectancy: number | null;
  avgWin: number | null; avgLoss: number | null; payoffRatio: number | null; maxConsecutiveLosses: number; enoughSample: boolean;
}
export type JournalGroup = JournalStats & { key: string };
export interface JournalTrade {
  id: string; side: string | null; strategy: string | null; openedAt: number | null; closedAt: number | null;
  netPnl: number | null; libraryState: string | null; alignment: string | null; productionRegime: string | null; correlation: string | null;
}
export interface MarketIntelJournalSummary {
  enabled: boolean; totalTrades: number; minSample: number; sampleNote: string;
  breakdown: null | {
    overall: JournalStats; byLibraryState: JournalGroup[]; byProductionRegime: JournalGroup[]; byStrategy: JournalGroup[];
    bySide: JournalGroup[]; byAlignment: JournalGroup[]; byStrategyAndLibraryState: JournalGroup[];
  };
  recentTrades: JournalTrade[];
  audit: { seq: number; at: number; actor: string; action: string; detail: unknown }[];
}

// Feature 1 (C2) proposals.
export interface ProposalSides { before: JournalStats; after: JournalStats; removed: number }
export interface ProposalEvaluation {
  parameterId: string; oldValue: string; newValue: string; splitAt: number;
  inSample: ProposalSides; outOfSample: ProposalSides; full: ProposalSides;
  walkForward: { fold: number; from: number | null; to: number | null; before: JournalStats; after: JournalStats; netDelta: number; improved: boolean }[];
  evidence: { label: "ENOUGH_EVIDENCE" | "NOT_ENOUGH_EVIDENCE"; checks: { id: string; passed: boolean; text: string }[] };
}
export interface MarketIntelProposal {
  id: string; parameterId: string; label: string; oldValue: string; newValue: string; oldLabel: string; newLabel: string;
  allowedValues: string[]; reason: string; evaluation: ProposalEvaluation; evidenceLabel: "ENOUGH_EVIDENCE" | "NOT_ENOUGH_EVIDENCE";
  dataWindow: { from: number | null; to: number | null; trades: number; splitAt: number; source: string };
  liveCheck?: { before: JournalStats; after: JournalStats; note: string };
  caveats: string[]; createdAt: number; status: "PENDING" | "APPROVED" | "REJECTED" | "OUTDATED" | "SUPERSEDED";
  decision: null | { decision: string; at: number; actor: string; note: string | null; editedValue: string | null; configVersion: number | null };
}
export interface MarketIntelConfigVersion {
  version: number; createdAt: number; parentVersion: number | null; params: Record<string, string>; source: string; actor: string;
  note: string | null; everDeployed?: boolean; deployed?: boolean;
}
export interface MarketIntelProposalsOverview {
  enabled: boolean;
  parameters: { id: string; label: string; values: string[]; valueLabels: Record<string, string> }[];
  evidenceRule: { minOutOfSampleTrades: number; minOutOfSampleProfitFactor: number; walkForwardFolds: number; minPositiveFolds: number };
  proposals: MarketIntelProposal[];
  configVersions: MarketIntelConfigVersion[];
  latestConfig: MarketIntelConfigVersion | null;
  deployedConfig: MarketIntelConfigVersion | null;
  pendingDeploy: boolean;
  lastRun: { at: number; reason: string; proposals: number } | null;
  closedTradesSinceLastRun: number;
  audit: { seq: number; at: number; actor: string; action: string; detail: unknown }[];
  dataset: { generatedAt: number; trades: number; splitAt: number } | null;
}

// Live scenario tracking and the scenario outcome log (read-only).
export type ScenarioLiveStatus = "WAITING_ENTRY" | "ACTIVE" | "TP1_HIT" | "SL_HIT" | "INVALIDATED" | "EXPIRED_NO_FILL" | "EXPIRED_OPEN";
export type ScenarioOutcome = "WIN" | "LOSS" | "CANCELLED" | "NO_FILL" | "OPEN_EXPIRED";
export interface ScenarioTrack {
  status: ScenarioLiveStatus; outcome: ScenarioOutcome | null; final: boolean; source: "BARS" | "QUOTE";
  filledAt: number | null; closedAt: number | null; r: number | null; mfeR: number | null; maeR: number | null;
  price: number | null; lastBarAt: number | null; expiresAt: number; reason: string;
}
export interface LoggedScenario {
  id: string; asOf: number; role: "PRIMARY" | "ALTERNATE"; direction: "BUY" | "SELL"; entry: number; stopLoss: number; takeProfit1: number; takeProfit2: number;
  rr1: number | null; confidence: number; m15Status: string | null; context: { h4: string | null; h1: string | null; withinBotRule: boolean | null } | null;
  status: ScenarioLiveStatus | null; outcome: ScenarioOutcome | null; r: number | null; filledAt: number | null; closedAt: number | null; reason: string | null;
  mfeR: number | null; maeR: number | null;
}
export interface ScenarioLiveItem { id: string; role: "PRIMARY" | "ALTERNATE"; direction: "BUY" | "SELL"; entry: number; stopLoss: number; takeProfit1: number; track: ScenarioTrack }
export interface ScenarioLiveView {
  enabled: boolean; symbol: string; generatedAt: number; asOf: number | null;
  quote: { bid: number; ask: number; at: number } | null; quoteFresh: boolean; quoteError?: string;
  items: ScenarioLiveItem[]; previous: (LoggedScenario & { track: ScenarioTrack | null })[]; logEnabled: boolean; error?: string;
}
export interface ScenarioSummary {
  scenarios: number; filled: number; wins: number; losses: number; cancelled: number; noFill: number;
  fillRate: number | null; tp1BeforeSl: number | null; avgR: number | null; pfR: number | null; sumR: number | null;
}
export interface ScenarioStats {
  overall: ScenarioSummary; byRole: Record<string, ScenarioSummary>; byDirection: Record<string, ScenarioSummary>; byConfidence: Record<string, ScenarioSummary>;
  byH4: Record<string, ScenarioSummary>; byM15: Record<string, ScenarioSummary>; byBotRule: Record<string, ScenarioSummary>;
  failures: LoggedScenario[]; baseline: { tp1BeforeSl: number; pfR: number; pfRUnseen: number; source: string }; minSample: number; enoughSample: boolean;
}
export interface ScenarioLogView { enabled: boolean; stats: ScenarioStats | null; recent: LoggedScenario[]; open: number }

// Brain P3: strategy health (read-only).
export type BrainHealthStatus = "INSUFFICIENT" | "HEALTHY" | "WATCH" | "DEGRADED" | "BROKEN";
export interface BrainStrategyHealth {
  strategyId: string; label: string; stage: string; runtime: boolean; noEdge: boolean;
  health: { status: BrainHealthStatus; reasons: string[]; trades: number; maxDrawdownR?: number; recentProfitFactor?: number | null; recentAvgR?: number };
  expectation: { avgR: number; maxDrawdownR: number; trades: number } | null;
  action: { action: "NONE" | "REDUCE_RISK" | "PAUSE_NEW_ENTRIES"; lotBefore?: number; lotAfter?: number; stageAfter?: string };
  stats: JournalStats; byRegime: JournalGroup[]; bySide: JournalGroup[];
}
export type MarketIntelBrainHealth =
  | { enabled: false }
  | { enabled: true; generatedAt: number; strategies: BrainStrategyHealth[]; sources: { journalTrades: number; journalEnabled: boolean; backtestTrades: number }; note: string };
export interface MarketIntelBrainRiskGuard {
  autoEnabled: boolean; exists: boolean; valid: boolean; error: string | null;
  state: null | {
    enabled: boolean; updatedAt?: number;
    strategies?: Record<string, { pauseNewEntries?: boolean; pausedAt?: number; reasons?: string[]; resumedAt?: number }>;
    recommendations?: Array<{ strategyId: string; lotBefore: number | null; lotAfter: number | null; reasons: string[]; at: number }>;
  };
}
export type MarketIntelBrainInsight =
  | { enabled: false }
  | { enabled: true; generatedAt: number; headline: string; sections: Array<{ title: string; lines: string[] }>; proposals: Array<{ kind: string; text: string }>; text: string };
