// The rules of linking a phone that need no database: what counts as a
// number, and how a texted code is made and checked. No Deno globals here, so
// the app's vitest can load it.

export const CODE_MINUTES = 10, MAX_ATTEMPTS = 5, RESEND_SECONDS = 60;

/** +E.164, or null. Ten bare digits are read as a US number, which is how the crew writes theirs. */
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const plus = input.trim().startsWith("+"), digits = input.replace(/\D/g, "");
  const phone = plus ? `+${digits}` : digits.length === 10 ? `+1${digits}` : digits.length === 11 && digits[0] === "1" ? `+${digits}` : "";
  return /^\+[1-9][0-9]{7,14}$/.test(phone) ? phone : null;
}

/** Six digits from the system's random source, never Math.random: this is a credential. */
export function newCode(): string {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
}

/** Tied to the login, so one person's code is no use against another's row. */
export async function hashCode(profileId: string, code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${profileId}:${code}`));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** How long a text session lasts once opened from the app: a working day,
 * with room for an early start and a late finish. Opening the link again
 * starts a fresh one. */
export const SESSION_HOURS = 12;
/** The page the texted link opens. The link carries no secret: the app's own
 * login (and PIN lock) is the proof, and it can only open the session of
 * whoever is signed in there. */
export const TEXT_SIGN_IN_PATH = "/settings?text-sign-in=1";

/** R2's memory by text: the last few exchanges, trimmed, and only while the
 * conversation is still going. Enough for "yes" or a job name to mean
 * something; never a record of what people texted. */
export const TEXT_MEMORY = { turns: 3, chars: 300, minutes: 30 };
export interface TextTurn { q: string; a: string }
const turnsOf = (kept: unknown): TextTurn[] => Array.isArray(kept)
  ? kept.filter((t): t is TextTurn => !!t && typeof t.q === "string" && typeof t.a === "string").slice(-TEXT_MEMORY.turns) : [];
/** What is kept, as the assistant's history; nothing once it has gone quiet. */
export function textHistory(kept: unknown, at: string | null, nowMs: number): { role: "user" | "assistant"; content: string }[] {
  if (!at || !(nowMs - Date.parse(at) < TEXT_MEMORY.minutes * 60_000)) return [];
  return turnsOf(kept).flatMap((t) => [{ role: "user" as const, content: t.q }, { role: "assistant" as const, content: t.a }]);
}
/** The memory after one more exchange. `fresh` is false once it has gone quiet, which starts it over. */
export function rememberText(kept: unknown, fresh: boolean, q: string, a: string): TextTurn[] {
  const cut = (s: string) => s.trim().slice(0, TEXT_MEMORY.chars);
  return [...(fresh ? turnsOf(kept) : []), { q: cut(q), a: cut(a) }].slice(-TEXT_MEMORY.turns);
}
/** The words that end texting. The provider answers these itself and blocks our reply. */
export const isStopWord = (text: string) => /^(stop|stopall|unsubscribe|cancel|end|quit|alto)$/i.test(text.trim());
