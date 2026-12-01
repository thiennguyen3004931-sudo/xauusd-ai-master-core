// Guards the readiness diagnostic in scripts/deploy-phase7c-mt5-dashboard-local.ps1.
// When the dashboard v2 probe times out, the deploy must say which contract line was
// missing instead of only "did not become ready", without loosening any check.
import fs from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

const src = fs.readFileSync("scripts/deploy-phase7c-mt5-dashboard-local.ps1", "utf8");
const waitStart = src.indexOf("function Wait-DashboardV2");
const waitEnd = src.indexOf("\n}\n", waitStart);
const wait = src.slice(waitStart, waitEnd);

test("readiness probe keeps every strict contract line", () => {
  for (const line of [
    "'(?m)^version=2$'",
    '"(?m)^accountMode=$escapedMode$"',
    "'(?m)^mt5Connected=true$'",
    "'(?m)^accountGuardValid=true$'",
    "'(?m)^readOnly=true$'",
    "'(?m)^mt5OrderPermission=NONE$'",
  ]) {
    assert.ok(wait.includes(line), `missing strict check ${line}`);
  }
  assert.ok(wait.includes("$probe.StatusCode -eq 200"));
});

test("timeout prints which readiness lines were missing and the last probe error", () => {
  assert.match(wait, /PHASE7C_DASHBOARD_DEPLOY_READY_LAST_ERROR=/);
  assert.match(wait, /PHASE7C_DASHBOARD_DEPLOY_READY_MISSING=/);
  assert.match(wait, /PHASE7C_DASHBOARD_DEPLOY_READY_OBSERVED=/);
  const diagAt = wait.indexOf("PHASE7C_DASHBOARD_DEPLOY_READY_MISSING=");
  const throwAt = wait.indexOf('throw "Phase7C dashboard v2 did not become ready');
  assert.ok(diagAt > 0 && diagAt < throwAt, "diagnostic must print before the timeout throw");
});

test("diagnostic only echoes non-secret status keys", () => {
  const observed = wait.match(/\$observedKeys\s*=\s*@\(([^)]*)\)/);
  assert.ok(observed, "observed key allow-list missing");
  const keys = observed[1].match(/"([A-Za-z0-9]+)"/g).map((k) => k.replace(/"/g, ""));
  assert.deepEqual(keys.sort(), ["accountGuardValid", "accountMode", "mt5Connected", "mt5OrderPermission", "readOnly", "version"].sort());
  assert.ok(!/Write-Host[^\n]*\$lastContent\b(?!\s*-match)/.test(wait), "must not print the raw dashboard body");
});
