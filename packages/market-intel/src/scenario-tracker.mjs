// Live scenario tracking and the scenario outcome log (read-only).
//
// Each scenario is followed on its own from its asOf (the M15 close it was built on), so a newer scenario
// never overwrites the outcome of an older one. Rules match the offline self-grading in
// scripts/market-intel/mtf-scenario-eval.mjs (simulateScenario), applied to M1 bars for precision:
//   - filled when a bar touches the entry; the entry is worsened by `cost` (spread + slippage)
//   - before the fill, an M15 close beyond the stop -> INVALIDATED (offline: CANCELLED)
//   - after the fill: SL first -> SL_HIT (LOSS); TP1 first -> TP1_HIT (WIN); SL and TP1 in one bar -> LOSS
//     (STOP_FIRST); SL inside the fill bar -> LOSS; TP1 is never counted on the fill bar
//   - 24 h after asOf: not filled -> EXPIRED_NO_FILL; still open -> EXPIRED_OPEN, marked to the last close
// A fresh live quote (bid, same price series as the bars) is applied after the last closed bar so the page
// reacts before the next bar closes. Only closed bars make an outcome final in the log.
//
// SAFETY: pure functions. Nothing here sends, modifies or closes orders or touches the runtime.
import { isMtfEnabled } from "./scenario.mjs";

export const TRACKER_VERSION = "scenario-tracker-v1";
export const SCENARIO_LOG_FLAG = "ZIQ_MARKET_INTEL_SCENARIO_LOG_ENABLED";
export const SCENARIO_EXPIRY_MS = 24 * 60 * 60_000;
export const SCENARIO_COST = 0.3;
export const QUOTE_MAX_AGE_MS = 2 * 60_000;
export const SCENARIO_MIN_SAMPLE = 30;
/** Offline 3-year self-grading of PRIMARY scenarios (docs/market-intel/mtf-scenarios.md). */
export const SCENARIO_BASELINE = Object.freeze({ tp1BeforeSl: 32.1, pfR: 0.62, pfRUnseen: 0.54, source: "Tự chấm 3 năm dữ liệu M15 (offline)" });

const M15_MS = 15 * 60_000;
const FINAL = new Set(["TP1_HIT", "SL_HIT", "INVALIDATED", "EXPIRED_NO_FILL", "EXPIRED_OPEN"]);
const OUTCOME = { TP1_HIT: "WIN", SL_HIT: "LOSS", INVALIDATED: "CANCELLED", EXPIRED_NO_FILL: "NO_FILL", EXPIRED_OPEN: "OPEN_EXPIRED" };

/** The log is on whenever MTF scenarios are on, unless ZIQ_MARKET_INTEL_SCENARIO_LOG_ENABLED=false. */
export function isScenarioLogEnabled(env = process.env) {
  return isMtfEnabled(env) && String(env?.[SCENARIO_LOG_FLAG] ?? "").trim().toLowerCase() !== "false";
}

export const isFinalStatus = (status) => FINAL.has(status);

const fmt = (x) => (Number.isFinite(x) ? Number(x).toFixed(2) : "?");
const r2 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

/**
 * @param s scenario ({direction, entry, stopLoss, takeProfit1, invalidation?})
 * @param opts.asOf M15 close the scenario was built on
 * @param opts.bars closed bars after asOf (M1 by default), ascending
 * @param opts.quote optional live quote {bid, ask, at}
 * @param opts.barMs bar length (M1 default); M15 closes are detected from closeTime
 */
