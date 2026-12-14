import { describe, expect, it, vi } from "vitest";
import { answerCandidate, relaySentence, relay, relayCommand, REPLY_WINDOW } from "../../../supabase/functions/_shared/textRelay";
import { isOperationalAsk } from "./askRouting";

const now = Date.parse("2026-12-12T12:00:00Z");
const at = (age: number) => new Date(now - age).toISOString();
const route = { request_id: "one", pending_question: "Which unit should I finish first?" as string | null, sender_id: "ivan", recipient_verified_at: "me", sender_verified_at: "ivan", accepted_at: at(45_000) };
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
  const run = (text: string) => relay(relayCommand(text, true)!, "me", db, now);
  return { db, run, people };
}
describe("one Forge number", () => {
  it.each(["Text Ivan: Are the frames here?", "Can you ask Iván Smith Are the frames here?", "Dile a Iván: Are the frames here?"])("routes %s from Ask or SMS", async text => {
    expect(isOperationalAsk(text)).toBe(true);
    const { db, run } = setup();
    expect(await run(text)).toMatch(/^(Sent to|Enviado a) Iván Smith\.$/);
    expect(db.accepted).toHaveBeenCalledWith("Are the frames here?");
    expect(db.send).toHaveBeenCalledWith("phone-of-ivan", expect.stringMatching(/^Ana (asked|pregunta)/));
    expect(db.send.mock.calls[0][1]).not.toMatch(/Forge|Reply|Responde|1 h/);
    expect(db.accepted).toHaveBeenCalledOnce();
  });
  it("reports the question and answer naturally, without a header or reply instructions", async () => {
    const { db, people } = setup();
    people[0].display_name = "Ivan Installer";
    people[1].display_name = "Felipe Foreman";
    const narrate = vi.fn(async () => "asked whether to finish flashing 1-3 before moving to 1-2.");
    const question = "Should I finish flashing 1-3 before moving to 1-2?";
    await relay(relayCommand("Text Felipe Foreman: " + question, true)!, "me", { ...db, narrate }, now);
    expect(narrate).toHaveBeenCalledWith(question);
    expect(db.send).toHaveBeenCalledWith("phone-of-ivan", "Ivan asked whether to finish flashing 1-3 before moving to 1-2.");
    expect(db.accepted).toHaveBeenCalledWith(question);
    expect(relaySentence("Ivan", question, false, false, "")).toBe("Ivan asked whether to finish flashing 1-3 before moving to 1-2.");
  });
  it("keeps the actual number wording even if a model rewrites it as a unit or range", async () => {
    const { db } = setup();
    await relay(relayCommand("Tell Ivan to finish one through three", true)!, "me",
      { ...db, narrate: async () => "says to finish 1-3." }, now);
    expect(db.send).toHaveBeenCalledWith("phone-of-ivan", "Ana says to finish one through three.");
    expect(db.accepted).toHaveBeenCalledWith(null);
    expect(relaySentence("Felipe", "to finish 1-3", false, false, "says to finish 1 through 3.")).toBe("Felipe says to finish 1-3.");
    expect(relaySentence("Felipe", "Do not start 1-3", false, true, "says to start 1-3.")).toContain("Do not start 1-3");
    expect(relaySentence("Felipe", "Finish 1-3", false, true, "says to finish 1-3. Reply: …")).not.toContain("Reply");
  });
  it("never guesses a boss, phone number, missing last name, self or ambiguous name", async () => {
    const { run, people, db } = setup();
    people.push({ id: "other", display_name: "Ivan Jones" });
    for (const text of ["Text my boss: Ready?", "Text +15555550123: Ready?", "Text Ivan Brown: Ready?", "Text Ana: Ready?", "Text Ivan: Ready?"]) await run(text);
    expect(db.send).not.toHaveBeenCalled();
  });
  it("routes an explicit reply only while one verified return route is open", async () => {
    const { db, run } = setup();
    expect(relayCommand("yes", true)).toBeNull();
    expect(await run("Reply: I can do 2")).toContain("Iván");
    expect(db.accepted).toHaveBeenCalledWith(null);
    db.inbox.mockResolvedValue([{ ...route, accepted_at: at(REPLY_WINDOW) }]);
    expect(await run("Reply: at 2")).toMatch(/No open/);
    db.inbox.mockResolvedValue([route, { ...route, sender_id: "other" }]);
    expect(await run("Reply: yes")).toMatch(/full name/);
    db.inbox.mockResolvedValue([{ ...route, sender_verified_at: "old" }]);
    await run("Reply: at 2");
    db.inbox.mockResolvedValue([{ ...route, recipient_verified_at: "old" }]);
    await run("Reply: at 2");
    expect(db.send).toHaveBeenCalledTimes(1);
  });
  it("uses an isolated answer check, attributes the answer, and never opens a new return route", async () => {
    const { db } = setup();
    const check = vi.fn(async () => "DIRECT\nsays to finish 1-3 first.");
    const answer = "Finish 1-3 first.";
    const cmd = answerCandidate(answer, null, check)!;
    expect(await relay(cmd, "me", db, now)).toBe("Sent to Iván Smith.");
    expect(check).toHaveBeenCalledWith(route.pending_question, answer);
    expect(db.send).toHaveBeenCalledWith("phone-of-ivan", "Ana says to finish 1-3 first.");
    expect(db.accepted).toHaveBeenCalledWith(null);
    expect(db.claim).toHaveBeenCalledWith(expect.anything(), expect.anything(), route);
  });
  it("never routes a new assistant question, mixed request, formatting instruction or private chat", async () => {
    const { db } = setup();
    const check = vi.fn(async () => "DIRECT");
    for (const text of ["Yes, show my hours", "What about 1-3?", "OK", "Thanks", "clock me in", "reply in Spanish", "What's my schedule", "muéstrame mis horas", "Yes. R2, look up Ivan"]) {
      expect(relayCommand(text, true)).toBeNull();
      expect(answerCandidate(text, null, check)).toBeNull();
    }
    await relay(answerCandidate("yes", at(1000), check)!, "me", db, now);
    await relay(answerCandidate("yes", at(60000), check)!, "me", db, now);
    await relay(answerCandidate("Finish 1-3", at(1000), check)!, "me", db, now);
    expect(check).not.toHaveBeenCalled();
    expect(db.send).not.toHaveBeenCalled();
  });
  it("defaults to private on uncertain or invalid classification, error, ambiguity, old link or missing context", async () => {
    const { db } = setup();
    const check = vi.fn(async () => "DIRECT");
    const attempt = () => relay(answerCandidate("Finish 1-3", null, check)!, "me", db, now);
    check.mockResolvedValueOnce("PRIVATE").mockResolvedValueOnce("DIRECT: send more").mockRejectedValueOnce(new Error("offline"));
    for (let n = 0; n < 3; n++) expect(await attempt()).toBeNull();
    for (const rows of [[], [route, { ...route, request_id: "two" }], [{ ...route, pending_question: null }],
      [{ ...route, accepted_at: at(REPLY_WINDOW) }], [{ ...route, recipient_verified_at: "old" }]]) {
      db.inbox.mockResolvedValueOnce(rows);
      expect(await attempt()).toBeNull();
    }
    expect(check).toHaveBeenCalledTimes(3);
    expect(db.claim).not.toHaveBeenCalled();
    expect(db.send).not.toHaveBeenCalled();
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
