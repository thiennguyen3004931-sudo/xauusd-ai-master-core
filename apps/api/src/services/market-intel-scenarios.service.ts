// Live scenario tracking and the scenario outcome log (feature 2 follow-up).
// - getScenarioLive: current H4 -> H1 -> M15 scenarios checked against M1 bars since their asOf plus the live
//   quote, so the page shows "SL hit" / "TP1 hit" / "active" without waiting for the next M15 close.
// - runScenarioTracker: every minute, logs each new scenario (with its market context) and, once closed M1
//   bars decide it, its outcome and reason. Each scenario keeps its own outcome; a newer scenario never
//   overwrites an older one.
// - getScenarioLog: statistics over logged outcomes and the list of failed scenarios with reasons.
// SAFETY: GET quotes and candles from the MT5 bridge only. No order, position, BOT_MODE or runtime mutation.
// ON whenever ZIQ_MARKET_INTEL_MTF_ENABLED = true; opt out with ZIQ_MARKET_INTEL_SCENARIO_LOG_ENABLED = false.
import {
  QUOTE_MAX_AGE_MS,
  SCENARIO_EXPIRY_MS,
  isMtfEnabled,
  isScenarioLogEnabled,
  sameScenarioLevels,
  scenarioContext,
  scenarioStats,
  trackScenario,
  type Bar,
  type LiveQuote,
  type LoggedScenario,
  type Scenario,
  type ScenarioStats,
  type ScenarioTrack,
} from "@xauusd/market-intel";
import { openJournal } from "@xauusd/market-intel/journal-store";
import { journalPath as defaultJournalPath } from "./market-intel-journal.service";
import {
  bridgeApiKey,
  bridgeBaseUrl,
  bridgeCandleLoader,
  getMarketIntelSnapshot,
  type CandleLoader,
  type MarketIntelSnapshot,
} from "./market-intel.service";

type Env = Record<string, string | undefined>;
export type QuoteLoader = (symbol: string) => Promise<LiveQuote | null>;
export type SnapshotSource = () => Promise<MarketIntelSnapshot>;

const SAFETY = { readOnly: true, advisoryOnly: true, orderMutation: false, runtimeMutation: false } as const;
const M1_MS = 60_000;
/** Open scenarios are graded for this long after their asOf (24 h expiry plus slack for bridge gaps). */
const TRACK_WINDOW_MS = 48 * 60 * 60_000;
const MAX_M1_BARS = TRACK_WINDOW_MS / M1_MS + 5;
const LIVE_CACHE_MS = 5_000;
const PREVIOUS_LIMIT = 6;

/** GET the live quote from the MT5 bridge (read-only). */
export const bridgeQuoteLoader: QuoteLoader = async (symbol) => {
  const apiKey = bridgeApiKey();
  if (!apiKey) throw new Error("MT5_BRIDGE_API_KEY or MT5_API_KEY is required for the live quote.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(`${bridgeBaseUrl()}/v1/quotes/${encodeURIComponent(symbol)}`, {
      method: "GET", headers: { "x-mt5-api-key": apiKey }, signal: controller.signal,
    });
    if (!response.ok) throw new Error(`MT5 bridge quote failed ${response.status}`);
    const q = (await response.json()) as { bid?: number; ask?: number; timestamp?: number };
    const bid = Number(q.bid), ask = Number(q.ask), at = Number(q.timestamp);
    return Number.isFinite(bid) && Number.isFinite(ask) && Number.isFinite(at) ? { bid, ask, at } : null;
  } finally {
    clearTimeout(timeout);
  }
};

interface Deps {
  env?: Env; snapshot?: SnapshotSource; loader?: CandleLoader; quoteLoader?: QuoteLoader;
  journalPath?: string | null; now?: number; useCache?: boolean;
}

export interface ScenarioLiveItem {
  id: string; role: Scenario["role"]; direction: Scenario["direction"]; entry: number; stopLoss: number; takeProfit1: number; track: ScenarioTrack;
}
export type PreviousScenario = LoggedScenario & { track: ScenarioTrack | null };
export interface ScenarioLiveView {
  enabled: boolean; symbol: string; generatedAt: number; asOf: number | null;
  quote: LiveQuote | null; quoteFresh: boolean; quoteError?: string;
  items: ScenarioLiveItem[];
  /** Scenarios of the last 24 h that the page no longer shows, with their logged (or live) outcome. */
  previous: PreviousScenario[];
  logEnabled: boolean;
  safety: typeof SAFETY;
  error?: string;
}

