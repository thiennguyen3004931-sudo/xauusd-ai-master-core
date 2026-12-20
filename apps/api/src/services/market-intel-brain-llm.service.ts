// Brain P8 — optional LLM layer that rewrites the weekly insight in more natural Vietnamese.
//
// Owner decision 20/12/2026: allowed, but "as cheap as possible". So:
// - default OFF (ZIQ_BRAIN_LLM_INSIGHT_ENABLED=true and ANTHROPIC_API_KEY both required);
// - the cheapest current model (Claude Haiku 5.5) with thinking off and low effort, a short output cap;
// - called at most once a week, only for the weekly Telegram note (never on page loads).
//
// What is sent: only the deterministic insight text (strategy-level aggregates: trade counts, PF, R,
// hypothesis verdicts). No account login, balance, ticket, order or credential is in that text.
// The reply is accepted only if every number in it already appears in the source text and it does not
// suggest adding risk; otherwise the deterministic text is used. Advisory only: no order or runtime path.
// Raw HTTP (fetch) on purpose: no new dependency in the bot's API service lockfile.

type Env = Record<string, string | undefined>;
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export const BRAIN_LLM_FLAG = "ZIQ_BRAIN_LLM_INSIGHT_ENABLED";
export const BRAIN_LLM_DEFAULT_MODEL = "claude-haiku-5-5";
export const BRAIN_LLM_MAX_TOKENS = 900;
const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2026-10-21";

const SYSTEM = [
  "Bạn là trợ lý viết lại bản nhận định hằng tuần của một bot giao dịch vàng (XAUUSD) cho chủ dự án.",
  "Viết lại bằng tiếng Việt tự nhiên, ngắn gọn (tối đa khoảng 180 từ), giữ nguyên ý.",
  "Chỉ dùng các con số có trong bản gốc, viết đúng như bản gốc; không thêm, không tính thêm con số nào (không phần trăm mới, không cộng trừ).",
  "Không thêm lời khuyên mới. Không bao giờ đề xuất tăng lot, tăng khối lượng hay tăng rủi ro.",
  "Giữ câu cuối nói rằng đây chỉ là đề xuất và bộ não không gửi, sửa hay đóng lệnh.",
  "Chỉ trả về văn bản đã viết lại, không giải thích.",
].join(" ");

export function isBrainLlmEnabled(env: Env = process.env): boolean {
  return String(env[BRAIN_LLM_FLAG] ?? "").trim().toLowerCase() === "true" && Boolean(env.ANTHROPIC_API_KEY?.trim());
}

/** Numbers in a text, normalized ("0,84" and "0.84" are the same number). */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d+(?:[.,]\d+)?/g)) out.add(String(Number(m[0].replace(",", "."))));
  return out;
}

const RISK_UP = /tăng\s+(lot|khối\s*lượng|rủi\s*ro|vị\s*thế)/i;

export function validateRewrite(source: string, rewrite: string): { ok: boolean; reason?: string } {
  if (!rewrite.trim()) return { ok: false, reason: "EMPTY" };
  const allowed = numbersIn(source);
  const extra = [...numbersIn(rewrite)].filter((n) => !allowed.has(n));
  if (extra.length) return { ok: false, reason: `NEW_NUMBERS:${extra.slice(0, 5).join(",")}` };
  // The source itself says "không tăng rủi ro"; only flag a risk-up phrase that is not negated.
  const stripped = rewrite.replace(/không\s+(bao\s+giờ\s+)?(đề\s+xuất\s+)?tăng\s+\S+(\s+\S+)?/gi, "");
  if (RISK_UP.test(stripped)) return { ok: false, reason: "RISK_INCREASE_WORDING" };
  return { ok: true };
}

export type BrainLlmResult =
  | { ok: true; text: string; model: string; usage: { input_tokens?: number; output_tokens?: number } }
  | { ok: false; reason: string };

export async function rewriteInsightWithLlm(
  sourceText: string,
  { env = process.env, fetchImpl = fetch as unknown as FetchLike, timeoutMs = 30_000 }: { env?: Env; fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<BrainLlmResult> {
  if (!isBrainLlmEnabled(env)) return { ok: false, reason: "DISABLED" };
  const model = env.ZIQ_BRAIN_LLM_MODEL?.trim() || BRAIN_LLM_DEFAULT_MODEL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(API_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": String(env.ANTHROPIC_API_KEY).trim(), "anthropic-version": API_VERSION },
      body: JSON.stringify({
        model,
        max_tokens: BRAIN_LLM_MAX_TOKENS,
        thinking: { type: "disabled" },
        output_config: { effort: "low" },
        system: SYSTEM,
        messages: [{ role: "user", content: sourceText }],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, reason: `HTTP_${response.status}` };
    const body = (await response.json()) as { stop_reason?: string; content?: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
    if (body.stop_reason !== "end_turn") return { ok: false, reason: `STOP_${body.stop_reason ?? "UNKNOWN"}` };
    const text = (body.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
    const check = validateRewrite(sourceText, text);
    if (!check.ok) return { ok: false, reason: check.reason ?? "INVALID" };
    return { ok: true, text, model, usage: body.usage ?? {} };
  } catch (error) {
    return { ok: false, reason: error instanceof Error && error.name === "AbortError" ? "TIMEOUT" : "REQUEST_FAILED" };
  } finally {
    clearTimeout(timer);
  }
}

export const LLM_FOOTER = "(Bản viết lại bằng AI; mọi con số đã đối chiếu với bản gốc.)";

/** Text for the weekly note: the LLM rewrite when enabled and valid, else the deterministic text. */
export async function weeklyInsightText(sourceText: string, opts: Parameters<typeof rewriteInsightWithLlm>[1] = {}): Promise<{ text: string; llm: BrainLlmResult }> {
  const llm = await rewriteInsightWithLlm(sourceText, opts);
  if (llm.ok) return { text: `${llm.text}\n\n${LLM_FOOTER}`, llm };
  return { text: sourceText, llm };
}