export function trackScenario(s, { asOf, bars = [], quote = null, now = Date.now(), expiryMs = SCENARIO_EXPIRY_MS, cost = SCENARIO_COST, barMs = 60_000 } = {}) {
  const buy = s.direction === "BUY";
  const risk = Math.abs(s.entry - s.stopLoss);
  const entryEff = buy ? s.entry + cost : s.entry - cost;
  const rOf = (price) => (risk > 0 ? (buy ? price - entryEff : entryEff - price) / risk : 0);
  const cancelLevel = s.stopLoss;
  const expiresAt = asOf + expiryMs;
  const out = {
    version: TRACKER_VERSION, status: "WAITING_ENTRY", outcome: null, final: false, source: "BARS",
    filledAt: null, closedAt: null, r: null, mfeR: null, maeR: null, price: null, lastBarAt: null, expiresAt, reason: "",
  };
  let mfe = -Infinity, mae = Infinity;
  const excursion = (b) => {
    const fav = buy ? b.high : b.low, adv = buy ? b.low : b.high;
    mfe = Math.max(mfe, rOf(fav)); mae = Math.min(mae, rOf(adv));
  };
  const finish = (status, { at, r, reason, source = "BARS" }) => {
    Object.assign(out, { status, outcome: OUTCOME[status], final: true, closedAt: at, r: r2Raw(r), reason, source });
    if (out.filledAt !== null) { out.mfeR = r2(Math.max(mfe, r)); out.maeR = r2(Math.min(mae, r)); }
    return out;
  };

  let filled = false;
  let last = null;
  for (const b of bars) {
    if (b.closeTime <= asOf) continue;
    if (b.closeTime > expiresAt) break;
    last = b;
    out.lastBarAt = b.closeTime;
    out.price = b.close;
    if (!filled) {
      const touched = buy ? b.low <= s.entry : b.high >= s.entry;
      if (!touched) {
        const m15Close = (b.closeTime - asOf) % M15_MS === 0 || barMs >= M15_MS;
        if (m15Close && (buy ? b.close < cancelLevel : b.close > cancelLevel)) {
          return finish("INVALIDATED", { at: b.closeTime, r: 0, reason: `Nến M15 đóng cửa ${fmt(b.close)} ${buy ? "dưới" : "trên"} mức hủy ${fmt(cancelLevel)} trước khi khớp entry ${fmt(s.entry)}: kịch bản hết hiệu lực.` });
        }
        continue;
      }
      filled = true;
      out.filledAt = b.closeTime;
      mfe = rOf(s.entry); mae = mfe;
      if (buy ? b.low <= s.stopLoss : b.high >= s.stopLoss) {
        return finish("SL_HIT", { at: b.closeTime, r: rOf(s.stopLoss), reason: `Khớp entry ${fmt(s.entry)} và chạm SL ${fmt(s.stopLoss)} ngay trong cùng một nến: thua 1R.` });
      }
      mae = Math.min(mae, rOf(buy ? b.low : b.high));
      continue;
    }
    const hitSl = buy ? b.low <= s.stopLoss : b.high >= s.stopLoss;
    const hitTp = buy ? b.high >= s.takeProfit1 : b.low <= s.takeProfit1;
    if (hitSl) return finish("SL_HIT", { at: b.closeTime, r: rOf(s.stopLoss), reason: `Sau khi khớp entry ${fmt(s.entry)}, giá đi ngược và chạm SL ${fmt(s.stopLoss)}${hitTp ? " (cùng nến với TP1, tính SL trước)" : ""}: thua 1R.` });
    if (hitTp) return finish("TP1_HIT", { at: b.closeTime, r: rOf(s.takeProfit1), reason: `Khớp entry ${fmt(s.entry)} rồi chạm TP1 ${fmt(s.takeProfit1)}: kịch bản thành công.` });
    excursion(b);
  }

  // 24 h passed (by bars or by the clock with no newer bars past expiry).
  const expired = (last && last.closeTime >= expiresAt) || now >= expiresAt + 5 * 60_000;
  if (expired) {
    if (!filled) return finish("EXPIRED_NO_FILL", { at: expiresAt, r: 0, reason: `Hết 24 giờ mà giá không chạm entry ${fmt(s.entry)}: kịch bản không khớp.` });
    const mark = last ? last.close : s.entry;
    return finish("EXPIRED_OPEN", { at: expiresAt, r: rOf(mark), reason: `Đã khớp nhưng sau 24 giờ chưa chạm TP1 hay SL; tính theo giá ${fmt(mark)}.` });
  }

  // Live quote, applied after the last closed bar.
  const fresh = quote && Number.isFinite(quote.bid) && Number.isFinite(quote.at) && now - quote.at <= QUOTE_MAX_AGE_MS
    && quote.at > (out.lastBarAt ?? asOf) - 60_000 && quote.at > asOf;
  if (fresh) {
    const p = Number(quote.bid);
    out.price = p;
    out.source = "QUOTE";
    if (!filled && (buy ? p <= s.entry : p >= s.entry)) { filled = true; out.filledAt = quote.at; mfe = mae = rOf(p); }
    if (filled) {
      if (buy ? p <= s.stopLoss : p >= s.stopLoss) return finish("SL_HIT", { at: quote.at, r: rOf(s.stopLoss), source: "QUOTE", reason: `Giá hiện tại ${fmt(p)} đã chạm SL ${fmt(s.stopLoss)}: kịch bản thất bại (chờ nến đóng để ghi nhật ký).` });
      if (buy ? p >= s.takeProfit1 : p <= s.takeProfit1) return finish("TP1_HIT", { at: quote.at, r: rOf(s.takeProfit1), source: "QUOTE", reason: `Giá hiện tại ${fmt(p)} đã chạm TP1 ${fmt(s.takeProfit1)} (chờ nến đóng để ghi nhật ký).` });
      mfe = Math.max(mfe, rOf(p)); mae = Math.min(mae, rOf(p));
    } else if (buy ? p < cancelLevel : p > cancelLevel) {
      out.reason = `Giá ${fmt(p)} đã vượt mức hủy ${fmt(cancelLevel)}; nếu nến M15 đóng cửa như vậy, kịch bản hết hiệu lực.`;
    }
  }

  if (filled) {
    out.status = "ACTIVE";
    const p = out.price ?? s.entry;
    out.r = r2(rOf(p));
    out.mfeR = r2(Math.max(mfe, rOf(p)));
    out.maeR = r2(Math.min(mae, rOf(p)));
    out.reason ||= `Đã khớp entry ${fmt(s.entry)}; đang chờ TP1 ${fmt(s.takeProfit1)} hoặc SL ${fmt(s.stopLoss)}.`;
  } else {
    out.reason ||= `Chờ giá ${buy ? "lùi về" : "hồi lên"} entry ${fmt(s.entry)}; hủy nếu nến M15 đóng ${buy ? "dưới" : "trên"} ${fmt(cancelLevel)}.`;
  }
  return out;
}

