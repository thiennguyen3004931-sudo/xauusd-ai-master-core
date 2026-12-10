import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ACCOUNT_GUARD_DEFAULTS,
  checkAccountGuard,
  evaluateAccountGuard,
  resolveAccountGuardConfig,
  summarizeClosedBotPositions,
} from "./phase7c-account-guard.mjs";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 9, 12);
const config = resolveAccountGuardConfig({});
const BOT = [270713, 270714];

function closed(netPnls, lastCloseAt = NOW - HOUR) {
  return netPnls.map((netPnl, i) => ({ positionId: String(i + 1), netPnl, closeTime: lastCloseAt - (netPnls.length - 1 - i) * HOUR }));
}

function tempStateFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "account-guard-"));
  return path.join(dir, "state.json");
}

test("defaults are ON and invalid limits fail closed at start", () => {
  assert.deepEqual({ ...config }, { ...ACCOUNT_GUARD_DEFAULTS });
  assert.equal(config.enabled, true);
  assert.throws(() => resolveAccountGuardConfig({ ZIQ_PHASE7C_ACCOUNT_GUARD_MAX_DD_PERCENT: "0" }));
  assert.throws(() => resolveAccountGuardConfig({ ZIQ_PHASE7C_ACCOUNT_GUARD_MAX_CONSECUTIVE_LOSSES: "2.5" }));
  assert.throws(() => resolveAccountGuardConfig({ ZIQ_PHASE7C_ACCOUNT_GUARD_ENABLED: "maybe" }));
  assert.equal(resolveAccountGuardConfig({ ZIQ_PHASE7C_ACCOUNT_GUARD_ENABLED: "false" }).enabled, false);
});

test("within limits allows a new entry", () => {
  const decision = evaluateAccountGuard({ config, positions: closed([-50, 80, -40]), equity: 9_990, peakEquity: 10_000, nowMs: NOW });
  assert.equal(decision.blocked, false);
  assert.equal(decision.reason, "WITHIN_LIMITS");
});

test("drawdown from peak at the limit blocks and needs a manual reset", () => {
  const decision = evaluateAccountGuard({ config, positions: [], equity: 8_000, peakEquity: 10_000, nowMs: NOW });
  assert.equal(decision.blocked, true);
  assert.equal(decision.reason, "ACCOUNT_DRAWDOWN_LIMIT");
  assert.equal(decision.resetRequired, true);
});

test("rolling 7-day loss of 10% of peak blocks; older losses fall out of the window", () => {
  const recent = [{ positionId: "1", netPnl: -600, closeTime: NOW - 2 * HOUR }, { positionId: "2", netPnl: 100, closeTime: NOW - HOUR }, { positionId: "3", netPnl: -500, closeTime: NOW - HOUR / 2 }];
  const blocked = evaluateAccountGuard({ config, positions: recent, equity: 9_500, peakEquity: 10_000, nowMs: NOW });
  assert.equal(blocked.reason, "ROLLING_LOSS_LIMIT");
  const old = recent.map((row) => ({ ...row, closeTime: row.closeTime - 8 * 24 * HOUR }));
  assert.equal(evaluateAccountGuard({ config, positions: old, equity: 9_500, peakEquity: 10_000, nowMs: NOW }).blocked, false);
});

test("five losses in a row block until the cooldown after the last loss", () => {
  const losses = closed([30, -20, -20, -20, -20, -20], NOW - HOUR);
  const blocked = evaluateAccountGuard({ config, positions: losses, equity: 9_900, peakEquity: 10_000, nowMs: NOW });
  assert.equal(blocked.reason, "CONSECUTIVE_LOSS_COOLDOWN");
  assert.equal(blocked.consecutiveLosses, 5);
  assert.equal(blocked.cooldownUntil, NOW - HOUR + 12 * HOUR);
  const later = evaluateAccountGuard({ config, positions: losses, equity: 9_900, peakEquity: 10_000, nowMs: NOW + 12 * HOUR });
  assert.equal(later.blocked, false);
  const brokenStreak = closed([-20, -20, -20, -20, 10, -20], NOW - HOUR);
  assert.equal(evaluateAccountGuard({ config, positions: brokenStreak, equity: 9_900, peakEquity: 10_000, nowMs: NOW }).blocked, false);
});

test("missing equity or history fails closed", () => {
  assert.equal(evaluateAccountGuard({ config, positions: [], equity: NaN, peakEquity: 10_000, nowMs: NOW }).reason, "ACCOUNT_GUARD_DATA_UNAVAILABLE");
  assert.equal(evaluateAccountGuard({ config, positions: null, equity: 10_000, peakEquity: 10_000, nowMs: NOW }).reason, "ACCOUNT_GUARD_DATA_UNAVAILABLE");
});

