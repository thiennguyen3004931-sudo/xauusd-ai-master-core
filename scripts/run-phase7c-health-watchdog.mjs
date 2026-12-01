#!/usr/bin/env node
// Phase7C Bridge/Web health watchdog — one probe per run (scheduled every 2 minutes as SYSTEM).
//
// Read-only and alert-only:
//   - probes the Control API, the Web UI and the MT5 Bridge port with GET requests only;
//   - reads Task Scheduler state of the Bridge/Web tasks (Get-ScheduledTask, no mutation);
//   - reads the lifecycle broker's durable desired state to know if the bot is meant to run;
//   - sends Telegram alerts (the only POST) and writes its own state under .runtime.
// It never starts/stops/repairs a task, never changes BOT_MODE or LIVE ARM, never touches orders,
// and never reads the MT5 bridge API key.
//
//   node scripts/run-phase7c-health-watchdog.mjs                 # one probe, alerts if needed
//   node scripts/run-phase7c-health-watchdog.mjs --dry-run       # print decision, send/write nothing
//   node scripts/run-phase7c-health-watchdog.mjs --test-alert    # send one test Telegram message
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { writeStateFileAtomicSync } from "./phase7c-atomic-state-write.mjs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  evaluateWatchdog,
  formatTelegramAlert,
  parseEnvText,
  readBridgeEndpoint,
} from "./lib/phase7c-health-watchdog.mjs";

dns.setDefaultResultOrder("ipv4first");

const TIME_ZONE = "Asia/Ho_Chi_Minh";
const TASK_NAME_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

function parseArgs(argv) {
  const args = {
    projectRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    webPort: 5717,
    dryRun: false,
    testAlert: false,
    alertWhenIdle: false,
    bridgeTasks: ["XAUUSD-Phase7C-Bridge", "XAUUSD-Phase7B-Bridge"],
    webTask: "XAUUSD-Phase7B-Web",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--project-root") args.projectRoot = path.resolve(argv[++i]);
    else if (arg === "--web-port") args.webPort = Number.parseInt(argv[++i], 10);
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--test-alert") args.testAlert = true;
    else if (arg === "--alert-when-idle") args.alertWhenIdle = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(args.webPort) || args.webPort < 1024 || args.webPort > 65535) throw new Error("--web-port is invalid.");
  for (const name of [...args.bridgeTasks, args.webTask]) {
    if (!TASK_NAME_PATTERN.test(name)) throw new Error(`Invalid task name: ${name}`);
  }
  return args;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeStateFileAtomicSync(file, JSON.stringify(value, null, 2));
}

function resolveFrom(root, value) {
  if (!value) return null;
  return path.isAbsolute(value) ? value : path.join(root, value);
}

