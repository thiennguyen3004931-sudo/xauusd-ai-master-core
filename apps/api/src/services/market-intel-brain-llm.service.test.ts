import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BRAIN_LLM_DEFAULT_MODEL, isBrainLlmEnabled, numbersIn, validateRewrite, rewriteInsightWithLlm, weeklyInsightText, LLM_FOOTER,
} from "./market-intel-brain-llm.service";

const SOURCE = [
  "🧠 Nhận định của bộ não (2026-12-20)",
  "Chưa có lý do đổi chiến lược; giữ nguyên và tiếp tục thu dữ liệu.",
  "- TREND: chưa đủ mẫu, 0 lệnh, kỳ vọng backtest -0.049 R, backtest chưa có lợi thế.",
  "- TREND trong TRANSITION: PF 0.81 → 0.69 (427 / 240 lệnh), đề xuất tạm dừng.",
  "Chỉ là đề xuất. Bộ não không gửi, sửa hay đóng lệnh và không tăng rủi ro.",
].join("\n");
const ON = { ZIQ_BRAIN_LLM_INSIGHT_ENABLED: "true", ANTHROPIC_API_KEY: "test-key" };

function fakeFetch(reply: { status?: number; body?: unknown; throws?: Error }) {
  const calls: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> = [];
  const impl = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    calls.push({ url, init });
    if (reply.throws) throw reply.throws;
    return { ok: (reply.status ?? 200) < 300, status: reply.status ?? 200, json: async () => reply.body };
  };
  return { impl, calls };
}
const okBody = (text: string, stop = "end_turn") => ({ stop_reason: stop, content: [{ type: "text", text }], usage: { input_tokens: 300, output_tokens: 120 } });

test("off by default; needs both the flag and an API key", () => {
  assert.equal(isBrainLlmEnabled({}), false);
  assert.equal(isBrainLlmEnabled({ ZIQ_BRAIN_LLM_INSIGHT_ENABLED: "true" }), false);
  assert.equal(isBrainLlmEnabled({ ANTHROPIC_API_KEY: "k" }), false);
  assert.equal(isBrainLlmEnabled(ON), true);
});

test("disabled: no request is made and the deterministic text is used", async () => {
  const f = fakeFetch({ body: okBody("x") });
  const r = await weeklyInsightText(SOURCE, { env: {}, fetchImpl: f.impl });
  assert.equal(r.text, SOURCE);
  assert.equal(f.calls.length, 0);
});

test("request uses the cheapest model, thinking off, low effort, small cap, and only the insight text", async () => {
  const rewrite = "Tuần này chưa có lý do đổi chiến lược. TREND trong TRANSITION có PF 0,81 rồi 0,69 (427 / 240 lệnh), nên đề xuất tạm dừng. Chỉ là đề xuất; bộ não không gửi, sửa hay đóng lệnh và không tăng rủi ro.";
  const f = fakeFetch({ body: okBody(rewrite) });
  const r = await weeklyInsightText(SOURCE, { env: ON, fetchImpl: f.impl });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, "https://api.anthropic.com/v1/messages");
  const body = JSON.parse(f.calls[0].init.body);
  assert.equal(body.model, BRAIN_LLM_DEFAULT_MODEL);
  assert.equal(BRAIN_LLM_DEFAULT_MODEL, "claude-haiku-5-5");
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.deepEqual(body.output_config, { effort: "low" });
  assert.ok(body.max_tokens <= 1000);
  assert.equal(body.temperature, undefined);
  assert.equal(body.messages[0].content, SOURCE);
  assert.equal(f.calls[0].init.headers["x-api-key"], "test-key");
  assert.equal(r.text, `${rewrite}\n\n${LLM_FOOTER}`);
});

test("a rewrite with an invented number is rejected; deterministic text is used", async () => {
  const f = fakeFetch({ body: okBody("TREND trong TRANSITION thua 62% số lệnh, đề xuất tạm dừng.") });
  const r = await weeklyInsightText(SOURCE, { env: ON, fetchImpl: f.impl });
  assert.equal(r.text, SOURCE);
  assert.equal(r.llm.ok, false);
  if (!r.llm.ok) assert.match(r.llm.reason, /NEW_NUMBERS/);
});

test("a rewrite suggesting more risk is rejected; negated wording is fine", () => {
  assert.equal(validateRewrite(SOURCE, "Nên tăng lot TREND.").ok, false);
  assert.equal(validateRewrite(SOURCE, "Bộ não không tăng rủi ro.").ok, true);
  assert.equal(validateRewrite(SOURCE, "Không bao giờ đề xuất tăng lot.").ok, true);
});

test("HTTP errors, refusals, truncation and timeouts fall back to the deterministic text", async () => {
  for (const reply of [{ status: 529 }, { body: okBody("x", "refusal") }, { body: okBody("x", "max_tokens") }, { throws: Object.assign(new Error("t"), { name: "AbortError" }) }, { throws: new Error("net") }]) {
    const f = fakeFetch(reply);
    const r = await weeklyInsightText(SOURCE, { env: ON, fetchImpl: f.impl });
    assert.equal(r.text, SOURCE);
    assert.equal(r.llm.ok, false);
  }
});

test("numbers are normalized across decimal comma and dot", () => {
  assert.ok(numbersIn("PF 0,84").has("0.84"));
  assert.ok(numbersIn("PF 0.84").has("0.84"));
});

test("model can be overridden by env", async () => {
  const f = fakeFetch({ body: okBody("Chưa có lý do đổi chiến lược.") });
  await rewriteInsightWithLlm(SOURCE, { env: { ...ON, ZIQ_BRAIN_LLM_MODEL: "claude-haiku-4-5" }, fetchImpl: f.impl });
  assert.equal(JSON.parse(f.calls[0].init.body).model, "claude-haiku-4-5");
});
