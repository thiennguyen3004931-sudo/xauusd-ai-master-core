// Brain P6 — the weekly "thinking" note. Deterministic: every sentence is built from numbers already
// computed by the health report (P3) and the hypothesis lab (P4), so nothing can be invented.
// Advisory only: nothing here sends, modifies or closes orders, or changes runtime / BOT_MODE.
export const BRAIN_INSIGHT_VERSION = "brain-insight-v1";

const STATUS_VI = { INSUFFICIENT: "chưa đủ mẫu", HEALTHY: "khoẻ", WATCH: "cần theo dõi", DEGRADED: "suy yếu", BROKEN: "hỏng" };

/**
 * health: strategyHealthReport() output. lab: array of evaluateHypothesis() results (may be empty).
 * Returns { headline, sections: [{ title, lines }], proposals: [{ kind, strategyId?, hypothesisId?, text }], text }.
 */
export function weeklyInsight({ health, lab = [], now = Date.now() } = {}) {
  const runtime = (health?.strategies ?? []).filter((s) => s.runtime);
  const proposals = [];
  const stateLines = runtime.map((s) => {
    const h = s.health;
    const bits = [`${s.strategyId}: ${STATUS_VI[h.status] ?? h.status}, ${h.trades} lệnh`];
    if (h.recentProfitFactor !== undefined && h.recentProfitFactor !== null) bits.push(`PF ${h.recentProfitFactor} gần đây`);
    if (h.recentAvgR !== undefined) bits.push(`R TB ${h.recentAvgR}`);
    if (s.expectation) bits.push(`kỳ vọng backtest ${s.expectation.avgR} R`);
    if (s.noEdge) bits.push("backtest chưa có lợi thế");
    return bits.join(", ") + ".";
  });

  for (const s of runtime) {
    if (s.action.action === "PAUSE_NEW_ENTRIES") {
      proposals.push({ kind: "PAUSE", strategyId: s.strategyId, text: `Tạm dừng lệnh mới của ${s.strategyId} (bộ não được tự làm nếu đã bật khoá rủi ro). Lý do: ${s.health.reasons.join(" ")}` });
    } else if (s.action.action === "REDUCE_RISK") {
      proposals.push({ kind: "REDUCE_LOT", strategyId: s.strategyId, text: `Giảm lot ${s.strategyId} ${s.action.lotBefore} → ${s.action.lotAfter} cho lệnh mới (cần anh đổi trong cài đặt lot). Lý do: ${s.health.reasons.join(" ")}` });
    } else if (s.noEdge) {
      proposals.push({ kind: "KEEP_SMALL", strategyId: s.strategyId, text: `${s.strategyId}: backtest chưa có lợi thế, giữ lot nhỏ nhất, không tăng rủi ro.` });
    }
  }

  const passed = lab.filter((r) => r.verdict === "PASS");
  const labLines = lab.map((r) => {
    const failed = r.checks.filter((c) => !c.passed).map((c) => c.id);
    return `${r.hypothesis.id}: ${r.verdict === "PASS" ? "ĐẠT" : "không đạt"} — PF chưa dùng ${r.outOfSample.before.profitFactor ?? "–"} → ${r.outOfSample.after.profitFactor ?? "–"}, p ${r.nullPValue}${failed.length ? `, trượt ${failed.join(", ")}` : ""}.`;
  });
  for (const r of passed) {
    proposals.push({ kind: "SHADOW", hypothesisId: r.hypothesis.id, text: `Đưa "${r.hypothesis.title}" vào chạy bóng rồi DEMO ≥ 30 lệnh. Cần anh duyệt (đây là thay đổi chiến lược).` });
  }
  if (lab.length && !passed.length) {
    proposals.push({ kind: "NO_STRATEGY_CHANGE", text: `Không đề xuất đổi chiến lược: ${lab.length}/${lab.length} giả thuyết kỳ này không qua kiểm chứng ngoài mẫu.` });
  }

  const worst = runtime.find((s) => s.health.status === "BROKEN") ?? runtime.find((s) => s.health.status === "DEGRADED");
  const headline = worst
    ? `${worst.strategyId} đang ${STATUS_VI[worst.health.status]}; bộ não ưu tiên giảm rủi ro.`
    : passed.length
      ? `Có ${passed.length} giả thuyết qua kiểm chứng, chờ anh duyệt chạy bóng.`
      : "Chưa có lý do đổi chiến lược; giữ nguyên và tiếp tục thu dữ liệu.";

  const sections = [
    { title: "Sức khoẻ chiến lược", lines: stateLines.length ? stateLines : ["Chưa có dữ liệu chiến lược."] },
    { title: "Giả thuyết đã kiểm", lines: labLines.length ? labLines : ["Kỳ này chưa chấm giả thuyết nào."] },
    { title: "Đề xuất", lines: proposals.length ? proposals.map((p) => p.text) : ["Không có đề xuất."] },
  ];
  const text = [`🧠 Nhận định của bộ não (${new Date(now).toISOString().slice(0, 10)})`, headline, ...sections.flatMap((s) => ["", `${s.title}:`, ...s.lines.map((l) => `- ${l}`)]), "", "Chỉ là đề xuất. Bộ não không gửi, sửa hay đóng lệnh và không tăng rủi ro."].join("\n");
  return { version: BRAIN_INSIGHT_VERSION, generatedAt: now, headline, sections, proposals, text };
}
