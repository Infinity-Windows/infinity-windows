import { describe, expect, it } from "vitest";
import { isPendingShiftId, unitWorkLocked } from "./startDay";

describe("unitWorkLocked", () => {
  it("locks only on a positively known unsigned talk", () => {
    expect(unitWorkLocked({ talkExists: true, signedToday: false })).toBe(true);
    expect(unitWorkLocked({ talkExists: true, signedToday: true })).toBe(false);
    expect(unitWorkLocked({ talkExists: false, signedToday: false })).toBe(false);
    expect(unitWorkLocked({ talkExists: null, signedToday: false })).toBe(false);
    expect(unitWorkLocked({ talkExists: true, signedToday: null })).toBe(false);
  });
});

describe("isPendingShiftId", () => {
  it("recognises the outbox's synthetic shift ids", () => {
    expect(isPendingShiftId("pending:abc")).toBe(true);
    expect(isPendingShiftId("55555555-eeee-4eee-8eee-555555555555")).toBe(false);
    expect(isPendingShiftId(null)).toBe(false);
  });
});
