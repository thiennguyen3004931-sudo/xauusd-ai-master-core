param(
  [string]$BridgeTask = "XAUUSD-Phase7B-Bridge",
  [string]$WebTask = "XAUUSD-Phase7B-Web",
  [string]$FallbackBridgeTask = "XAUUSD-Phase7C-Bridge",
  [int]$WebPort = 5717,
  [int]$ApiPort = 3711,
  [switch]$Elevated
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Runtime = Join-Path $ProjectRoot ".runtime"
$LogPath = Join-Path $Runtime "phase7c-desktop-open.log"
$ControlCenterUrl = "http://127.0.0.1:$WebPort/phase7c-control-center"
$LifecycleUrl = "http://127.0.0.1:$ApiPort/api/v1/phase7c/lifecycle"
New-Item -ItemType Directory -Force -Path $Runtime | Out-Null

function Write-DesktopLog([string]$Message) {
  Add-Content -LiteralPath $LogPath -Value "[$([DateTimeOffset]::Now.ToString('o'))] $Message" -Encoding utf8
}

function Test-Url([string]$Url) {
  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
    return $response.StatusCode -ge 200 -and $response.StatusCode -lt 400
  } catch {
    return $false
  }
}

function Read-Lifecycle {
  try {
    return Invoke-RestMethod -Uri $LifecycleUrl -Method Get -TimeoutSec 5
  } catch {
    return $null
  }
}

function Restart-Elevated {
  $arguments = @(
    "-NoProfile",
    "-WindowStyle", "Hidden",
    "-ExecutionPolicy", "Bypass",
    "-File", ('"{0}"' -f $PSCommandPath),
    "-BridgeTask", ('"{0}"' -f $BridgeTask),
    "-WebTask", ('"{0}"' -f $WebTask),
    "-FallbackBridgeTask", ('"{0}"' -f $FallbackBridgeTask),
    "-WebPort", [string]$WebPort,
    "-ApiPort", [string]$ApiPort,
    "-Elevated"
  )
  Write-DesktopLog "Scheduled Task access requires elevation; requesting UAC once."
  Start-Process -FilePath "powershell.exe" -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden | Out-Null
  exit 0
}

# switch-phase7c-account-mode-local.ps1 leaves the legacy XAUUSD-Phase7B-Bridge registered but
# Disabled and runs XAUUSD-Phase7C-Bridge instead. Start-ScheduledTask on a Disabled task throws,
# so pick the enabled account Bridge. Never re-enables a task; only chooses which one to start.
function Resolve-BridgeTaskName([string]$Requested) {
  $requestedTask = Get-ScheduledTask -TaskName $Requested -ErrorAction SilentlyContinue
  if ($null -ne $requestedTask -and [string]$requestedTask.State -ne "Disabled") { return $Requested }
  if ($FallbackBridgeTask -and $FallbackBridgeTask -ne $Requested) {
    $fallbackTask = Get-ScheduledTask -TaskName $FallbackBridgeTask -ErrorAction SilentlyContinue
    if ($null -ne $fallbackTask -and -not ([string]$fallbackTask.State -eq "Disabled")) {
      $reason = if ($null -eq $requestedTask) { "missing" } else { "Disabled" }
      Write-DesktopLog "$Requested is $reason; using $FallbackBridgeTask."
      return $FallbackBridgeTask
    }
  }
  return $Requested
}

# Task Scheduler results seen on the bot machine on 2026-11-30: Bridge/Web were queued (event 325)
# and "launched" (110) but never ran, LastTaskResult 0x800710E0 ("operator or administrator has
# refused the request") until the user signed out and back in. 0x00041325 is SCHED_S_TASK_QUEUED.
$StuckTaskResults = @([uint32]2147946720, [uint32]267045) # 0x800710E0, 0x00041325 (decimal: PS 5.1 parses 0x8... literals as negative Int32)
# Only these canonical task runners may be launched directly. Each has its own singleton guard
# (Bridge: exclusive startup-runner.lock; Web: exits ALREADY_RUNNING when its ports listen), so a
# late start of the queued task instance cannot create a second runtime.
$DirectRunnerAllowlist = @(
  "run-phase7c-account-bridge-task-runner-local.ps1",
  "run-phase7b-web-autostart.ps1",
  "run-phase7b-bridge-service.ps1"
)
$DirectLaunchMarker = Join-Path $Runtime "phase7c-desktop-direct-launch.json"

