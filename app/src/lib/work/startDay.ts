// Start day (crew redesign K1.3, owner's rule + Q69, 2026-09-23): the facts
// about the morning that the Work screen reads.
//
// Two facts — is there a talk today, and has this person signed it. The one
// big Start day button that chose a clock-in
// plan from them left with the lead Work body (owner's feature review,
// 2026-12-02); what still reads them is the unit-work lock below and the
// heads-ups.
//
// Unknown answers fail OPEN: the server's gate is the backstop
// (20261031000000, _toolbox_gate_open), and a talk that could not load must
// not strand a crew who may already be signed — the same rule the classic
// block and the clock sheet play by. Pure; unit-tested.

export interface StartDayInput {
  /** A talk exists for today. null = could not load (fail open). */
  talkExists: boolean | null;
  /** This person signed today's talk. null = not known yet (fail open). */
  signedToday: boolean | null;
}

/**
 * Is unit work locked right now? Only when it is POSITIVELY known that a talk
 * exists today and this person has not signed it. Unknown never locks — a
 * lock drawn from a missing answer is a red banner on every cold load, and
 * the server refuses an unsigned unit start anyway (start_opening_work).
 */
export function unitWorkLocked(i: Pick<StartDayInput, "talkExists" | "signedToday">): boolean {
  return i.talkExists === true && i.signedToday === false;
}

/** Is the shift the app holds a queued punch that has not reached Forge? */
export function isPendingShiftId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("pending:");
}