test("closed bot positions are grouped by position id; manual trades are ignored", () => {
  const deals = [
    { isTradingDeal: true, positionId: "10", magic: 270713, entry: "IN", netPnl: -0.21, timestamp: 1 },
    { isTradingDeal: true, positionId: "10", magic: 270713, entry: "OUT", netPnl: 40, timestamp: 5 },
    { isTradingDeal: true, positionId: "10", magic: 270713, entry: "OUT", netPnl: -60, timestamp: 9 },
    { isTradingDeal: true, positionId: "11", magic: 0, entry: "IN", netPnl: 0, timestamp: 2 },
    { isTradingDeal: true, positionId: "11", magic: 0, entry: "OUT", netPnl: -500, timestamp: 3 },
    { isTradingDeal: false, positionId: "0", magic: 0, entry: "IN", netPnl: 1_000, timestamp: 4 },
  ];
  const rows = summarizeClosedBotPositions(deals, BOT);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].positionId, "10");
  assert.equal(rows[0].closeTime, 9);
  assert.ok(Math.abs(rows[0].netPnl - -20.21) < 1e-9);
});

test("peak is stored per login and a new login starts a fresh peak", async () => {
  const stateFile = tempStateFile();
  const fetchDeals = async () => [];
  const run = (accountLogin, equity) => checkAccountGuard({ config, stateFile, accountLogin, equity, nowMs: NOW, botMagicNumbers: BOT, fetchDeals });
  assert.equal((await run(111, 10_000)).blocked, false);
  assert.equal((await run(111, 10_500)).peakEquity, 10_500);
  const dd = await run(111, 8_400);
  assert.equal(dd.reason, "ACCOUNT_DRAWDOWN_LIMIT");
  assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8")).peakEquity, 10_500);
  const otherAccount = await run(222, 1_000);
  assert.equal(otherAccount.blocked, false);
  assert.equal(otherAccount.peakEquity, 1_000);
});

test("deal history failure or a corrupt state file blocks new entries", async () => {
  const stateFile = tempStateFile();
  const failing = await checkAccountGuard({ config, stateFile, accountLogin: 111, equity: 10_000, nowMs: NOW, botMagicNumbers: BOT, fetchDeals: async () => { throw new Error("bridge down"); } });
  assert.equal(failing.reason, "ACCOUNT_GUARD_DATA_UNAVAILABLE");
  fs.writeFileSync(stateFile, "{not json", "utf8");
  const corrupt = await checkAccountGuard({ config, stateFile, accountLogin: 111, equity: 10_000, nowMs: NOW, botMagicNumbers: BOT, fetchDeals: async () => [] });
  assert.equal(corrupt.reason, "ACCOUNT_GUARD_DATA_UNAVAILABLE");
});

test("disabled guard allows without reading anything", async () => {
  const off = resolveAccountGuardConfig({ ZIQ_PHASE7C_ACCOUNT_GUARD_ENABLED: "false" });
  const decision = await checkAccountGuard({ config: off, stateFile: "/nonexistent/x.json", accountLogin: 0, equity: NaN, nowMs: NOW, botMagicNumbers: BOT, fetchDeals: async () => { throw new Error("must not be called"); } });
  assert.equal(decision.blocked, false);
});

test("TREND and SIDEWAY check the guard before sending a new order", () => {
  for (const [file, orderMarker] of [
    ["./run-phase7b-demo-controller.ts", "state.pendingEntry = pendingEntry;"],
    ["./run-phase7c-sideway-controller.mjs", '"/v1/orders"'],
  ]) {
    const source = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    const guard = source.indexOf("checkAccountGuard({");
    const block = source.indexOf('journal("ENTRY_ACCOUNT_GUARD_BLOCK"');
    const order = source.indexOf(orderMarker, block);
    assert.ok(guard > 0 && block > guard && order > block, file);
    assert.match(source, /const accountGuardConfig = resolveAccountGuardConfig\(\);/);
  }
});

test("controllers read the canonical deal window from the control API, not broker history", () => {
  const route = fs.readFileSync(new URL("../apps/api/src/routes/phase7c-canonical-deal-ledger.route.ts", import.meta.url), "utf8");
  assert.match(route, /router\.get\("\/deals"/);
  assert.doesNotMatch(route, /router\.(post|put|patch|delete)\(/);
  for (const file of ["./run-phase7b-demo-controller.ts", "./run-phase7c-sideway-controller.mjs"]) {
    const source = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    const guard = source.slice(source.indexOf("checkAccountGuard({"), source.indexOf('journal("ENTRY_ACCOUNT_GUARD_BLOCK"'));
    assert.doesNotMatch(guard, /\/v1\/history\/deals/, file);
    assert.match(source, /\/api\/v1\/phase7c-canonical-ledger\/deals\?/, file);
  }
});