function Test-IsAdministrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  return ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-TaskLastResult([string]$TaskName) {
  try {
    $raw = [int64](Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction Stop).LastTaskResult
    if ($raw -lt 0) { $raw += 4294967296 }
    return [uint32]$raw
  } catch {
    return $null
  }
}

# Returns RUNNING, COMPLETED (ran and exited, e.g. Web ALREADY_RUNNING) or STUCK.
function Wait-TaskLaunch([string]$TaskName, [datetime]$RequestedAt, [int]$TimeoutSeconds = 20) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    if ([string]$task.State -eq "Running") { return "RUNNING" }
    $info = Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction SilentlyContinue
    $result = Get-TaskLastResult $TaskName
    if (
      [string]$task.State -ne "Queued" -and
      $null -ne $info -and $info.LastRunTime -ge $RequestedAt.AddSeconds(-2) -and
      $null -ne $result -and $StuckTaskResults -notcontains $result
    ) { return "COMPLETED" }
    Start-Sleep -Seconds 2
  }
  return "STUCK"
}

function Start-TaskActionDirect([string]$TaskName) {
  if (-not (Test-IsAdministrator)) {
    # The tasks run with RunLevel Highest; a direct launch must keep the same elevation.
    if (-not $Elevated) { Restart-Elevated }
    throw "$TaskName is stuck in the Task Scheduler queue and the direct fallback needs Administrator."
  }
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
  $actions = @($task.Actions)
  if ($actions.Count -ne 1) { throw "$TaskName must have exactly one action for the direct fallback." }
  $action = $actions[0]
  $expectedExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $execute = [Environment]::ExpandEnvironmentVariables([string]$action.Execute)
  if (-not ($execute -ieq $expectedExe -or $execute -ieq "powershell.exe")) {
    throw "$TaskName action is not Windows PowerShell; direct fallback refused."
  }
  $arguments = [string]$action.Arguments
  $match = [regex]::Match($arguments, '-File\s+(?:"([^"]+)"|(\S+))')
  if (-not $match.Success) { throw "$TaskName action has no -File runner; direct fallback refused." }
  $runnerPath = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
  $runnerFull = [System.IO.Path]::GetFullPath($runnerPath)
  $scriptsDir = [System.IO.Path]::GetFullPath((Join-Path $ProjectRoot "scripts")) + [System.IO.Path]::DirectorySeparatorChar
  $runnerLeaf = Split-Path -Leaf $runnerFull
  if (
    -not $runnerFull.StartsWith($scriptsDir, [System.StringComparison]::OrdinalIgnoreCase) -or
    $DirectRunnerAllowlist -notcontains $runnerLeaf -or
    -not (Test-Path -LiteralPath $runnerFull -PathType Leaf)
  ) {
    throw "$TaskName runner '$runnerFull' is not an allowlisted runner of this repository; direct fallback refused."
  }
  $workingDirectory = if ([string]::IsNullOrWhiteSpace([string]$action.WorkingDirectory)) { $ProjectRoot } else { [string]$action.WorkingDirectory }

  # Clear only a queued instance so Windows does not fire it later; a running one is never stopped.
  if ([string]$task.State -eq "Queued") {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  }
  $process = Start-Process -FilePath $expectedExe -ArgumentList $arguments -WorkingDirectory $workingDirectory -WindowStyle Hidden -PassThru
  $marker = [ordered]@{}
  if (Test-Path -LiteralPath $DirectLaunchMarker) {
    try {
      $previous = Get-Content -LiteralPath $DirectLaunchMarker -Raw | ConvertFrom-Json
      foreach ($p in $previous.PSObject.Properties) { $marker[$p.Name] = $p.Value }
    } catch {}
  }
  $marker[$TaskName] = [ordered]@{
    pid = $process.Id
    runner = $runnerLeaf
    startedAt = [DateTimeOffset]::Now.ToString("o")
    reason = "TASK_STUCK_QUEUED_OR_REFUSED"
  }
  ($marker | ConvertTo-Json -Depth 4) | Set-Content -LiteralPath $DirectLaunchMarker -Encoding utf8
  Write-DesktopLog "$TaskName stuck in Task Scheduler; launched $runnerLeaf directly in this session (PID $($process.Id))."
  Write-Host "PHASE7C_DESKTOP_TASK_DIRECT_FALLBACK=$TaskName|PID=$($process.Id)"
}

