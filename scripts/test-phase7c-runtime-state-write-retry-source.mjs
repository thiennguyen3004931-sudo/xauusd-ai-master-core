// Contract: every Phase 7C runtime that rewrites a state/heartbeat file on a timer
// must go through writeStateFileAtomicSync, which retries the transient Windows
// rename errors (EPERM/EBUSY/EACCES) raised while another process (API, verify
// script, antivirus) briefly holds the target open. A bare fs.renameSync fails
// on the first EPERM and, at TREND startup, crashes the controller.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = process.cwd();
const RUNTIMES = [
  "scripts/run-phase7c-trend-controller.mjs",
  "scripts/run-phase7c-sideway-controller.mjs",
  "scripts/run-phase7c-health-watchdog.mjs",
  "scripts/run-phase7c-auto-journal.mjs",
  "scripts/run-phase7c-telegram-mode-controller.mjs",
  "scripts/run-phase7c-regime-notifier.mjs",
];

for (const relative of RUNTIMES) {
  const source = fs.readFileSync(path.join(root, relative), "utf8");

  test(`${relative} imports the retrying atomic state writer`, () => {
    assert.match(
      source,
      /import\s*\{\s*writeStateFileAtomicSync\s*\}\s*from\s*"\.\/phase7c-atomic-state-write\.mjs";/,
    );
  });

  test(`${relative} has no bare rename for state files`, () => {
    assert.doesNotMatch(source, /\bfs\.renameSync\s*\(/);
    // fs/promises rename: an EPERM inside the Telegram controller's catch block
    // is an unhandled rejection at top level and kills the process.
    assert.doesNotMatch(source, /\bawait\s+rename\s*\(/);
  });
}

test("TREND heartbeat writes through the retrying writer", () => {
  const source = fs.readFileSync(path.join(root, RUNTIMES[0]), "utf8");
  const start = source.indexOf("function writeTrendRuntimeState(");
  const end = source.indexOf("function startTrendRuntimeHeartbeat(");
  assert.ok(start > 0 && end > start);
  assert.match(source.slice(start, end), /writeStateFileAtomicSync\(\s*runtimePath,/);
});

test("SIDEWAY saveState writes through the retrying writer", () => {
  const source = fs.readFileSync(path.join(root, RUNTIMES[1]), "utf8");
  assert.match(
    source,
    /function saveState\(\)\s*\{\s*writeStateFileAtomicSync\(statePath,/,
  );
});
