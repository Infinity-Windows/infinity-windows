import type { AnthropicToolDef } from "./anthropicTools.ts";

export const TIME_OFF_TOOL: AnthropicToolDef = {
  name: "request_time_off",
  description: "Submit only an explicit first-person request for whole days off. Ask for missing or ambiguous dates. Use the local calendar and inclusive dates. Use sick ONLY for an explicit sick call-out, never a mention of illness or appointment. Sick days take effect immediately. Use vacation for vacation, otherwise other. Never submit for someone else, for a hypothetical, to check status, or to approve or cancel. Report the returned status only after a successful save.",
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["vacation", "other", "sick"] },
      start: { type: "string", description: "First day YYYY-MM-DD" },
      end: { type: "string", description: "Last day YYYY-MM-DD, same as start for one day" },
    },
    required: ["kind", "start", "end"],
    additionalProperties: false,
  },
};

function day(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

// The database derives the person from auth.uid(),
// rejects overlaps under a lock and queues the supervisor notification.
export async function submitTimeOff(input: unknown, today: string,
  save: (args: { p_id: string; p_kind: string; p_start: string; p_end: string }) => PromiseLike<{ data: unknown; error: unknown }>) {
  const fail = (content: string) => ({ content, is_error: true });
  if (!input || typeof input !== "object" || Object.keys(input).some(k => !["kind", "start", "end"].includes(k)))
    return fail("Only your own time off can be requested.");
  const { kind, start, end } = input as Record<string, unknown>;
  if (kind !== "vacation" && kind !== "other" && kind !== "sick") return fail("Ask which kind of time off.");
  if (!day(start) || !day(end) || start < today || end < start || Date.parse(end) - Date.parse(start) > 365 * 86400000)
    return fail("Ask for valid dates starting today or later, up to 366 days inclusive.");
  const id = crypto.randomUUID();
  const { data, error } = await save({ p_id: id, p_kind: kind, p_start: start, p_end: end });
  if (error || data !== id) return fail("Could not verify a new request. Check My Schedule for overlapping requests before retrying.");
  const dates = start === end ? start : start + " through " + end;
  const content = kind === "sick"
    ? "Sick leave recorded for " + dates + ". Automatically approved. Supervisor notification queued."
    : "Time off requested for " + dates + ". Pending supervisor approval.";
  return { content, is_error: false };
}