function Start-TaskIfNeeded([string]$TaskName) {
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
  if ([string]$task.State -eq "Running") {
    Write-DesktopLog "$TaskName already running."
    return
  }
  $requestedAt = Get-Date
  try {
    Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    Write-DesktopLog "$TaskName start requested."
  } catch {
    if (-not $Elevated) { Restart-Elevated }
    throw
  }
  $outcome = Wait-TaskLaunch -TaskName $TaskName -RequestedAt $requestedAt
  Write-DesktopLog "$TaskName launch outcome: $outcome."
  if ($outcome -eq "STUCK") {
    Start-TaskActionDirect $TaskName
  }
}

try {
  Write-DesktopLog "Desktop Control Center open requested."
  # Always inspect both tasks. The API may still answer while the Bridge task
  # is stopped, which previously opened a blank/offline Control Center.
  $BridgeTask = Resolve-BridgeTaskName $BridgeTask
  Start-TaskIfNeeded $BridgeTask
  Start-Sleep -Seconds 2
  Start-TaskIfNeeded $WebTask

  $webReady = $false
  $bridgeReady = $false
  $webDeadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $webDeadline) {
    $lifecycle = Read-Lifecycle
    if ($null -ne $lifecycle -and (Test-Url $ControlCenterUrl)) {
      $webReady = $true
      $bridgeReady = $lifecycle.bridge.reachable -eq $true
      break
    }
    Start-Sleep -Seconds 2
  }
  if (-not $webReady) {
    throw "Web Control Center did not become ready within 120 seconds. Check Scheduled Tasks and $LogPath"
  }
  # Give an open/restarting MT5 a short recovery window, but never hide the
  # Control Center for minutes merely because the operator intentionally kept
  # MT5 closed. The page remains useful and displays reconnecting state.
  $bridgeDeadline = (Get-Date).AddSeconds(20)
  while (-not $bridgeReady -and (Get-Date) -lt $bridgeDeadline) {
    Start-Sleep -Seconds 2
    $lifecycle = Read-Lifecycle
    $bridgeReady = $null -ne $lifecycle -and $lifecycle.bridge.reachable -eq $true
  }
  if ($bridgeReady) {
    Write-DesktopLog "MT5 Bridge is connected and Control Center is synchronized."
  } else {
    # Keep the UI usable while MT5 is closed. The Bridge health endpoint now
    # retries MetaTrader5.initialize automatically and the page keeps polling.
    Write-DesktopLog "MT5 Bridge is offline/reconnecting; Control Center will remain available."
  }

  Start-Process $ControlCenterUrl
  Write-DesktopLog "Control Center opened: $ControlCenterUrl"
  Write-Host "PHASE7C_DESKTOP_OPEN=PASS"
  Write-Host "PHASE7C_DESKTOP_CONTROL_CENTER=$ControlCenterUrl"
  Write-Host "PHASE7C_DESKTOP_BRIDGE_READY=$bridgeReady"
  Write-Host "PHASE7C_DESKTOP_BOT_AUTOSTART=FALSE"
  Write-Host "PHASE7C_DESKTOP_NEXT=CLICK_BAT_BOT"
} catch {
  $failureMessage = $_.Exception.Message
  Write-DesktopLog "ERROR: $failureMessage"
  try {
    Add-Type -AssemblyName PresentationFramework -ErrorAction Stop
    [System.Windows.MessageBox]::Show(
      "Không mở được XAUUSD AI MASTER.`n`n$failureMessage`n`nLog: $LogPath",
      "XAUUSD AI MASTER",
      "OK",
      "Error"
    ) | Out-Null
  } catch {}
  throw $failureMessage
}
