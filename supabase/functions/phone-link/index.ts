// phone-link: a signed-in person proves a phone number is theirs.
//
// R2 answers a text as whoever linked the number it came from, so the link is
// the credential. The person types their number and agrees to be texted
// (start), Forge texts a six-digit code to it, and they type the code back in
// the app (verify). unlink forgets the number. open_session is the sign-in for
// guarded actions by text, reached from a link R2 texts them. Only this function writes
// phone_links; see 20261204020000 for why.
//
// Every answer is 200 with { ok, reason? }: the reasons are ordinary outcomes
// the Settings card has a sentence for, not failures.
//
// Secrets are read when a request arrives, never at module scope, so the
// deploy's secret check does not fail before the number exists. Until
// SMS_FROM_NUMBER is set (the number is still being registered, 2026-12-04),
// start answers "number_not_ready" and stores nothing.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { callerSupabaseClient, verifyCaller } from "../_shared/auth.ts";
import { corsHeaders, jsonResponse, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from "../_shared/openai.ts";
import { CODE_MINUTES, hashCode, MAX_ATTEMPTS, newCode, normalizePhone, RESEND_SECONDS, SESSION_HOURS } from "../_shared/phoneLink.ts";
import { reportCaughtError, withSentry } from "../_shared/sentry.ts";
import { twilio } from "../_shared/sms.ts";

Deno.serve(withSentry("phone-link", async (req) => {
  const cors = corsHeaders(req), say = (ok: boolean, reason?: string) => jsonResponse({ ok, reason }, 200, cors);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, cors);
  const auth = await verifyCaller(req), caller = callerSupabaseClient(req);
  if (auth.status !== "ok" || auth.user.id === "service_role" || !caller) return jsonResponse({ error: "sign_in_required" }, 401, cors);
  const me = auth.user.id, env = (name: string) => { const value = Deno.env.get(name); return value ? value : ""; };

  try {
    const body = await req.json().catch(() => null) as { action?: string; phone?: unknown; consent?: unknown; code?: unknown } | null;
    const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY), links = () => service.from("phone_links");

    // A token outlives a removed login, and a partner login is not crew.
    const [{ data: profile }, { data: partner }] = await Promise.all([
      service.from("profiles").select("retired_at, access_revoked_at").eq("id", me).maybeSingle(),
      caller.rpc("is_partner_user"),
    ]);
    if (!profile || profile.retired_at || profile.access_revoked_at || partner !== false) return say(false, "not_allowed");

    if (body?.action === "unlink") {
      const { error } = await links().delete().eq("profile_id", me);
      if (error) throw error;
      return say(true);
    }

    // The sign-in for guarded actions by text: the person opened the link R2
    // texted them, in the app, signed in as themselves. Being here with a
    // valid login is the proof; only a proven number gets a session.
    if (body?.action === "open_session") {
      const until = new Date(Date.now() + SESSION_HOURS * 3_600_000).toISOString();
      const { data: opened, error } = await links().update({ session_until: until }).eq("profile_id", me).not("verified_at", "is", null).select("profile_id");
      if (error) throw error;
      return opened?.length ? say(true) : say(false, "not_linked");
    }

    if (body?.action === "start") {
      const phone = normalizePhone(body.phone);
      if (!phone) return say(false, "bad_number");
      // Consent is the person's own tick, sent as true; anything else is no.
      if (body.consent !== true) return say(false, "consent_needed");
      const from = env("SMS_FROM_NUMBER");
      if (!from) return say(false, "number_not_ready");
      const { data: taken } = await links().select("profile_id").eq("phone", phone).not("verified_at", "is", null).neq("profile_id", me).maybeSingle();
      if (taken) return say(false, "number_in_use");
      const { data: mine } = await links().select("last_sent_at").eq("profile_id", me).maybeSingle();
      if (mine?.last_sent_at && Date.now() - Date.parse(mine.last_sent_at) < RESEND_SECONDS * 1000) return say(false, "wait");

      const code = newCode(), now = new Date();
      const { error } = await links().upsert({
        profile_id: me, phone, consent_at: now.toISOString(), verified_at: null, session_until: null, recent_turns: [], recent_at: null, attempts: 0, last_sent_at: now.toISOString(),
        code_hash: await hashCode(me, code), code_expires_at: new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(),
      });
      if (error) throw error;
      try {
        await twilio.send({ from, to: phone, text: `Forge code: ${code}. Enter it in the app to link this phone. / Código de Forge: ${code}. Escríbelo en la app para vincular este teléfono.` }, twilio.secrets.send.map(env));
      } catch (error) {
        // The provider refuses until the number's registration clears; the person sees that, not a crash.
        await reportCaughtError("phone-link", req, error);
        return say(false, "send_failed");
      }
      return say(true);
    }

    if (body?.action === "verify") {
      const code = typeof body.code === "string" ? body.code.replace(/\D/g, "") : "";
      const { data: row } = await links().select("code_hash, code_expires_at, attempts").eq("profile_id", me).maybeSingle();
      if (!row?.code_hash || !row.code_expires_at || Date.parse(row.code_expires_at) < Date.now() || row.attempts >= MAX_ATTEMPTS) return say(false, "code_expired");
      if (code.length !== 6 || await hashCode(me, code) !== row.code_hash) {
        // Counted against the value just read, so two guesses at once cannot share one count.
        await links().update({ attempts: row.attempts + 1 }).eq("profile_id", me).eq("attempts", row.attempts);
        return say(false, "wrong_code");
      }
      const { error } = await links().update({ verified_at: new Date().toISOString(), code_hash: null, code_expires_at: null, attempts: 0 }).eq("profile_id", me).eq("code_hash", row.code_hash);
      // Someone else proved the same number between this person's start and verify.
      if (error?.code === "23505") return say(false, "number_in_use");
      if (error) throw error;
      return say(true);
    }

    return jsonResponse({ error: "invalid_request" }, 400, cors);
  } catch {
    // A fixed label only: never the number or the code.
    await reportCaughtError("phone-link", req, new Error("phone_link_failed"));
    return jsonResponse({ error: "failed" }, 503, cors);
  }
}));
