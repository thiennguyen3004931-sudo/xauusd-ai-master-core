// Phase7C Bridge/Web health watchdog — pure decision logic.
//
// Read-only and alert-only: this module decides WHEN to send a Telegram alert from probe results.
// It never starts, stops or repairs a task, never changes BOT_MODE / LIVE ARM, and never touches
// orders. The runner (scripts/run-phase7c-health-watchdog.mjs) collects the probes and sends.

// Task Scheduler results seen on the bot machine on 2026-11-30: the Bridge/Web tasks were queued
// (event 325) and "launched" (110) but never started, LastTaskResult 0x800710E0
// ("The operator or administrator has refused the request"). 0x00041325 is SCHED_S_TASK_QUEUED.
export const TASK_RESULT_OPERATOR_REFUSED = 0x800710e0;
export const TASK_RESULT_QUEUED = 0x41325;

export const DEFAULT_CONFIG = Object.freeze({
  failuresToConfirm: 2,
  reminderMinutes: 15,
  stuckProbesToConfirm: 2,
  stuckReminderMinutes: 60,
  alertWhenIdle: false,
});

const COMPONENTS = ["bridge", "web"];
const COMPONENT_LABEL = { bridge: "MT5 Bridge", web: "Web/API (Control Center)" };

const toUint32 = (value) => (Number.isFinite(Number(value)) ? Number(value) >>> 0 : null);

export function classifyTask(task) {
  if (!task || !task.exists) return "MISSING";
  const state = String(task.state ?? "").trim();
  const result = toUint32(task.lastTaskResult);
  if (state === "Disabled") return "DISABLED";
  if (state === "Running") return "RUNNING";
  if (state === "Queued" || result === TASK_RESULT_QUEUED) return "QUEUED";
  if (result === TASK_RESULT_OPERATOR_REFUSED) return "REFUSED";
  return "IDLE";
}

function componentUp(name, probe) {
  if (name === "web") return Boolean(probe?.api?.up) && Boolean(probe?.ui?.up);
  // Bridge: its port must answer. When the Control API answers too, it must also see the bridge
  // as reachable (MT5 connected); when the API is down the port is the only evidence.
  const portUp = Boolean(probe?.bridge?.up);
  if (!portUp) return false;
  if (probe?.api?.up && probe.api.bridgeReachable === false) return false;
  return true;
}

function emptyComponent() {
  return { status: "UNKNOWN", failures: 0, downSinceMs: null, alertedSeverity: null, lastAlertMs: null };
}

function emptyTask() {
  return { classification: "UNKNOWN", stuckProbes: 0, alerted: false, lastAlertMs: null };
}

export function evaluateWatchdog({ previous, probe, nowMs, config } = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...(config ?? {}) };
  const prev = previous && previous.version === 1 ? previous : null;
  const state = {
    version: 1,
    updatedAtMs: nowMs,
    botExpectedRunning: Boolean(probe?.botExpectedRunning),
    components: {},
    tasks: {},
  };
  const alerts = [];
  const expected = Boolean(probe?.botExpectedRunning);
  const wantSeverity = expected ? "CRITICAL" : cfg.alertWhenIdle ? "WARNING" : null;

  for (const name of COMPONENTS) {
    const before = { ...emptyComponent(), ...(prev?.components?.[name] ?? {}) };
    const next = { ...before };
    if (componentUp(name, probe)) {
      if (before.alertedSeverity) {
        alerts.push({
          type: "COMPONENT_RECOVERED",
          component: name,
          severity: "INFO",
          downSinceMs: before.downSinceMs,
        });
      }
      Object.assign(next, { status: "UP", failures: 0, downSinceMs: null, alertedSeverity: null, lastAlertMs: null });
    } else {
      next.failures = before.failures + 1;
      if (next.downSinceMs == null) next.downSinceMs = nowMs;
      if (next.failures >= cfg.failuresToConfirm) {
        next.status = "DOWN";
        const escalate = wantSeverity === "CRITICAL" && before.alertedSeverity !== "CRITICAL";
        if (wantSeverity && (!before.alertedSeverity || escalate)) {
          alerts.push({ type: "COMPONENT_DOWN", component: name, severity: wantSeverity, downSinceMs: next.downSinceMs });
          next.alertedSeverity = wantSeverity;
          next.lastAlertMs = nowMs;
        } else if (
          wantSeverity &&
          before.alertedSeverity &&
          before.lastAlertMs != null &&
          nowMs - before.lastAlertMs >= cfg.reminderMinutes * 60_000
        ) {
          alerts.push({ type: "COMPONENT_STILL_DOWN", component: name, severity: before.alertedSeverity, downSinceMs: next.downSinceMs });
          next.lastAlertMs = nowMs;
        }
      }
    }
    state.components[name] = next;
  }

  for (const key of Object.keys(probe?.tasks ?? {})) {
    const task = probe.tasks[key];
    const classification = classifyTask(task);
    const before = { ...emptyTask(), ...(prev?.tasks?.[key] ?? {}) };
    const next = { ...before, classification, name: task?.name ?? key };
    if (classification === "QUEUED" || classification === "REFUSED") {
      next.stuckProbes = before.stuckProbes + 1;
      if (next.stuckProbes >= cfg.stuckProbesToConfirm) {
        const due =
          !before.alerted ||
          (before.lastAlertMs != null && nowMs - before.lastAlertMs >= cfg.stuckReminderMinutes * 60_000);
        if (due) {
          alerts.push({ type: "TASK_STUCK", task: next.name, classification, severity: expected ? "CRITICAL" : "WARNING" });
          next.alerted = true;
          next.lastAlertMs = nowMs;
        }
      }
    } else {
      Object.assign(next, { stuckProbes: 0, alerted: false, lastAlertMs: null });
    }
    state.tasks[key] = next;
  }

  return { state, alerts };
}

