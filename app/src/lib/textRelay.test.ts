import { describe, expect, it, vi } from "vitest";
import { relay, relayCommand, REPLY_WINDOW } from "../../../supabase/functions/_shared/textRelay";
import { isOperationalAsk } from "./askRouting";

const now = Date.parse("2026-12-12T12:00:00Z");
const at = (age: number) => new Date(now - age).toISOString();
const route = { sender_id: "ivan", recipient_verified_at: "me", sender_verified_at: "ivan", accepted_at: at(45_000) };
function setup() {
  const people = [{ id: "me", display_name: "Ana" }, { id: "ivan", display_name: "Iván Smith" }];
  const db = {
    people: async () => people,
    link: vi.fn(async (id: string) => id ? { phone: "phone-of-" + id, profile_id: id, verified_at: id, relay_stopped_at: null as string | null } : null),
    inbox: vi.fn(async () => [route]),
    claim: vi.fn(async () => true),
    send: vi.fn(async (_to: string, _body: string) => {}),
    accepted: vi.fn(async () => {}),
  };
  const run = (text: string, last: string | null = null) => relay(relayCommand(text, true)!, "me", db, now, last);
  return { db, run, people };
}
describe("one Forge number", () => {
  it.each(["Text Ivan: Are the frames here?", "Can you ask Iván Smith Are the frames here?", "Dile a Iván: Are the frames here?"])("routes %s from Ask or SMS", async text => {
    expect(isOperationalAsk(text)).toBe(true);
    const { db, run } = setup();
    await run(text);
    expect(db.send).toHaveBeenCalledWith("phone-of-ivan", expect.stringContaining("Forge · Ana\nAre the frames here?"));
    expect(db.accepted).toHaveBeenCalledOnce();
  });
  it("never guesses a boss, phone number, missing last name, self or ambiguous name", async () => {
    const { run, people, db } = setup();
    people.push({ id: "other", display_name: "Ivan Jones" });
    for (const text of ["Text my boss: Ready?", "Text +15555550123: Ready?", "Text Ivan Brown: Ready?", "Text Ana: Ready?", "Text Ivan: Ready?"]) await run(text);
    expect(db.send).not.toHaveBeenCalled();
  });
  it("routes a short or explicit reply only while one verified return route is open", async () => {
    const { db, run } = setup();
    expect(await run("yes")).toContain("Iván");
    expect(await run("Reply: I can do 2")).toContain("Iván");
    expect(await run("yes", at(500))).toBeNull();
    db.inbox.mockResolvedValue([{ ...route, accepted_at: at(REPLY_WINDOW) }]);
    expect(await run("Reply: at 2")).toMatch(/No open/);
    db.inbox.mockResolvedValue([route, { ...route, sender_id: "other" }]);
    expect(await run("yes")).toMatch(/full name/);
    db.inbox.mockResolvedValue([{ ...route, sender_verified_at: "old" }]);
    await run("Reply: at 2");
    db.inbox.mockResolvedValue([{ ...route, recipient_verified_at: "old" }]);
    await run("Reply: at 2");
    expect(db.send).toHaveBeenCalledTimes(2);
  });
  it("keeps personal commands and app answers with R2", () => {
    for (const text of ["show my hours", "yes, show my hours", "text me my hours", "STOP", "clock in", "what did Ivan say?"]) expect(relayCommand(text, true)).toBeNull();
    expect(relayCommand("yes", false)).toBeNull();
  });
  it("stops before sending on opt-out, unlinked phone or duplicate claim", async () => {
    const { db, run } = setup();
    const mine = await db.link("me"), theirs = (await db.link("ivan"))!;
    db.link.mockResolvedValueOnce(mine).mockResolvedValueOnce(null);
    expect(await run("text Ivan: ok")).toContain("linked phone");
    db.link.mockResolvedValueOnce(mine).mockResolvedValueOnce({ ...theirs, relay_stopped_at: at(50) });
    await run("text Ivan: ok");
    db.claim.mockResolvedValue(false);
    await run("text Ivan: ok");
    expect(db.send).not.toHaveBeenCalled();
  });
  it("a provider failure creates no return route", async () => {
    const { db, run } = setup();
    db.send.mockRejectedValue(new Error("offline"));
    await expect(run("Text Ivan: Ready?")).rejects.toThrow("offline");
    expect(db.accepted).not.toHaveBeenCalled();
  });
});
