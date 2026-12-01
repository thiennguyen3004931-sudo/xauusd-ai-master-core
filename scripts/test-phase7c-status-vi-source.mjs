// Contract for scripts/show-phase7c-status-vi-local.ps1 (operator status screen).
// Bugs seen 01/12/2026 on the bot machine:
//   1. "Chế độ bot: KHÔNG XÁC ĐỊNH" while the bot was in SEMI (SEMI missing from the map).
//   2. "Tự động giao dịch tài khoản thật: ĐÃ TẮT" printed as a constant while
//      the Bridge reported LIVE ARM = ARMED.
// The screen must stay read-only: GET only, no ARM/DISARM, no mode change.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const source = fs.readFileSync(
  path.join(process.cwd(), "scripts", "show-phase7c-status-vi-local.ps1"),
  "utf8",
);

function functionBody(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} missing`);
  const next = source.indexOf("\nfunction ", start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

test("mode map translates every bot mode including SEMI", () => {
  const body = functionBody("Convert-ModeVi");
  for (const mode of ["AUTO", "PAUSE", "TREND", "SIDEWAY", "SEMI"]) {
    assert.match(body, new RegExp(`"${mode}"\\s*\\{`), `${mode} not mapped`);
  }
  assert.match(body, /"SEMI"\s*\{\s*"BÁN TỰ ĐỘNG"/);
});

test("LIVE auto-trading line is not a hard-coded constant", () => {
  assert.doesNotMatch(source, /Write-Host\s+"Tự động giao dịch tài khoản thật\s*:\s*ĐÃ TẮT"/);
  assert.match(source, /Tự động giao dịch tài khoản thật\s*:\s*\{0\}/);
});

test("LIVE ARM status is read from the selected account Bridge /health (liveArmStatus)", () => {
  const body = functionBody("Get-LiveArmVi");
  assert.match(body, /phase7c-account-mode\.json/);
  assert.match(body, /Assert-Phase7CAccountEnv/);
  assert.match(body, /\/health/);
  assert.match(body, /liveArmStatus/);
  assert.match(body, /"ARMED"\s*\{\s*"ĐANG BẬT/);
  assert.match(body, /"DISARMED"\s*\{\s*"ĐÃ TẮT/);
  assert.match(source, /\.\s+\$AccountLibrary/);
});

test("status screen stays read-only", () => {
  assert.doesNotMatch(source, /-Method\s+(Post|Put|Patch|Delete)/i);
  assert.doesNotMatch(source, /arm-phase7c-live-local|disarm-phase7c-live-local|Write-Phase7CLiveArmState|Clear-Phase7CLiveArmState/);
  assert.doesNotMatch(source, /Start-ScheduledTask|Stop-ScheduledTask/);
});

test("selected-account section is not labelled as demo-only", () => {
  assert.doesNotMatch(source, /--- TÀI KHOẢN THỬ NGHIỆM ---/);
});

test("script is saved as UTF-8 with BOM so Windows PowerShell 5.1 parses Vietnamese text", () => {
  // Without a BOM, PS 5.1 decodes as ANSI: "Ô" (C3 94) becomes a closing smart quote
  // and the parser fails with "Unexpected token 'NG'".
  const bytes = fs.readFileSync(path.join(process.cwd(), "scripts", "show-phase7c-status-vi-local.ps1"));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});