const escapeHtml = (value) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function minutesText(fromMs, nowMs) {
  if (fromMs == null || nowMs == null) return "";
  const minutes = Math.max(0, Math.round((nowMs - fromMs) / 60_000));
  return `${minutes} phút`;
}

function clockText(nowMs, timeZone) {
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: timeZone || "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
    }).format(new Date(nowMs));
  } catch {
    return new Date(nowMs).toISOString();
  }
}

export function formatTelegramAlert(alert, { nowMs = Date.now(), timeZone } = {}) {
  const head = "<b>XAUUSD AI MASTER · HEALTH WATCHDOG</b>";
  const when = `🕒 ${escapeHtml(clockText(nowMs, timeZone))}`;
  const label = escapeHtml(COMPONENT_LABEL[alert.component] ?? alert.component ?? "");
  const tag = alert.severity === "CRITICAL" ? "🚨 <b>KHẨN</b>" : alert.severity === "INFO" ? "✅" : "⚠️";
  const lines = [];
  switch (alert.type) {
    case "COMPONENT_DOWN":
    case "COMPONENT_STILL_DOWN":
      lines.push(`${tag} ${head}`, "");
      lines.push(`🔴 <b>${label}</b> không phản hồi (${escapeHtml(minutesText(alert.downSinceMs, nowMs))}).`);
      if (alert.severity === "CRITICAL") {
        lines.push("Bot đang ở trạng thái được BẬT, lệnh đang mở có thể không được quản lý.");
      }
      lines.push("", "Việc cần làm: mở biểu tượng XAUUSD AI MASTER trên máy bot. Nếu vẫn không lên, đăng xuất Windows rồi đăng nhập lại khi không có lệnh mở, hoặc kiểm tra MT5.");
      if (alert.type === "COMPONENT_STILL_DOWN") lines.push("(Nhắc lại)");
      break;
    case "COMPONENT_RECOVERED":
      lines.push(`${tag} ${head}`, "");
      lines.push(`🟢 <b>${label}</b> đã hoạt động lại sau ${escapeHtml(minutesText(alert.downSinceMs, nowMs))}.`);
      break;
    case "TASK_STUCK":
      lines.push(`${tag} ${head}`, "");
      lines.push(`🟠 Task <code>${escapeHtml(alert.task)}</code> bị Windows giữ ở hàng chờ, không khởi động (${alert.classification === "REFUSED" ? "0x800710E0" : "Queued"}).`);
      lines.push("Đây là lỗi phiên đăng nhập Windows, không phải lỗi bot.");
      lines.push("", "Việc cần làm: mở biểu tượng XAUUSD AI MASTER (bản mới tự chạy trực tiếp khi task bị kẹt). Nếu vẫn lỗi, đăng xuất Windows rồi đăng nhập lại khi không có lệnh mở.");
      break;
    case "TEST":
      lines.push(`🧪 ${head}`, "", "Tin nhắn thử: watchdog gửi được Telegram. Không có thay đổi nào với bot.");
      break;
    default:
      lines.push(`${tag} ${head}`, "", escapeHtml(alert.type));
  }
  lines.push("", when);
  return lines.join("\n");
}

export function parseEnvText(text) {
  const values = {};
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.replace(/^﻿/, "").trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    const name = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[name] = value;
  }
  return values;
}

// Only host/port are taken from the bridge env file; the API key is deliberately not read.
export function readBridgeEndpoint(env) {
  const host = String(env?.MT5_BRIDGE_HOST ?? "").trim() || "127.0.0.1";
  const port = Number.parseInt(String(env?.MT5_BRIDGE_PORT ?? ""), 10);
  return { host, port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 8765 };
}
