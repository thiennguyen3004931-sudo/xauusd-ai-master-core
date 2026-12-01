// Phase7C Bridge/Web reliable start + health watchdog — source contract (no Windows, no MT5, no orders).
// Guards: the SYSTEM watchdog is read-only and alert-only, its installer is dry-run by default,
// and the desktop launcher only falls back to a direct launch of an allowlisted task runner when
// Task Scheduler leaves the task Queued / refused (0x800710E0).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const stripPsComments = (src) => src.split(/\r?\n/).filter((l) => !l.trim().startsWith("#")).join("\n");
const stripJsComments = (src) => src.split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");

const REGISTER = "scripts/register-phase7c-health-watchdog-task-local.ps1";
const RUNNER = "scripts/run-phase7c-health-watchdog.mjs";
const LIB = "scripts/lib/phase7c-health-watchdog.mjs";
const LAUNCHER = "scripts/open-phase7c-control-center-local.ps1";
const DOC = "docs/operations/phase7c-health-watchdog.md";
const WORKFLOW = ".github/workflows/phase7c-health-watchdog-ci.yml";

test("files are present", () => {
  for (const rel of [REGISTER, RUNNER, LIB, LAUNCHER, DOC, WORKFLOW]) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} missing`);
  }
});

test("watchdog installer: dry run by default, Administrator, SYSTEM, repeating trigger, single instance", () => {
  const src = read(REGISTER);
  const code = stripPsComments(src);
  assert.match(src, /\[switch\]\$Apply/);
  assert.match(src, /\[switch\]\$Remove/);
  assert.match(code, /PHASE7C_HEALTH_WATCHDOG_TASK_MODE=DRY_RUN/);
  assert.match(code, /if \(-not \$Apply -and -not \$Remove\)/);
  assert.match(code, /WindowsBuiltInRole\]::Administrator/);
  assert.match(code, /-UserId "SYSTEM"/);
  assert.match(code, /-LogonType ServiceAccount/);
  assert.match(code, /-RepetitionInterval/);
  assert.match(code, /-MultipleInstances IgnoreNew/);
  assert.match(code, /XAUUSD-Phase7C-Health-Watchdog/);
  assert.ok(!/-AtLogOn|-AtStartup/.test(code), "watchdog must not add boot/logon triggers (manual-start-only policy)");
});

test("watchdog installer only mutates its own task and refuses a foreign task with the same name", () => {
  const code = stripPsComments(read(REGISTER));
  assert.ok(!/Start-ScheduledTask|Stop-ScheduledTask|Disable-ScheduledTask|Enable-ScheduledTask/.test(code));
  for (const match of code.matchAll(/(Register|Unregister)-ScheduledTask[^\n]*/g)) {
    assert.match(match[0], /-TaskName \$TaskName/, `unexpected task mutation: ${match[0]}`);
  }
  assert.match(code, /PHASE7C_HEALTH_WATCHDOG_TASK=BLOCKED\|FOREIGN_ACTION/);
  assert.ok(!/bot-mode|live-arm|order_send|BOT_MODE/i.test(code));
});

test("watchdog runner + logic are read-only: GET probes, one Telegram POST, no task or bot mutation", () => {
  const runner = stripJsComments(read(RUNNER));
  const lib = stripJsComments(read(LIB));
  const both = runner + "\n" + lib;
  const posts = both.match(/method:\s*"POST"/g) ?? [];
  assert.equal(posts.length, 1, "only the Telegram sendMessage call may POST");
  assert.match(runner, /api\.telegram\.org\/bot\$\{[^}]+\}\/sendMessage/);
  assert.ok(!/Start-ScheduledTask|Stop-ScheduledTask|Register-ScheduledTask|Unregister-ScheduledTask|Enable-ScheduledTask|Disable-ScheduledTask/.test(both));
  assert.ok(!/bot-mode|live-arm|lifecycle\/start|lifecycle\/stop|\/orders?\b|\/positions\b|order_send/i.test(both),
    "runner must not call bot-mode, live-arm, lifecycle mutation or order endpoints");
  assert.ok(!/MT5_API_KEY|x-mt5-api-key/i.test(both), "watchdog must not read the MT5 bridge API key");
});

test("watchdog runner sets IPv4-first DNS before its first fetch and never logs the Telegram token", () => {
  const runner = read(RUNNER);
  const dnsAt = runner.indexOf('dns.setDefaultResultOrder("ipv4first");');
  const fetchAt = runner.indexOf("fetch(");
  assert.ok(dnsAt > 0 && fetchAt > 0 && dnsAt < fetchAt);
  for (const line of runner.split(/\r?\n/)) {
    if (/console\.(log|error|warn)\(/.test(line)) assert.ok(!/token/i.test(line), `token may be logged: ${line.trim()}`);
  }
});

test("launcher detects a task stuck Queued / refused and only then launches the allowlisted runner directly", () => {
  const src = read(LAUNCHER);
  const code = stripPsComments(src);
  assert.match(code, /function Wait-TaskLaunch/);
  assert.match(code, /function Start-TaskActionDirect/);
  assert.match(code, /0x800710E0/);
  assert.match(code, /0x00041325/);
  for (const runner of [
    "run-phase7c-account-bridge-task-runner-local.ps1",
    "run-phase7b-web-autostart.ps1",
    "run-phase7b-bridge-service.ps1",
  ]) assert.ok(code.includes(`"${runner}"`), `${runner} not allowlisted`);
  assert.match(code, /\$DirectRunnerAllowlist -notcontains/);
  // Direct launch keeps the task's elevation: never from a non-elevated launcher.
  const directBody = code.slice(code.indexOf("function Start-TaskActionDirect"));
  assert.match(directBody, /Test-IsAdministrator/);
  // Fallback is reached only on STUCK.
  assert.match(code, /if \(\$outcome -eq "STUCK"\)/);
  // A queued instance may be cleared, a running one never.
  assert.match(code, /\[string\]\$\w+\.State -eq "Queued"\) \{\s*\n\s*Stop-ScheduledTask/);
  assert.match(code, /PHASE7C_DESKTOP_TASK_DIRECT_FALLBACK=/);
  assert.match(code, /phase7c-desktop-direct-launch\.json/);
});

test("launcher still never enables, registers or removes tasks and never touches the bot", () => {
  const code = stripPsComments(read(LAUNCHER));
  assert.ok(!/Enable-ScheduledTask|Register-ScheduledTask|Unregister-ScheduledTask|Disable-ScheduledTask/.test(code));
  assert.ok(!/XAUUSD-Phase7C-Executors/.test(code));
  assert.ok(!/bot-mode|live-arm/i.test(code));
  assert.match(code, /PHASE7C_DESKTOP_BOT_AUTOSTART=FALSE/);
});

test("CI workflow runs the unit tests and this contract on GitHub-hosted runners", () => {
  const wf = read(WORKFLOW);
  assert.match(wf, /runs-on: ubuntu-latest/);
  assert.match(wf, /node --test scripts\/phase7c-health-watchdog\.test\.mjs/);
  assert.match(wf, /node --test scripts\/test-phase7c-health-watchdog-source\.mjs/);
  assert.match(wf, /runs-on: windows-latest/);
  assert.match(wf, /register-phase7c-health-watchdog-task-local\.ps1/);
  assert.match(wf, /open-phase7c-control-center-local\.ps1/);
});
