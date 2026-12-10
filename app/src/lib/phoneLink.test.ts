// The two rules of linking a phone that a database cannot check for us.
import { expect, it } from "vitest";
import { hashCode, isStopWord, newCode, normalizePhone, rememberText, TEXT_MEMORY, textHistory } from "../../../supabase/functions/_shared/phoneLink";

it("reads a number the way the crew writes it, and refuses what is not one", () => {
  expect(normalizePhone("(435) 555-0100")).toBe("+14355550100");
  expect(normalizePhone("1 435 555 0100")).toBe("+14355550100");
  expect(normalizePhone("+52 55 1234 5678")).toBe("+525512345678");
  expect(normalizePhone("555-0100")).toBeNull();
  expect(normalizePhone(4355550100)).toBeNull();
});

it("makes a six-digit code that only its own login's hash matches", async () => {
  const code = newCode();
  expect(code).toMatch(/^\d{6}$/);
  expect(await hashCode("a", code)).toBe(await hashCode("a", code));
  expect(await hashCode("b", code)).not.toBe(await hashCode("a", code));
});

it("remembers six trimmed exchanges, and nothing once the conversation has gone quiet", () => {
  const now = Date.parse("2026-12-09T17:00:00Z"), recent = "2026-12-09T16:45:00Z", old = "2026-12-09T16:29:00Z";
  let kept = rememberText([], false, "  which jobs?  ", "Oakridge or Smith?");
  for (const n of [2, 3, 4, 5, 6, 7]) kept = rememberText(kept, true, `q${n}`, "a".repeat(400));
  expect(kept.map((t) => t.q)).toEqual(["q2", "q3", "q4", "q5", "q6", "q7"]);
  expect(kept[2].a).toHaveLength(TEXT_MEMORY.chars);
  expect(textHistory(kept, recent, now)).toHaveLength(12);
  expect(textHistory(kept, recent, now)[0]).toEqual({ role: "user", content: "q2" });
  expect(textHistory(kept, old, now)).toEqual([]);
  expect(textHistory("junk", recent, now)).toEqual([]);
  expect(rememberText(kept, false, "new", "start")).toEqual([{ q: "new", a: "start" }]);
  expect(["STOP", " stop ", "Unsubscribe"].every(isStopWord)).toBe(true);
  expect(isStopWord("stop the timer on unit 4")).toBe(false);
});
