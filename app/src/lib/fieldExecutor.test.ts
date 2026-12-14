// Synthetic tool sequences through the real field executor, with a mocked
// caller-scoped client. No network, no model, no database.
import { describe, expect, it } from "vitest";
import { fieldErrorMessage, fieldExecutor, newFieldState } from "../../../supabase/functions/ask/field";

const JOB = "00000000-0000-4000-8000-000000000100";
const REQ = "00000000-0000-4000-8000-000000000900";
type Call = { name: string; args: Record<string, unknown> };

function client(replies: Record<string, (args: Record<string, unknown>) => { data?: unknown; error?: unknown }>) {
  const calls: Call[] = [];
  return {
    calls,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      const r = replies[name]?.(args) ?? { data: null };
      return { data: r.data ?? null, error: r.error ?? null };
    },
  };
}
const unit = (over: Record<string, unknown>) => ({
  label: null, type_label: null, components: null, material: null, story: null, width: null, height: null, size_source: null, weight: null,
  equipment_description: null, equipment_minutes: null, opening_direction: null, direction_viewpoint: null, electrical: null, access: null,
  complexity: null, machinery: null, location_on_site: null, note: null, unknown: [], ...over,
});

describe("field executor", () => {
  it("shows receipts exactly as the database returned them, including waiting choices", async () => {
    const waiting = { status: "needs_choice", reason: "on_break", action_id: "a2", preview_hash: "seal", options: [{ id: "end_break_and_start", label: "x" }] };
    const c = client({ ai_field_command: () => ({ data: waiting }) });
    const state = newFieldState(REQ, [], null);
    const out = await fieldExecutor(c as never, 0, state)("save_field_unit", { project_id: JOB, unit_id: null, opening_id: null, unit: unit({ label: "4", type_label: "Window" }) });
    expect(state.receipts).toEqual([waiting]);
    expect(out.content).toContain("NOT done yet");
    expect(out.content).not.toContain("seal");
  });

  it("a failed step never claims the whole message was undone", async () => {
    let n = 0;
    const c = client({
      ai_field_command: () => (++n === 1
        ? { data: { status: "done", outcome: "created", action_id: "a1", project_id: JOB } }
        : { error: { code: "P0001", message: "Choose a unit on this job first." } }),
    });
    const state = newFieldState(REQ, [], null);
    const run = fieldExecutor(c as never, 0, state);
    await run("save_field_unit", { project_id: JOB, unit_id: null, opening_id: null, unit: unit({ label: "4", type_label: "Window" }) });
    const failed = await run("stop_my_work", { outcome: "finished", note: null, then: "break" });
    expect(failed.is_error).toBe(true);
    expect(failed.content).toMatch(/Choose a unit on this job first\. This step was not saved\. Anything already shown as saved stays saved\./);
    expect(state.receipts).toHaveLength(1);
  });

  it("never passes raw database errors to the model", () => {
    expect(fieldErrorMessage({ code: "23505", message: 'duplicate key value violates unique constraint "ai_field_actions_pkey"' })).not.toContain("constraint");
    expect(fieldErrorMessage(new Error("Ask for the work date."))).toContain("Ask for the work date.");
  });

  it("the removed voice-setup tools never reach the database", async () => {
    const c = client({});
    for (const gone of ["create_field_job", "start_unit_work", "start_idle_time", "release_unit_claim", "record_crew_work", "record_setup_answers"]) {
      const out = await fieldExecutor(c as never, 3, newFieldState(REQ, [], null))(gone, {});
      expect(out.is_error, gone).toBe(true);
    }
    expect(c.calls).toHaveLength(0);
  });

  it("uses only the caller's client and only the named RPCs", async () => {
    const c = client({ ai_field_context: () => ({ data: { jobs: [] } }) });
    await fieldExecutor(c as never, 1, newFieldState(REQ, [], null))("get_field_context", { project_id: null, search: "pine" });
    expect(c.calls).toEqual([{ name: "ai_field_context", args: { p_job: null, p_search: "pine" } }]);
    const bad = await fieldExecutor(c as never, 1, newFieldState(REQ, [], null))("get_field_context", { project_id: "Pine Hollow", search: null });
    expect(bad.is_error).toBe(true);
  });
});