async function httpGet(url, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method: "GET", signal: controller.signal });
    let body = null;
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("json")) {
      try { body = await response.json(); } catch { body = null; }
    } else {
      await response.arrayBuffer().catch(() => null);
    }
    return { answered: true, status: response.status, body };
  } catch (error) {
    return { answered: false, status: 0, body: null, error: error?.name === "AbortError" ? "timeout" : String(error?.cause?.code ?? error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}

function queryTasks(names) {
  if (process.platform !== "win32") return names.map((name) => ({ name, exists: false, error: "NOT_WINDOWS" }));
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$names = $env:PHASE7C_WATCHDOG_TASK_NAMES -split ','",
    "$out = foreach ($n in $names) {",
    "  $t = Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue",
    "  if ($null -eq $t) { [pscustomobject]@{ name = $n; exists = $false } }",
    "  else {",
    "    $i = $t | Get-ScheduledTaskInfo",
    "    [pscustomobject]@{ name = $n; exists = $true; state = [string]$t.State; lastTaskResult = [int64]$i.LastTaskResult; lastRunTime = [string]$i.LastRunTime }",
    "  }",
    "}",
    "ConvertTo-Json -InputObject @($out) -Compress",
  ].join("\n");
  const exe = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  try {
    const stdout = execFileSync(exe, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
      env: { ...process.env, PHASE7C_WATCHDOG_TASK_NAMES: names.join(",") },
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout.trim() || "[]");
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (error) {
    return names.map((name) => ({ name, exists: false, error: `QUERY_FAILED:${error?.code ?? "unknown"}` }));
  }
}

function pickBridgeTask(tasks, preferred) {
  for (const name of preferred) {
    const task = tasks.find((t) => t.name === name);
    if (task?.exists && task.state !== "Disabled") return task;
  }
  return tasks.find((t) => t.name === preferred[0]) ?? { name: preferred[0], exists: false };
}

async function sendTelegram(telegram, text) {
  const response = await fetch(`https://api.telegram.org/bot${telegram.token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: telegram.chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Telegram HTTP ${response.status}`);
}

function loadTelegram(file) {
  if (!file || !fs.existsSync(file)) return null;
  const env = parseEnvText(fs.readFileSync(file, "utf8"));
  const token = String(env.ZIQ_TELEGRAM_BOT_TOKEN ?? "").trim();
  const chatId = String(env.ZIQ_TELEGRAM_CHAT_ID ?? "").trim();
  return token && chatId ? { token, chatId } : null;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const nowMs = Date.now();
  const configPath = path.join(args.projectRoot, ".runtime", "phase7c-executor-task-config.json");
  const config = readJson(configPath);
  if (!config) throw new Error(`Executor task config not found or invalid: ${configPath}`);

  const workDir = resolveFrom(args.projectRoot, String(config.workDir ?? "")) ?? path.join(args.projectRoot, ".runtime");
  const controlApiUrl = String(config.controlApiUrl ?? "http://127.0.0.1:3711").replace(/\/+$/, "");
  const telegram = loadTelegram(resolveFrom(args.projectRoot, String(config.telegramEnvFile ?? "")));
  const watchdogDir = path.join(workDir, "phase7c-health-watchdog");
  const statePath = path.join(watchdogDir, "state.json");
  const statusPath = path.join(watchdogDir, "status.json");
  const logPath = path.join(watchdogDir, "alerts.log");

  if (args.testAlert) {
    if (!telegram) throw new Error("Telegram is not configured in the executor task config.");
    await sendTelegram(telegram, formatTelegramAlert({ type: "TEST" }, { nowMs, timeZone: TIME_ZONE }));
    console.log("PHASE7C_HEALTH_WATCHDOG_TEST_ALERT=SENT");
    return;
  }

  const accountState = readJson(path.join(workDir, "phase7c-account-mode.json"));
  const bridgeEnvFile = resolveFrom(args.projectRoot, String(accountState?.envFile ?? config.envFile ?? ""));
  const bridgeEnv = bridgeEnvFile && fs.existsSync(bridgeEnvFile) ? parseEnvText(fs.readFileSync(bridgeEnvFile, "utf8")) : {};
  const bridgeEndpoint = readBridgeEndpoint(bridgeEnv);

  const desired = readJson(path.join(workDir, "phase7c-lifecycle-broker", "state", "desired-executor-state.json"));
  const botExpectedRunning = String(desired?.desiredExecutorState ?? "").trim().toUpperCase() === "RUNNING";

  const [api, ui, bridge] = await Promise.all([
    httpGet(`${controlApiUrl}/api/v1/phase7c/lifecycle`),
    httpGet(`http://127.0.0.1:${args.webPort}/phase7c-control-center`),
    // No API key is sent: any HTTP answer (normally 401/403) proves the Bridge process is listening.
    httpGet(`http://${bridgeEndpoint.host}:${bridgeEndpoint.port}/health`),
  ]);
  const taskRows = queryTasks([...args.bridgeTasks, args.webTask]);
  const probe = {
    botExpectedRunning,
    api: {
      up: api.answered && api.status >= 200 && api.status < 300 && api.body != null,
      bridgeReachable: api.body?.bridge?.reachable === true ? true : api.body?.bridge?.reachable === false ? false : undefined,
    },
    ui: { up: ui.answered && ui.status >= 200 && ui.status < 400 },
    bridge: { up: bridge.answered },
    tasks: {
      bridge: pickBridgeTask(taskRows, args.bridgeTasks),
      web: taskRows.find((t) => t.name === args.webTask) ?? { name: args.webTask, exists: false },
    },
  };

  const previous = readJson(statePath);
  const { state, alerts } = evaluateWatchdog({ previous, probe, nowMs, config: { alertWhenIdle: args.alertWhenIdle } });

  const sent = [];
  const failed = [];
  const skipped = [];
  for (const alert of alerts) {
    const text = formatTelegramAlert(alert, { nowMs, timeZone: TIME_ZONE });
    if (args.dryRun || !telegram) {
      skipped.push({ type: alert.type, component: alert.component ?? alert.task, reason: args.dryRun ? "DRY_RUN" : "TELEGRAM_NOT_CONFIGURED" });
      continue;
    }
    try {
      await sendTelegram(telegram, text);
      sent.push({ type: alert.type, component: alert.component ?? alert.task });
    } catch (error) {
      failed.push({ type: alert.type, component: alert.component ?? alert.task, reason: String(error?.message ?? error).slice(0, 200) });
    }
  }

  const status = {
    version: 1,
    checkedAt: new Date(nowMs).toISOString(),
    botExpectedRunning,
    web: { status: state.components.web.status, apiAnswered: api.answered, apiStatus: api.status, uiAnswered: ui.answered, uiStatus: ui.status },
    bridge: { status: state.components.bridge.status, portAnswered: bridge.answered, mt5ReachableFromApi: probe.api.bridgeReachable ?? null, endpoint: `${bridgeEndpoint.host}:${bridgeEndpoint.port}` },
    tasks: Object.fromEntries(Object.entries(state.tasks).map(([k, t]) => [k, { name: t.name, classification: t.classification }])),
    alerts: { sent, failed, skipped },
    telegramConfigured: Boolean(telegram),
  };

  if (args.dryRun) {
    console.log(JSON.stringify({ status, alerts }, null, 2));
    console.log("PHASE7C_HEALTH_WATCHDOG=DRY_RUN");
    return;
  }

  // Persist the new state only when every alert went out; otherwise the next run retries them.
  if (failed.length === 0) writeJsonAtomic(statePath, state);
  writeJsonAtomic(statusPath, status);
  if (sent.length || failed.length || skipped.length) {
    fs.appendFileSync(logPath, `${JSON.stringify({ at: status.checkedAt, sent, failed, skipped })}\n`, "utf8");
  }
  console.log(`PHASE7C_HEALTH_WATCHDOG=OK|WEB=${status.web.status}|BRIDGE=${status.bridge.status}|BOT_EXPECTED=${botExpectedRunning}|SENT=${sent.length}|FAILED=${failed.length}`);
}

main().catch((error) => {
  console.error(`PHASE7C_HEALTH_WATCHDOG=ERROR|${String(error?.message ?? error)}`);
  process.exitCode = 1;
});
