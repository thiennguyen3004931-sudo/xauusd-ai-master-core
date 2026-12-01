import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bar } from "@xauusd/market-intel";
import {
  getScenarioLive, getScenarioLog, runScenarioTracker, type QuoteLoader, type SnapshotSource,
} from "./market-intel-scenarios.service";
import type { CandleLoader, MarketIntelSnapshot } from "./market-intel.service";

const M1 = 60_000;
const AS_OF = Date.UTC(2026, 11, 1, 9, 30);
const ON = { ZIQ_MARKET_INTEL_MTF_ENABLED: "true" };

const sell = { role: "PRIMARY", direction: "SELL", entry: 3636.15, stopLoss: 3642.31, takeProfit1: 3619.55, takeProfit2: 3617.65, rr1: 2.7, confidence: 55,
  invalidation: { price: 3642.31, text: "" }, m15: { status: "WAITING", triggers: [] }, botStopRule: { stopDistance: 6.16, withinRule: true, note: "" } };
const newSell = { ...sell, entry: 3659.03, stopLoss: 3672.96, takeProfit1: 3640, invalidation: { price: 3672.96, text: "" } };

function snap(asOf: number, scenarios: object[]): SnapshotSource {
  return async () => ({ mtf: { version: "mtf-v1", asOf, scenarios, h4: { state: "TREND_DOWN" }, h1: { state: "PULLBACK" } } } as unknown as MarketIntelSnapshot);
}

function m1(prices: number[], start = AS_OF): Bar[] {
  let prev = prices[0];
  return prices.map((p, i) => {
    const b = { openTime: start + i * M1, closeTime: start + (i + 1) * M1, open: prev, close: p, high: Math.max(prev, p), low: Math.min(prev, p) };
    prev = p;
    return b;
  });
}

function loaderOf(bars: Bar[], asked: { tf: string; count: number }[] = []): CandleLoader {
  return async (_s, tf, count) => { asked.push({ tf, count }); return bars.slice(-count); };
}

const tmp = () => mkdtempSync(join(tmpdir(), "mi-scen-"));

test("live view is OFF with MTF off: no bridge request", async () => {
  let calls = 0;
  const v = await getScenarioLive("XAUUSD", { env: {}, snapshot: snap(AS_OF, [sell]), loader: async () => { calls += 1; return []; }, quoteLoader: async () => { calls += 1; return null; }, useCache: false });
  assert.equal(v.enabled, false);
  assert.equal(calls, 0);
  assert.deepEqual(v.items, []);
});

test("screenshot case: live quote at 3655 marks the SELL as SL hit right away", async () => {
  const now = AS_OF + 5 * M1 + 10_000;
  const asked: { tf: string; count: number }[] = [];
  const quote: QuoteLoader = async () => ({ bid: 3655, ask: 3655.3, at: now - 2_000 });
  const v = await getScenarioLive("XAUUSD", { env: ON, snapshot: snap(AS_OF, [sell]), loader: loaderOf(m1([3632, 3634, 3637, 3639, 3641]), asked), quoteLoader: quote, now, useCache: false, journalPath: null });
  assert.equal(v.enabled, true);
  assert.equal(v.quote?.bid, 3655);
  assert.equal(v.items.length, 1);
  assert.equal(v.items[0].track.status, "SL_HIT");
  assert.equal(v.items[0].track.final, true);
  assert.ok(asked.every((a) => a.tf === "M1"));
  assert.ok(asked[0].count >= 6 && asked[0].count <= 3000);
});

test("bridge quote failure still returns bar-based tracking", async () => {
  const now = AS_OF + 5 * M1;
  const v = await getScenarioLive("XAUUSD", { env: ON, snapshot: snap(AS_OF, [sell]), loader: loaderOf(m1([3632, 3637, 3634])), quoteLoader: async () => { throw new Error("down"); }, now, useCache: false, journalPath: null });
  assert.equal(v.quote, null);
  assert.equal(v.items[0].track.status, "ACTIVE");
  assert.match(v.quoteError ?? "", /down/);
});

