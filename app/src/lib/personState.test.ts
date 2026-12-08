// What the assistant is told about the person asking: only things they did,
// each with its time, and never more of a phone number than its last digits.
import { expect, it } from "vitest";
import { loadPersonState, personStatePrompt } from "../../../supabase/functions/_shared/personState";

const rows: Record<string, unknown> = {
  profiles: { display_name: "Ana", role: "installer" },
  time_shifts: { clock_in_at: "2026-12-04T14:02:00Z", break_started_at: null, projects: { name: "Black Ridge", job_code: "BLACK22" } },
  toolbox_completions: { signed_at: "2026-12-03T13:55:00Z" },
  phone_links: null,
};
// Every filter returns the same chain; the chain resolves to the table's row.
const client = { from: (table: string) => { const q: Record<string, unknown> = new Proxy({}, { get: (_t, key) => key === "then" ? (ok: (v: unknown) => void) => ok({ data: rows[table], error: null }) : () => q }); return q; } };

it("words the person's day from what they did, and counts only today's toolbox talk", async () => {
  const state = await loadPersonState(client, "u1", "text", "America/Denver", new Date("2026-12-04T15:00:00Z"));
  const words = personStatePrompt(state, "America/Denver");
  expect(words).toContain("Name: Ana. Role: installer. Asking by text message.");
  expect(words).toContain("clocked in on BLACK22 Black Ridge since 7:02 AM");
  expect(words).toContain("toolbox talk: not signed yet"); // yesterday's signature is not today's
  expect(personStatePrompt({ ...state, linkedPhone: "+14355550100" }, "America/Denver")).toContain("ending 0100");
  expect(personStatePrompt({ ...state, linkedPhone: "+14355550100" }, "America/Denver")).not.toContain("435555");
});
