// Linking your own phone number, so Forge can answer your texts as you (R2).
// The server side is supabase/functions/phone-link; only it writes the table.
import { isMissingTable } from "./schemaErrors";
import { supabase } from "./supabase";

export interface PhoneLink { phone: string; verified_at: string | null; /** Until when texts from it may reach guarded actions. */ session_until: string | null }

/** Why a step did not go through; each has a sentence in the catalog (phoneLink.reason.*). */
export type PhoneLinkReason = "bad_number" | "consent_needed" | "number_not_ready" | "number_in_use" | "wait" | "send_failed" | "code_expired" | "wrong_code" | "not_allowed" | "not_linked" | "failed";
const REASONS: readonly string[] = ["bad_number", "consent_needed", "number_not_ready", "number_in_use", "wait", "send_failed", "code_expired", "wrong_code", "not_allowed", "not_linked"];

export async function getMyPhoneLink(userId: string): Promise<PhoneLink | null> {
  const { data, error } = await supabase.from("phone_links").select("phone, verified_at, session_until").eq("profile_id", userId).maybeSingle();
  // The screen ships ahead of its migration: no table yet reads as no number.
  if (error && !isMissingTable(error)) throw error;
  return data ?? null;
}

/** Null when the step went through, else the reason. Never throws: every outcome is a sentence on the card. */
export async function phoneLinkStep(body: { action: "start"; phone: string; consent: boolean } | { action: "verify"; code: string } | { action: "unlink" } | { action: "open_session" }): Promise<PhoneLinkReason | null> {
  const { data, error } = await supabase.functions.invoke("phone-link", { body });
  if (error || !data) return "failed";
  if (data.ok === true) return null;
  return REASONS.includes(data.reason) ? data.reason as PhoneLinkReason : "failed";
}
