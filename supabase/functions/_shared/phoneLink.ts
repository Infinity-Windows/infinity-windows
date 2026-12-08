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
