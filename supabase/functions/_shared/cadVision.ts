import { requireOpenAI } from "./openai.ts";
import type { TokenUsage } from "./spendGuard.ts";

import { CAD_VISION_MODEL, visionRequest } from "./cadReviewPrompt.mts";
export { CAD_VISION_MODEL };

// The model reasons before it answers and that comes out of max_output_tokens,
// so the effort is low and the allowance roomy. A failure carries the
// provider's own reason: on production (2026-11-22) every drawing came back
// as a bare 502 and nothing said why.
export async function requestCadVision(instructions: string, context: unknown, images: readonly string[]) {
  return requestVision(visionRequest(instructions, context, images));
}

export async function requestVision(payload:unknown) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${requireOpenAI()}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(90_000),
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const said = (await response.json().catch(() => null))?.error?.message;
    return { status: response.status, text: null, usage: null,
      failure: `provider ${response.status}${typeof said === "string" ? `: ${said}` : ""}` };
  }
  const result = await response.json();
  const usage: TokenUsage | null = result.usage ? {
    inputTokens: result.usage.input_tokens ?? null,
    outputTokens: result.usage.output_tokens ?? null,
    inputDetails: result.usage.input_tokens_details,
  } : null;
  const text = result.output?.flatMap((item: { content?: { type: string; text?: string }[] }) => item.content ?? [])
    .find((part: { type: string }) => part.type === "output_text")?.text;
  const answered = typeof text === "string" && result.status === "completed";
  // A 200 with no answer: `incomplete_details.reason` is the provider's own
  // word for why (max_output_tokens, content_filter).
  const failure = answered ? null : `no answer, ${result.incomplete_details?.reason ?? result.status ?? "unknown"}`;
  return { status: response.status, text: answered ? text as string : null, usage, failure };
}
