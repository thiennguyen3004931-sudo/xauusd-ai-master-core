// Phase7C Bridge/Web health watchdog — decision logic unit tests (no Windows, no MT5, no network, no orders).
import test from "node:test";
import assert from "node:assert/strict";
import {
  TASK_RESULT_OPERATOR_REFUSED,
  TASK_RESULT_QUEUED,
  classifyTask,
  evaluateWatchdog,
  formatTelegramAlert,
  parseEnvText,
  readBridgeEndpoint,
} from "./lib/phase7c-health-watchdog.mjs";

const MIN = 60_000;
const T0 = Date.UTC(2026, 10, 30, 4, 0, 0);

const upProbe = (overrides = {}) => ({
  botExpectedRunning: true,
  api: { up: true, bridgeReachable: true },
  ui: { up: true },
  bridge: { up: true },
  tasks: {
    bridge: { name: "XAUUSD-Phase7C-Bridge", exists: true, state: "Running", lastTaskResult: 0x41301 },
    web: { name: "XAUUSD-Phase7B-Web", exists: true, state: "Running", lastTaskResult: 0x41301 },
  },
  ...overrides,
});

const webDown = (base = upProbe()) => ({ ...base, api: { up: false }, ui: { up: false } });
const bridgeDown = (base = upProbe()) => ({ ...base, bridge: { up: false }, api: { up: true, bridgeReachable: false } });

function run(probes, { start = T0, stepMs = 2 * MIN, config } = {}) {
  let state = null;
  const all = [];
  probes.forEach((probe, index) => {
    const result = evaluateWatchdog({ previous: state, probe, nowMs: start + index * stepMs, config });
    state = result.state;
    all.push(result);
  });
  return all;
}

test("task stuck codes are the Task Scheduler values seen on the bot machine", () => {
  assert.equal(TASK_RESULT_OPERATOR_REFUSED, 0x800710e0);
  assert.equal(TASK_RESULT_QUEUED, 0x41325);
});

test("classifyTask recognises running, idle, queued, refused, disabled and missing tasks", () => {
  assert.equal(classifyTask({ exists: false }), "MISSING");
  assert.equal(classifyTask({ exists: true, state: "Disabled" }), "DISABLED");
  assert.equal(classifyTask({ exists: true, state: "Running", lastTaskResult: 0x41301 }), "RUNNING");
  assert.equal(classifyTask({ exists: true, state: "Queued", lastTaskResult: 0 }), "QUEUED");
  assert.equal(classifyTask({ exists: true, state: "Ready", lastTaskResult: TASK_RESULT_QUEUED }), "QUEUED");
  assert.equal(classifyTask({ exists: true, state: "Ready", lastTaskResult: TASK_RESULT_OPERATOR_REFUSED }), "REFUSED");
  // Get-ScheduledTaskInfo can surface the HRESULT as a signed Int32.
  assert.equal(classifyTask({ exists: true, state: "Ready", lastTaskResult: TASK_RESULT_OPERATOR_REFUSED | 0 }), "REFUSED");
  assert.equal(classifyTask({ exists: true, state: "Ready", lastTaskResult: 0 }), "IDLE");
});

test("all healthy: no alert", () => {
  const [first, second] = run([upProbe(), upProbe()]);
  assert.deepEqual(first.alerts, []);
  assert.deepEqual(second.alerts, []);
  assert.equal(second.state.components.web.status, "UP");
  assert.equal(second.state.components.bridge.status, "UP");
});

test("a single failed probe is not an outage (needs two consecutive failures)", () => {
  const results = run([upProbe(), webDown(), upProbe()]);
  assert.deepEqual(results.flatMap((r) => r.alerts), []);
});

test("Web down while bot is meant to run: one CRITICAL alert, then reminders, then one recovery", () => {
  const probes = [upProbe(), webDown(), webDown(), webDown(), ...Array(7).fill(webDown()), upProbe()];
  const results = run(probes, { stepMs: 2 * MIN });
  const alerts = results.flatMap((r, i) => r.alerts.map((a) => ({ ...a, i })));
  const down = alerts.filter((a) => a.type === "COMPONENT_DOWN");
  assert.equal(down[0].component, "web");
  assert.equal(down[0].severity, "CRITICAL");
  assert.equal(down[0].i, 2);
  // Default reminder every 15 minutes: probes at 2,4..20 min of downtime → a reminder at >=15 min after first alert.
  const reminders = alerts.filter((a) => a.type === "COMPONENT_STILL_DOWN");
  assert.equal(reminders.length, 1);
  const recovered = alerts.filter((a) => a.type === "COMPONENT_RECOVERED");
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].component, "web");
  assert.equal(recovered[0].i, probes.length - 1);
});

