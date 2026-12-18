// Brain P4 — hypothesis lab. A hypothesis is a declarative trade filter ("only keep trades where…"),
// registered (hashed) before it is evaluated, then judged once on data not used to pick it.
// Advisory only: nothing here sends, modifies or closes orders, or changes runtime / BOT_MODE.
import { createHash } from "node:crypto";
import { performanceStats } from "./journal-stats.mjs";
import { EVIDENCE_RULE } from "./proposals.mjs";

export const HYPOTHESIS_LAB_VERSION = "hypothesis-lab-v1";

/** Fields a filter may read. All are known at entry time (no look-ahead). */
export const FILTER_FIELDS = Object.freeze(["strategy", "side", "productionRegime", "libraryState", "alignment", "session", "entryType"]);
const OPS = Object.freeze(["in", "notIn"]);

/** Lab rule, fixed in code before any evaluation. */
export const LAB_RULE = Object.freeze({
  minOutOfSampleTrades: EVIDENCE_RULE.minOutOfSampleTrades,
  baseProfitFactor: EVIDENCE_RULE.minOutOfSampleProfitFactor,
  /** Each extra hypothesis tested in the same budget window raises the PF bar (multiple comparisons). */
  profitFactorStepPerExtraTest: 0.05,
  walkForwardFolds: EVIDENCE_RULE.walkForwardFolds,
  minPositiveFolds: EVIDENCE_RULE.minPositiveFolds,
  nullRuns: 400,
  maxNullPValue: 0.05,
  dropTopWinners: 5,
  monthlyBudget: 10,
});

/** Validates and freezes a hypothesis; `hash` pins its exact content (pre-registration). */
export function registerHypothesis({ id, title, rationale, source = "HUMAN", rules, registeredAt }) {
  if (!/^[A-Z0-9_]{3,40}$/.test(String(id ?? ""))) throw new Error("Mã giả thuyết phải gồm A-Z, 0-9, _ (3–40 ký tự).");
  if (!title || !rationale) throw new Error("Giả thuyết cần tiêu đề và lý do.");
  if (!["HUMAN", "BRAIN", "LLM"].includes(source)) throw new Error("Nguồn giả thuyết không hợp lệ.");
  if (!Array.isArray(rules) || rules.length === 0 || rules.length > 4) throw new Error("Cần 1–4 điều kiện lọc.");
  const clean = rules.map((r) => {
    if (!FILTER_FIELDS.includes(r.field)) throw new Error(`Trường ${r.field} không được phép.`);
    if (!OPS.includes(r.op)) throw new Error(`Phép ${r.op} không được phép.`);
    if (!Array.isArray(r.values) || r.values.length === 0) throw new Error("Điều kiện cần danh sách giá trị.");
    return Object.freeze({ field: r.field, op: r.op, values: Object.freeze(r.values.map(String)) });
  });
  if (!Number.isFinite(registeredAt)) throw new Error("Cần thời điểm đăng ký.");
  const body = { id, title, rationale, source, rules: clean, registeredAt, version: HYPOTHESIS_LAB_VERSION };
  const hash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  return Object.freeze({ ...body, rules: Object.freeze(clean), hash });
}

export function verifyRegistration(h) {
  const { hash, ...body } = h;
  const again = createHash("sha256").update(JSON.stringify({ id: body.id, title: body.title, rationale: body.rationale, source: body.source, rules: body.rules, registeredAt: body.registeredAt, version: body.version })).digest("hex");
  return again === hash;
}

export function keepsTrade(h, trade) {
  return h.rules.every((r) => {
    const v = String(trade?.[r.field] ?? "UNKNOWN");
    return r.op === "in" ? r.values.includes(v) : !r.values.includes(v);
  });
}

/** PF bar after `testedInWindow` hypotheses evaluated in the same budget window (this one included). */
export function requiredProfitFactor(testedInWindow, rule = LAB_RULE) {
  const n = Math.max(1, Math.floor(testedInWindow));
  return Math.round((rule.baseProfitFactor + rule.profitFactorStepPerExtraTest * (n - 1)) * 100) / 100;
}

/** Deterministic PRNG so a run can be reproduced. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pf = (s) => (s.profitFactorInfinite ? Infinity : s.profitFactor ?? 0);

/**
 * Evaluates a registered hypothesis once. Trades before `splitAt` are the selection period; on and after
 * it is the unseen period. Verdict PASS only when every check passes.
 */
