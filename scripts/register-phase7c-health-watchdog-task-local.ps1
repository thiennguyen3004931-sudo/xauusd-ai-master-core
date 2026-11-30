param(
  [switch]$Apply,
  [switch]$Remove,
  [string]$TaskName = "XAUUSD-Phase7C-Health-Watchdog",
  [ValidateRange(1, 30)] [int]$IntervalMinutes = 2,
  [ValidateRange(1024, 65535)] [int]$WebPort = 5717,
  [switch]$AlertWhenIdle
)

# Registers the Phase7C Bridge/Web health watchdog as a SYSTEM scheduled task that runs one
# read-only probe every few minutes and sends a Telegram alert when Bridge or Web/API is down
# while the bot is meant to run, or when Windows keeps their task stuck in the queue (0x800710E0).
#
#   Dry run (default, changes nothing):  .\scripts\register-phase7c-health-watchdog-task-local.ps1
#   Apply:                               .\scripts\register-phase7c-health-watchdog-task-local.ps1 -Apply
#   Remove the watchdog task only:       .\scripts\register-phase7c-health-watchdog-task-local.ps1 -Remove
#
# Safety: SYSTEM runs it because the Executors task (SYSTEM) kept working when the user session
# broke. The watchdog never starts, stops or repairs any task, never changes BOT_MODE, LIVE ARM,
# accounts, orders or positions, and only mutates the task named $TaskName. It adds a repeating
# time trigger, not an AtStartup/AtLogOn trigger, and never starts the bot.

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Runner = Join-Path $PSScriptRoot "run-phase7c-health-watchdog.mjs"
$ConfigPath = Join-Path $ProjectRoot ".runtime\phase7c-executor-task-config.json"

if ($Apply -and $Remove) { throw "Use either -Apply or -Remove, not both." }
if ($TaskName -notmatch '^[A-Za-z0-9._-]{1,128}$') { throw "Invalid TaskName." }

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principalCheck = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principalCheck.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Run PowerShell as Administrator to register the Phase7C health watchdog task."
}
if (-not (Test-Path -LiteralPath $Runner -PathType Leaf)) { throw "Watchdog runner not found: $Runner" }
if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) { throw "Executor task config not found: $ConfigPath" }

$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$NodeExe = [string]$config.nodePath
if ([string]::IsNullOrWhiteSpace($NodeExe) -or -not (Test-Path -LiteralPath $NodeExe -PathType Leaf)) {
  throw "Node executable from executor task config not found: $NodeExe"
}
$NodeExe = (Resolve-Path -LiteralPath $NodeExe).Path

$arguments = "`"$Runner`" --project-root `"$ProjectRoot`" --web-port $WebPort"
if ($AlertWhenIdle) { $arguments += " --alert-when-idle" }

function Test-OwnedWatchdogTask($Task) {
  $actions = @($Task.Actions)
  if ($actions.Count -ne 1) { return $false }
  $taskArgs = [string]$actions[0].Arguments
  return $taskArgs.StartsWith("`"$Runner`"", [System.StringComparison]::OrdinalIgnoreCase)
}

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($null -ne $existing -and -not (Test-OwnedWatchdogTask $existing)) {
  Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK=BLOCKED|FOREIGN_ACTION|NAME=$TaskName"
  throw "A task named $TaskName exists but its action is not this repository's watchdog runner. Refusing to change it."
}

Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_NAME=$TaskName"
Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_EXISTS=$($null -ne $existing)"
Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_PRINCIPAL=SYSTEM"
Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_EXECUTE=$NodeExe"
Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_ARGUMENTS=$arguments"
Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_INTERVAL_MINUTES=$IntervalMinutes"

if (-not $Apply -and -not $Remove) {
  Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_MODE=DRY_RUN"
  Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_NEXT=RERUN_WITH_-Apply"
  exit 0
}

if ($Remove) {
  if ($null -eq $existing) {
    Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_MODE=REMOVE|NOT_INSTALLED"
    exit 0
  }
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop
  Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_MODE=REMOVED"
  exit 0
}

$action = New-ScheduledTaskAction -Execute $NodeExe -Argument $arguments -WorkingDirectory $ProjectRoot
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$trigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 2)

Register-ScheduledTask -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Description "XAUUSD Phase7C read-only Bridge/Web health watchdog. Telegram alerts only; never starts, stops or trades." `
  -Force -ErrorAction Stop | Out-Null

$registered = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
if (-not (Test-OwnedWatchdogTask $registered)) { throw "Registered watchdog task action verification failed." }
$interval = [string]@($registered.Triggers)[0].Repetition.Interval
if ($interval -ne ("PT{0}M" -f $IntervalMinutes)) { throw "Registered watchdog repetition interval is '$interval'." }
if ([string]$registered.Principal.UserId -notmatch 'SYSTEM$') { throw "Registered watchdog principal is not SYSTEM." }

Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_MODE=APPLIED"
Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_REPETITION=$interval"
Write-Host "PHASE7C_HEALTH_WATCHDOG_TASK_NEXT=RUN_TEST_ALERT"