test("Bridge down (MT5 bridge unreachable) while bot is meant to run alerts CRITICAL for bridge only", () => {
  const results = run([upProbe(), bridgeDown(), bridgeDown()]);
  const alerts = results.flatMap((r) => r.alerts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].component, "bridge");
  assert.equal(alerts[0].severity, "CRITICAL");
});

test("Bridge HTTP up but Control API reports MT5 bridge not reachable counts as bridge down", () => {
  const degraded = { ...upProbe(), api: { up: true, bridgeReachable: false } };
  const alerts = run([upProbe(), degraded, degraded]).flatMap((r) => r.alerts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].component, "bridge");
});

test("when Web is down the bridge is judged by its own port only", () => {
  const probe = { ...upProbe(), api: { up: false }, ui: { up: false }, bridge: { up: true } };
  const alerts = run([upProbe(), probe, probe]).flatMap((r) => r.alerts);
  assert.deepEqual(alerts.map((a) => a.component), ["web"]);
});

test("bot intentionally stopped (manual start only): outages are recorded but not sent", () => {
  const idle = (p) => ({ ...p, botExpectedRunning: false });
  const results = run([idle(upProbe()), idle(webDown()), idle(webDown()), idle(upProbe())]);
  assert.deepEqual(results.flatMap((r) => r.alerts), []);
  assert.equal(results[2].state.components.web.status, "DOWN");
});

test("alertWhenIdle=true sends WARNING (not CRITICAL) outages while the bot is stopped", () => {
  const idle = (p) => ({ ...p, botExpectedRunning: false });
  const alerts = run([idle(upProbe()), idle(webDown()), idle(webDown())], { config: { alertWhenIdle: true } })
    .flatMap((r) => r.alerts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].severity, "WARNING");
});

test("outage that started while idle is escalated when the bot becomes expected to run", () => {
  const idle = (p) => ({ ...p, botExpectedRunning: false });
  const results = run([idle(webDown()), idle(webDown()), webDown()]);
  const alerts = results.flatMap((r) => r.alerts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, "COMPONENT_DOWN");
  assert.equal(alerts[0].severity, "CRITICAL");
});

test("a task stuck Queued / refused (0x800710E0) alerts once per episode even when the bot is stopped", () => {
  const stuck = (p) => ({
    ...p,
    botExpectedRunning: false,
    tasks: { ...p.tasks, web: { name: "XAUUSD-Phase7B-Web", exists: true, state: "Queued", lastTaskResult: TASK_RESULT_OPERATOR_REFUSED } },
  });
  const results = run([stuck(webDown()), stuck(webDown()), stuck(webDown()), stuck(webDown())]);
  const alerts = results.flatMap((r) => r.alerts);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, "TASK_STUCK");
  assert.equal(alerts[0].task, "XAUUSD-Phase7B-Web");
});

test("stuck-task reminder repeats after the stuck reminder interval and clears when the task runs", () => {
  const stuckTask = { name: "XAUUSD-Phase7C-Bridge", exists: true, state: "Queued", lastTaskResult: 0 };
  const stuck = { ...bridgeDown(), botExpectedRunning: false, tasks: { ...upProbe().tasks, bridge: stuckTask } };
  const probes = [...Array(33).fill(stuck), { ...upProbe(), botExpectedRunning: false }, stuck, stuck];
  const alerts = run(probes, { stepMs: 2 * MIN }).flatMap((r) => r.alerts).filter((a) => a.type === "TASK_STUCK");
  // first at probe 1, reminder after 60 min (probe 31), new episode after it cleared (probe 35)
  assert.equal(alerts.length, 3);
});

test("evaluateWatchdog never mutates the previous state object", () => {
  const first = evaluateWatchdog({ previous: null, probe: upProbe(), nowMs: T0 });
  const frozen = JSON.parse(JSON.stringify(first.state));
  evaluateWatchdog({ previous: first.state, probe: webDown(), nowMs: T0 + MIN });
  assert.deepEqual(first.state, frozen);
});