export function evaluateHypothesis(h, trades, { splitAt, testedInWindow = 1, seed = 1, rule = LAB_RULE, evaluatedAt = Date.now() } = {}) {
  if (!verifyRegistration(h)) throw new Error("Giả thuyết đã bị sửa sau khi đăng ký (hash không khớp).");
  if (!Number.isFinite(splitAt)) throw new Error("Cần mốc tách splitAt.");
  if (h.registeredAt > evaluatedAt) throw new Error("Thời điểm đăng ký sau thời điểm chấm.");
  const sorted = [...trades].sort((a, b) => a.openedAt - b.openedAt);
  const ins = sorted.filter((t) => t.openedAt < splitAt);
  const oos = sorted.filter((t) => t.openedAt >= splitAt);
  const side = (list) => {
    const kept = list.filter((t) => keepsTrade(h, t));
    return { before: performanceStats(list), after: performanceStats(kept), kept };
  };
  const inSample = side(ins);
  const outOfSample = side(oos);

  const size = Math.ceil(sorted.length / rule.walkForwardFolds);
  const walkForward = Array.from({ length: rule.walkForwardFolds }, (_, i) => {
    const fold = sorted.slice(i * size, (i + 1) * size);
    const s = side(fold);
    return { fold: i + 1, from: fold[0]?.openedAt ?? null, to: fold.at(-1)?.openedAt ?? null, before: s.before, after: s.after, positive: s.after.netPnl > 0 };
  });
  const positiveFolds = walkForward.filter((f) => f.positive).length;

  // Selection null: random subsets of the unseen trades with the same size as the kept set.
  const k = outOfSample.kept.length;
  const actualPf = pf(outOfSample.after);
  const rand = mulberry32(seed);
  let atLeast = 0;
  for (let run = 0; run < rule.nullRuns; run += 1) {
    const idx = oos.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    const sample = idx.slice(0, k).map((i) => oos[i]);
    if (pf(performanceStats(sample)) >= actualPf) atLeast += 1;
  }
  const nullPValue = k > 0 ? Math.round(((atLeast + 1) / (rule.nullRuns + 1)) * 1e4) / 1e4 : 1;

  const winnersDropped = [...outOfSample.kept].sort((a, b) => b.netPnl - a.netPnl).slice(rule.dropTopWinners);
  const robust = performanceStats(winnersDropped);
  const bar = requiredProfitFactor(testedInWindow, rule);

  const checks = [
    { id: "OOS_TRADES", passed: k >= rule.minOutOfSampleTrades, text: `Giai đoạn chưa dùng giữ ${k} lệnh (cần ≥ ${rule.minOutOfSampleTrades}).` },
    { id: "OOS_PF", passed: actualPf > bar, text: `PF giai đoạn chưa dùng ${outOfSample.after.profitFactor ?? "–"} (cần > ${bar} sau ${testedInWindow} giả thuyết trong kỳ).` },
    { id: "OOS_EXPECTANCY", passed: (outOfSample.after.expectancy ?? 0) > 0, text: `Kỳ vọng/lệnh giai đoạn chưa dùng ${outOfSample.after.expectancy ?? "–"} USD (cần > 0).` },
    { id: "WALK_FORWARD", passed: positiveFolds >= rule.minPositiveFolds, text: `Walk-forward: ${positiveFolds}/${rule.walkForwardFolds} đoạn có lãi ròng (cần ≥ ${rule.minPositiveFolds}).` },
    { id: "RANDOM_NULL", passed: nullPValue <= rule.maxNullPValue, text: `Đối chứng ngẫu nhiên ${rule.nullRuns} lần: p = ${nullPValue} (cần ≤ ${rule.maxNullPValue}).` },
    { id: "NOT_CONCENTRATED", passed: pf(robust) > 1, text: `Bỏ ${rule.dropTopWinners} lệnh lời nhất: PF ${robust.profitFactor ?? "–"} (cần > 1).` },
  ];
  return {
    version: HYPOTHESIS_LAB_VERSION, hypothesis: { id: h.id, title: h.title, hash: h.hash, source: h.source },
    splitAt, evaluatedAt, testedInWindow, requiredProfitFactor: bar,
    inSample: { before: inSample.before, after: inSample.after },
    outOfSample: { before: outOfSample.before, after: outOfSample.after },
    walkForward, positiveFolds, nullPValue, withoutTopWinners: robust,
    verdict: checks.every((c) => c.passed) ? "PASS" : "FAIL", checks,
  };
}