const scenarioId = (asOf: number, s: { role: string; direction: string }) => `${asOf}|${s.role}|${s.direction}`;

async function m1Since(loader: CandleLoader, symbol: string, since: number, now: number): Promise<Bar[]> {
  const count = Math.min(MAX_M1_BARS, Math.max(2, Math.ceil((now - since) / M1_MS) + 2));
  const bars = await loader(symbol, "M1", count);
  return bars.filter((b) => b.closeTime > since && b.closeTime <= now);
}

let liveCache: { key: string; at: number; value: ScenarioLiveView } | null = null;

export async function getScenarioLive(symbol = "XAUUSD", {
  env = process.env, snapshot = () => getMarketIntelSnapshot(symbol), loader = bridgeCandleLoader, quoteLoader = bridgeQuoteLoader,
  journalPath = defaultJournalPath(env), now = Date.now(), useCache = true,
}: Deps = {}): Promise<ScenarioLiveView> {
  const logEnabled = isScenarioLogEnabled(env);
  const view: ScenarioLiveView = {
    enabled: isMtfEnabled(env), symbol, generatedAt: now, asOf: null, quote: null, quoteFresh: false, items: [], previous: [], logEnabled, safety: SAFETY,
  };
  if (!view.enabled) return view;
  if (useCache && liveCache && liveCache.key === symbol && now - liveCache.at < LIVE_CACHE_MS) return liveCache.value;

  const snap = await snapshot();
  const mtf = snap.mtf;
  view.asOf = mtf?.asOf ?? null;
  const current = mtf ? mtf.scenarios.map((s) => ({ s, id: scenarioId(mtf.asOf, s) })) : [];

  let previous: LoggedScenario[] = [];
  if (logEnabled && journalPath) {
    const journal = await openJournal(journalPath);
    try {
      const ids = new Set(current.map((c) => c.id));
      previous = journal.listScenarioLog({ since: now - SCENARIO_EXPIRY_MS, limit: 50 }).filter((r) => !ids.has(r.id)).slice(0, PREVIOUS_LIMIT);
    } finally {
      journal.close();
    }
  }

  const [quoteResult, barsResult] = await Promise.allSettled([
    quoteLoader(symbol),
    current.length + previous.length > 0
      ? m1Since(loader, symbol, Math.min(mtf?.asOf ?? now, ...previous.filter((p) => !p.outcome).map((p) => p.asOf)), now)
      : Promise.resolve([] as Bar[]),
  ]);
  if (quoteResult.status === "fulfilled") {
    view.quote = quoteResult.value;
    view.quoteFresh = !!view.quote && now - view.quote.at <= QUOTE_MAX_AGE_MS;
  } else {
    view.quoteError = quoteResult.reason instanceof Error ? quoteResult.reason.message : String(quoteResult.reason);
  }
  const bars = barsResult.status === "fulfilled" ? barsResult.value : [];
  if (barsResult.status === "rejected") view.error = barsResult.reason instanceof Error ? barsResult.reason.message : String(barsResult.reason);

  view.items = current.map(({ s, id }) => ({
    id, role: s.role, direction: s.direction, entry: s.entry, stopLoss: s.stopLoss, takeProfit1: s.takeProfit1,
    track: trackScenario(s, { asOf: mtf!.asOf, bars, quote: view.quote, now }),
  }));
  view.previous = previous.map((p) => ({ ...p, track: p.outcome ? null : trackScenario(p, { asOf: p.asOf, bars, quote: view.quote, now }) }));
  if (useCache) liveCache = { key: symbol, at: now, value: view };
  return view;
}

export interface ScenarioTrackerRun { enabled: boolean; recorded: number; finalized: number; open: number; error?: string }