test("formatTelegramAlert gives a Vietnamese, HTML-safe message without secrets", () => {
  const text = formatTelegramAlert(
    { type: "COMPONENT_DOWN", component: "web", severity: "CRITICAL", downSinceMs: T0 },
    { nowMs: T0 + 4 * MIN, timeZone: "Asia/Ho_Chi_Minh" },
  );
  assert.match(text, /XAUUSD AI MASTER/);
  assert.match(text, /Web\/API/);
  assert.match(text, /KHẨN/);
  assert.match(text, /4 phút/);
  assert.doesNotMatch(text, /<script|token|MT5_API_KEY/i);

  const stuck = formatTelegramAlert(
    { type: "TASK_STUCK", task: "XAUUSD-Phase7B-Web<x>", classification: "REFUSED", severity: "WARNING" },
    { nowMs: T0 },
  );
  assert.match(stuck, /0x800710E0/);
  assert.match(stuck, /XAUUSD-Phase7B-Web&lt;x&gt;/);
});

test("parseEnvText and readBridgeEndpoint read host/port only", () => {
  const env = parseEnvText("﻿MT5_BRIDGE_HOST=127.0.0.1\n# c\nMT5_BRIDGE_PORT=\"8766\"\nMT5_API_KEY=secret-value-xxxxxxxx\n");
  assert.equal(env.MT5_BRIDGE_PORT, "8766");
  const endpoint = readBridgeEndpoint(env);
  assert.deepEqual(endpoint, { host: "127.0.0.1", port: 8766 });
  assert.ok(!("apiKey" in endpoint));
  assert.deepEqual(readBridgeEndpoint({}), { host: "127.0.0.1", port: 8765 });
  assert.deepEqual(readBridgeEndpoint({ MT5_BRIDGE_PORT: "abc" }), { host: "127.0.0.1", port: 8765 });
});

test("runner end to end against local fake servers: GET-only probes, status written, no Telegram configured", async () => {
  const http = await import("node:http");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { execFile } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const seen = [];
  const listen = (handler) =>
    new Promise((resolve) => {
      const server = http.createServer((req, res) => { seen.push(`${req.method} ${req.url}`); handler(req, res); });
      server.listen(0, "127.0.0.1", () => resolve(server));
    });
  const api = await listen((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ running: true, bridge: { reachable: true } })); });
  const ui = await listen((req, res) => res.end("<html></html>"));
  const bridge = await listen((req, res) => { res.statusCode = 401; res.end(); });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "phase7c-watchdog-"));
  try {
    const runtime = path.join(root, ".runtime");
    fs.mkdirSync(path.join(runtime, "phase7c-lifecycle-broker", "state"), { recursive: true });
    fs.writeFileSync(path.join(runtime, "phase7c-executor-task-config.json"), JSON.stringify({
      workDir: runtime, controlApiUrl: `http://127.0.0.1:${api.address().port}`, envFile: "bridge.env", telegramEnvFile: "missing.env",
    }));
    fs.writeFileSync(path.join(root, "bridge.env"), `MT5_BRIDGE_HOST=127.0.0.1\nMT5_BRIDGE_PORT=${bridge.address().port}\nMT5_API_KEY=synthetic-not-read-0000\n`);
    fs.writeFileSync(path.join(runtime, "phase7c-lifecycle-broker", "state", "desired-executor-state.json"), JSON.stringify({ version: 1, desiredExecutorState: "RUNNING" }));
    const runner = path.join(path.dirname(fileURLToPath(import.meta.url)), "run-phase7c-health-watchdog.mjs");
    const out = await new Promise((resolve, reject) =>
      execFile(process.execPath, [runner, "--project-root", root, "--web-port", String(ui.address().port)], (err, stdout, stderr) =>
        err ? reject(new Error(stderr || err.message)) : resolve(stdout)));
    assert.match(out, /PHASE7C_HEALTH_WATCHDOG=OK\|WEB=UP\|BRIDGE=UP\|BOT_EXPECTED=true/);
    const status = JSON.parse(fs.readFileSync(path.join(runtime, "phase7c-health-watchdog", "status.json"), "utf8"));
    assert.equal(status.telegramConfigured, false);
    assert.equal(status.bridge.mt5ReachableFromApi, true);
    assert.ok(seen.every((line) => line.startsWith("GET ")), seen.join(","));
    assert.ok(fs.existsSync(path.join(runtime, "phase7c-health-watchdog", "state.json")));
  } finally {
    api.close(); ui.close(); bridge.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
