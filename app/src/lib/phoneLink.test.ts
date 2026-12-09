// The two rules of linking a phone that a database cannot check for us.
import { expect, it } from "vitest";
import { hashCode, newCode, normalizePhone } from "../../../supabase/functions/_shared/phoneLink";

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
