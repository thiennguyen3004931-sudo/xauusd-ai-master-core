// @xauusd/market-intel — read-only market intelligence. Advisory only:
// nothing here sends, modifies or closes orders, or changes runtime / BOT_MODE.
export { ema, atr, adx } from "./indicators.mjs";
export { resample, lastClosedIndex, M15_MS, H1_MS, H4_MS } from "./candles.mjs";
export { detectSwings, detectStructureEvents, structureAt } from "./structure.mjs";
export { REGIME_LIBRARY_VERSION, REGIME_TEMPLATES, THRESHOLDS } from "./templates.mjs";
export { analyzeTimeframe, featuresAt, classifyTimeframe, classifyMarket, combine, SAFETY } from "./classifier.mjs";
export { REGIME_LIBRARY_FLAG, isRegimeLibraryEnabled, toProductionFamily, agreementMatrix } from "./shadow.mjs";
export { renderRegimeChartSvg } from "./chart-svg.mjs";
export { keyLevels, orderBlocks } from "./zones.mjs";
export { m15Trigger } from "./triggers.mjs";
export { MTF_VERSION, MTF_FLAG, isMtfEnabled, BOT_STOP_RULE, CONFIDENCE_POINTS, buildScenarios, scenariosFromAnalyses } from "./scenario.mjs";
export { renderScenarioCharts, nearestLevels } from "./scenario-chart.mjs";
export { frameSummaries } from "./frames.mjs";
export { MANAGEMENT_PLAN_VERSION, managementPlan } from "./management.mjs";
export { JOURNAL_FLAG, JOURNAL_MIN_SAMPLE, isJournalEnabled, performanceStats, groupStats, alignmentOf, journalBreakdown, enrichTradesWithContext } from "./journal-stats.mjs";
export { PROPOSALS_FLAG, PROPOSALS_VERSION, isProposalsEnabled, PROPOSAL_PARAMETERS, BASELINE_PARAMS, EVIDENCE_RULE, ANALYSIS_CADENCE, validateParamValue, validateParams, applyParams, evaluateChange, generateProposals, proposalId, analysisDue } from "./proposals.mjs";
export { TRACKER_VERSION, SCENARIO_LOG_FLAG, SCENARIO_EXPIRY_MS, SCENARIO_COST, QUOTE_MAX_AGE_MS, SCENARIO_MIN_SAMPLE, SCENARIO_BASELINE, isScenarioLogEnabled, isFinalStatus, trackScenario, scenarioContext, sameScenarioLevels, scenarioStats } from "./scenario-tracker.mjs";
export { STRATEGY_REGISTRY_VERSION, STRATEGY_REGISTRY_FLAG, isStrategyRegistryEnabled, LIFECYCLE, RISK_BEARING_STAGES, MIN_DEMO_TRADES, LOT_STEP, STRATEGIES, strategyById, evidencePasses, canTransition, HEALTH_RULE, classifyHealth, reducedLot, autoRiskAction } from "./strategy-registry.mjs";
export { BRAIN_HEALTH_VERSION, USD_PER_PRICE_PER_LOT, DEFAULT_STOP_PRICE, tradeR, expectationFromTrades, strategyHealthReport } from "./brain-health.mjs";
export { BRAIN_INSIGHT_VERSION, weeklyInsight } from "./brain-insight.mjs";
export { REGIME_ALLOCATOR_VERSION, ALLOCATOR_RULE, regimeAllocation } from "./regime-allocator.mjs";