test("tracker logs each scenario; a newer scenario does not erase the old one's failure", async () => {
  const dir = tmp();
  const file = join(dir, "j.sqlite");
  try {
    // 09:30 SELL logged, price rallies through SL by 09:45.
    const bars = m1([3632, 3634, 3637, 3640, 3643, 3650, 3655, 3655, 3655, 3655, 3655, 3655, 3655, 3655, 3655, 3655]);
    const first = await runScenarioTracker("XAUUSD", { env: ON, snapshot: snap(AS_OF, [sell]), loader: loaderOf([]), journalPath: file, now: AS_OF + 30_000 });
    assert.equal(first.recorded, 1);
    assert.equal(first.finalized, 0);
    // 09:45 new SELL at 3659.03 replaces it on the page; the tracker still grades the 09:30 one.
    const second = await runScenarioTracker("XAUUSD", { env: ON, snapshot: snap(AS_OF + 15 * M1, [newSell]), loader: loaderOf(bars), journalPath: file, now: AS_OF + 16 * M1 });
    assert.equal(second.recorded, 1);
    assert.equal(second.finalized, 1);
    const again = await runScenarioTracker("XAUUSD", { env: ON, snapshot: snap(AS_OF + 15 * M1, [newSell]), loader: loaderOf(bars), journalPath: file, now: AS_OF + 17 * M1 });
    assert.equal(again.recorded, 0);
    assert.equal(again.finalized, 0);

    const log = await getScenarioLog({ env: ON, journalPath: file });
    assert.equal(log.enabled, true);
    assert.equal(log.recent.length, 2);
    const old = log.recent.find((r) => r.asOf === AS_OF);
    assert.equal(old?.outcome, "LOSS");
    assert.equal(old?.status, "SL_HIT");
    assert.match(old?.reason ?? "", /3642\.31/);
    assert.equal(old?.context?.h4, "TREND_DOWN");
    assert.equal(log.stats?.failures.length, 1);
    assert.equal(log.stats?.overall.losses, 1);

    // The live view also shows the replaced scenario with its logged outcome.
    const live = await getScenarioLive("XAUUSD", { env: ON, snapshot: snap(AS_OF + 15 * M1, [newSell]), loader: loaderOf(bars), quoteLoader: async () => null, now: AS_OF + 17 * M1, useCache: false, journalPath: file });
    assert.equal(live.previous.length, 1);
    assert.equal(live.previous[0].outcome, "LOSS");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a re-issued scenario with the same levels is logged once", async () => {
  const dir = tmp();
  const file = join(dir, "j.sqlite");
  try {
    await runScenarioTracker("XAUUSD", { env: ON, snapshot: snap(AS_OF, [sell]), loader: loaderOf([]), journalPath: file, now: AS_OF + 1 });
    const r = await runScenarioTracker("XAUUSD", { env: ON, snapshot: snap(AS_OF + 15 * M1, [{ ...sell, entry: sell.entry + 0.2 }]), loader: loaderOf(m1([3630, 3631])), journalPath: file, now: AS_OF + 16 * M1 });
    assert.equal(r.recorded, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scenario log can be opted out and is off with MTF off", async () => {
  const off = await runScenarioTracker("XAUUSD", { env: { ...ON, ZIQ_MARKET_INTEL_SCENARIO_LOG_ENABLED: "false" }, snapshot: snap(AS_OF, [sell]), loader: loaderOf([]), journalPath: ":memory:", now: AS_OF });
  assert.equal(off.enabled, false);
  const log = await getScenarioLog({ env: {}, journalPath: ":memory:" });
  assert.equal(log.enabled, false);
});

test("expiry is only logged once bars really reach 24h (bridge gaps do not fake a NO_FILL)", async () => {
  const dir = tmp();
  const file = join(dir, "j.sqlite");
  try {
    await runScenarioTracker("XAUUSD", { env: ON, snapshot: snap(AS_OF, [sell]), loader: loaderOf([]), journalPath: file, now: AS_OF + 1 });
    const r = await runScenarioTracker("XAUUSD", { env: ON, snapshot: snap(AS_OF, [sell]), loader: loaderOf(m1([3630, 3630])), journalPath: file, now: AS_OF + 30 * 60 * M1 });
    assert.equal(r.finalized, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("source is read-only: GET only to the bridge, no order or runtime paths", () => {
  const src = readFileSync(new URL("./market-intel-scenarios.service.ts", import.meta.url), "utf8");
  assert.ok(!/method:\s*"(POST|PUT|PATCH|DELETE)"/.test(src));
  assert.ok(!/\/v1\/orders|\/v1\/positions|order_send|BOT_MODE\s*=|LIVE_ARM/i.test(src));
  const route = readFileSync(new URL("../routes/market-intel.route.ts", import.meta.url), "utf8");
  assert.ok(!/router\.(post|put|patch|delete)/.test(route));
});