/** One tracker pass: grade open logged scenarios on closed M1 bars, then log the snapshot's new scenarios. */
export async function runScenarioTracker(symbol = "XAUUSD", {
  env = process.env, snapshot = () => getMarketIntelSnapshot(symbol), loader = bridgeCandleLoader, journalPath = defaultJournalPath(env), now = Date.now(),
}: Deps = {}): Promise<ScenarioTrackerRun> {
  if (!isScenarioLogEnabled(env) || !journalPath) return { enabled: false, recorded: 0, finalized: 0, open: 0 };
  const snap = await snapshot();
  const journal = await openJournal(journalPath, { now: () => now });
  try {
    let finalized = 0;
    let open = journal.listOpenScenarios({ since: now - TRACK_WINDOW_MS });
    if (open.length > 0) {
      const bars = await m1Since(loader, symbol, Math.min(...open.map((o) => o.asOf)), now);
      for (const o of open) {
        // Only closed bars decide a logged outcome; the clock alone never expires a scenario (bridge gaps).
        const lastBar = bars.length > 0 ? bars[bars.length - 1].closeTime : o.asOf;
        const t = trackScenario(o, { asOf: o.asOf, bars, now: lastBar });
        if (!t.final) continue;
        if (journal.recordScenarioOutcome({
          scenarioId: o.id, status: t.status, outcome: t.outcome!, r: t.r, filledAt: t.filledAt, closedAt: t.closedAt,
          reason: t.reason, mfeR: t.mfeR, maeR: t.maeR, trackerVersion: t.version,
        })) finalized += 1;
      }
      open = journal.listOpenScenarios({ since: now - TRACK_WINDOW_MS });
    }

    let recorded = 0;
    const mtf = snap.mtf;
    if (mtf) {
      const fresh = mtf.scenarios.filter((s) => !open.some((o) => o.asOf !== mtf.asOf && sameScenarioLevels(o, s)));
      recorded = journal.recordScenarios(fresh.map((s) => ({
        asOf: mtf.asOf, role: s.role, direction: s.direction, entry: s.entry, stopLoss: s.stopLoss, takeProfit1: s.takeProfit1,
        takeProfit2: s.takeProfit2, rr1: s.rr1, confidence: s.confidence, m15Status: s.m15.status, version: mtf.version, context: scenarioContext(s, mtf),
      }))).inserted;
    }
    return { enabled: true, recorded, finalized, open: journal.listOpenScenarios({ since: now - TRACK_WINDOW_MS }).length };
  } finally {
    journal.close();
  }
}

export interface ScenarioLogView {
  enabled: boolean; stats: ScenarioStats | null; recent: LoggedScenario[]; open: number; safety: typeof SAFETY;
}

export async function getScenarioLog({ env = process.env, journalPath = defaultJournalPath(env), sinceDays = null as number | null, now = Date.now() }:
  { env?: Env; journalPath?: string | null; sinceDays?: number | null; now?: number } = {}): Promise<ScenarioLogView> {
  if (!isScenarioLogEnabled(env) || !journalPath) return { enabled: false, stats: null, recent: [], open: 0, safety: SAFETY };
  const journal = await openJournal(journalPath);
  try {
    const since = sinceDays === null ? null : now - sinceDays * 24 * 60 * 60_000;
    const all = journal.listScenarioLog({ since, limit: 5000 });
    return {
      enabled: true,
      stats: scenarioStats(all.filter((r) => r.outcome)),
      recent: all.slice(0, 30),
      open: all.filter((r) => !r.outcome).length,
      safety: SAFETY,
    };
  } finally {
    journal.close();
  }
}

let trackerTimer: ReturnType<typeof setInterval> | null = null;

/** Runs the tracker every minute while the scenario log is on. Read-only; failures are swallowed. */
export function startMarketIntelScenarioTracker(env: Env = process.env, symbol = "XAUUSD"): boolean {
  if (trackerTimer || !isScenarioLogEnabled(env)) return false;
  let running = false;
  trackerTimer = setInterval(() => {
    if (running) return;
    running = true;
    void runScenarioTracker(symbol, { env }).catch(() => { /* advisory only */ }).finally(() => { running = false; });
  }, 60_000);
  trackerTimer.unref?.();
  return true;
}