// Keep the exact R of a final outcome (the offline grader compares unrounded values).
function r2Raw(x) { return Number.isFinite(x) ? x : null; }

/** Market context stored with each logged scenario, used to group the statistics. */
export function scenarioContext(s, result = {}) {
  return {
    h4: result?.h4?.state ?? null,
    h1: result?.h1?.state ?? null,
    m15Status: s?.m15?.status ?? null,
    stopDistance: s?.botStopRule?.stopDistance ?? null,
    withinBotRule: s?.botStopRule?.withinRule ?? null,
    invalidation: s?.invalidation?.price ?? null,
  };
}

/** A scenario re-issued on the next M15 bar with (almost) the same levels is the same idea: do not log it twice. */
export function sameScenarioLevels(a, b, tolerance = 0.5) {
  return a.role === b.role && a.direction === b.direction
    && Math.abs(a.entry - b.entry) <= tolerance && Math.abs(a.stopLoss - b.stopLoss) <= tolerance
    && Math.abs(a.takeProfit1 - b.takeProfit1) <= tolerance;
}

const BUCKETS = [[5, 39], [40, 54], [55, 69], [70, 90]];
const bucketOf = (c) => {
  const b = BUCKETS.find(([lo, hi]) => c >= lo && c <= hi);
  return b ? `${b[0]}-${b[1]}` : "?";
};

function summarize(rows) {
  const filled = rows.filter((r) => ["WIN", "LOSS", "OPEN_EXPIRED"].includes(r.outcome));
  const resolved = filled.filter((r) => r.outcome === "WIN" || r.outcome === "LOSS");
  const wins = resolved.filter((r) => r.outcome === "WIN");
  const gain = filled.filter((r) => r.r > 0).reduce((a, r) => a + r.r, 0);
  const loss = -filled.filter((r) => r.r < 0).reduce((a, r) => a + r.r, 0);
  return {
    scenarios: rows.length,
    filled: filled.length,
    wins: wins.length,
    losses: resolved.length - wins.length,
    cancelled: rows.filter((r) => r.outcome === "CANCELLED").length,
    noFill: rows.filter((r) => r.outcome === "NO_FILL").length,
    fillRate: rows.length ? r2((100 * filled.length) / rows.length) : null,
    tp1BeforeSl: resolved.length ? r2((100 * wins.length) / resolved.length) : null,
    avgR: filled.length ? r2(filled.reduce((a, r) => a + r.r, 0) / filled.length) : null,
    pfR: loss > 0 ? r2(gain / loss) : null,
    sumR: r2(filled.reduce((a, r) => a + r.r, 0)),
  };
}

function group(rows, keyFn) {
  const g = {};
  for (const r of rows) (g[keyFn(r) ?? "?"] ??= []).push(r);
  return Object.fromEntries(Object.entries(g).sort().map(([k, v]) => [k, summarize(v)]));
}

/** Statistics over final logged scenarios, with the failures (SL hit or invalidated) and their reasons. */
export function scenarioStats(rows, { failureLimit = 50 } = {}) {
  const done = rows.filter((r) => r.outcome);
  const botRule = (r) => {
    const c = r.context ?? {};
    if (c.withinBotRule === true) return "SL_6_10";
    if (c.stopDistance === null || c.stopDistance === undefined) return c.withinBotRule === false ? "NGOAI_6_10" : "?";
    return c.stopDistance > 10 ? "SL_GT_10" : "SL_LT_6";
  };
  return {
    version: TRACKER_VERSION,
    overall: summarize(done),
    byRole: group(done, (r) => r.role),
    byDirection: group(done, (r) => r.direction),
    byConfidence: group(done, (r) => bucketOf(r.confidence)),
    byH4: group(done, (r) => r.context?.h4),
    byM15: group(done, (r) => r.context?.m15Status),
    byBotRule: group(done, botRule),
    failures: done
      .filter((r) => r.outcome === "LOSS" || r.outcome === "CANCELLED")
      .sort((a, b) => (b.closedAt ?? b.asOf) - (a.closedAt ?? a.asOf))
      .slice(0, failureLimit),
    baseline: SCENARIO_BASELINE,
    minSample: SCENARIO_MIN_SAMPLE,
    enoughSample: done.filter((r) => r.outcome === "WIN" || r.outcome === "LOSS").length >= SCENARIO_MIN_SAMPLE,
  };
}
