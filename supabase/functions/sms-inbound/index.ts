// sms-inbound: R2's text door. Where a text sent to Forge's number arrives.
//
// The texting provider posts every incoming message to /sms-inbound/<provider>
// (/twilio or /telnyx), or to /sms-inbound for Twilio. This checks the provider really sent it, finds the
// person who linked the number it came from (phone_links, proven with a
// texted code), and hands their words to the same assistant the app uses
// (ask/core.ts), on a client that acts as that person. The answer is texted
// back. docs/ai-field-operations.md, "R2: one assistant, two doors".
//
// WHAT KEEPS IT SAFE:
// - A caller ID alone is never trusted: only a number its owner proved in the
//   app counts, and an unlinked number gets one fixed line and nothing else.
// - It acts as the person, never as the system: the assistant's tools run on
//   that person's own session, so the database decides what they may do.
// - By text the assistant is offered only what the capability list marks open
//   for that person (askCapabilities.ts, `text`). The relay runs before the
//   model and can only forward the sender’s own words.
//
// - Status, activities and day summaries use the verified account and job
//   permissions without an app login or an active shift.
// - Team hours reports, labor targets and schedule changes also
//   need a text session, which only the person can open: R2 texts a link,
//   they open it signed in to the app, and that is the sign-in. The link
//   holds no secret. APP_URL is the app's public address for that link;
//   without it R2 says "open the app, Settings" instead.
// - A message id is taken once (sms_messages_seen). Twilio's signature
//   carries no time and it resends on a slow answer, so without that memory a
//   resent or replayed webhook would be answered, and one day acted on, twice.
//
// - It remembers little and briefly: the last six exchanges, trimmed, for
//   one hour, so a short reply can answer R2's last text. STOP clears it.
//
// Auth: verify_jwt = false, because a provider's webhook carries no Supabase
// login. The credential is the provider's signature over the raw body, checked
// before anything is parsed (listed in _shared/SYSTEM_ACTORS.md).
//
// Secrets (Deno.env): the provider's own (_shared/sms.ts), read when a request
// arrives, so the deploy's secret gate does not fail before they are set.
// SMS_INBOUND_URL is this function's public address without the provider
// (https://<project>.supabase.co/functions/v1/sms-inbound): Twilio signs the
// address it called, and a function behind a proxy cannot be sure of its own.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { clientActingAs } from "../_shared/actAs.ts";
import { SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from "../_shared/openai.ts";
import { isStopWord, rememberText, TEXT_SIGN_IN_PATH, textHistory } from "../_shared/phoneLink.ts";
import { reportCaughtError, withSentry } from "../_shared/sentry.ts";
import { type InboundText, SMS_PROVIDERS } from "../_shared/sms.ts";
import { runAssistant } from "../ask/core.ts";

const UNLINKED = "Forge doesn't know this number. Link it in the Forge app: Settings, Text Forge from your phone. / Forge no conoce este número. Vincúlalo en la app de Forge: Ajustes, Escríbele a Forge desde tu teléfono.";
const NO_WORDS = "Forge can only read words by text for now. Send photos in the app. / Por ahora Forge solo lee palabras por texto. Envía fotos en la app.";
const TROUBLE = "Forge couldn't answer that just now. Try again, or use the app. / Forge no pudo responder en este momento. Inténtalo de nuevo o usa la app.";
// A text over this is cut by carriers into many parts, each one billed.
const MAX_REPLY = 1200;
const answer = (status: number) => new Response(null, { status });

/** The words to text back, or null for a message already taken. Never throws: every way this can fail has a sentence. */
async function replyTo(text: InboundText, req: Request, anonKey: string, appUrl: string): Promise<string | null> {
  const report = (error: unknown) => reportCaughtError("sms-inbound", req, error);
  try {
    const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    // First, before anything is read or spent: the insert is the claim, so
    // two copies arriving together cannot both win it.
    const seen = await service.from("sms_messages_seen").insert({ provider: text.provider, message_id: text.id });
    if (seen.error?.code === "23505") return null;
    if (seen.error) throw seen.error;
    const { data: link, error } = await service.from("phone_links").select("profile_id, session_until, recent_turns, recent_at").eq("phone", text.from).not("verified_at", "is", null).maybeSingle();
    if (error) throw error;
    if (!link) return UNLINKED;
    if (!text.text.trim()) return NO_WORDS;
    const links = () => service.from("phone_links");
    // The provider sends its own goodbye and would block ours.
    const stop = isStopWord(text.text);
    if (stop || /^(start|unstop)$/i.test(text.text.trim())) {
      const update = links().update({ recent_turns: [], recent_at: null, session_until: null })
        .eq("profile_id", link.profile_id).eq("phone", text.from);
      const opt = links().update({ relay_stopped_at: stop ? new Date().toISOString() : null })
        .eq("profile_id", link.profile_id).eq("phone", text.from);
      const clear = service.from("sms_relays").update({ closed_at: new Date().toISOString(), pending_question: null })
        .or("sender_id.eq." + link.profile_id + ",recipient_id.eq." + link.profile_id);
      const results = await Promise.all([update, opt, clear]);
      if (results.some(r => r.error)) await report(new Error("sms_preferences_failed"));
      return null;
    }
    const now = Date.now(), sessionEnd = Date.parse(link.session_until);
    const signedIn = sessionEnd > now;
    // Once a session ends, yesterday's guarded answers must not be given
    // back to the model through history on an unsigned turn.
    const expired = !signedIn && link.recent_at && Date.parse(link.recent_at) <= sessionEnd;
    const history = expired ? [] : textHistory(link.recent_turns, link.recent_at, now);
    const acting = await clientActingAs(service, link.profile_id, SUPABASE_URL, anonKey);
    // No session means the login is gone or its access was pulled: to this door, an unknown number.
    if (!acting) return UNLINKED;
    try {
      const result = await runAssistant({ client: acting.client, userId: link.profile_id, askPreference: acting.askPreference,
        body: { question: text.text, history }, report, door: "text",
        inbound: { id: text.provider + ":" + text.id, phone: text.from, lastChat: link.recent_at },
        // Signed in means they opened the texted link in the app, as themselves, within the last working day.
        textSession: { signedIn, link: appUrl ? appUrl.replace(/\/+$/, "") + TEXT_SIGN_IN_PATH : null, app: appUrl ? appUrl.replace(/\/+$/, "") : null } });
      const words = [result.body.answer, result.body.note, result.body.error].find((part) => typeof part === "string" && part.trim());
      if (typeof words !== "string") return TROUBLE;
      const said = words.trim().slice(0, MAX_REPLY);
      if (result.body.relay) return said;
      // Losing the memory costs a clarifying text, never the answer.
      const kept = await links().update({ recent_turns: rememberText(link.recent_turns, history.length > 0, text.text, said), recent_at: new Date().toISOString() }).eq("profile_id", link.profile_id).eq("phone", text.from).not("verified_at", "is", null);
      if (kept.error) await report(new Error("sms_memory_failed"));
      return said;
    } finally {
      await acting.done();
    }
  } catch {
    // A fixed label only: never the number or what was texted.
    await report(new Error("sms_inbound_failed"));
    return TROUBLE;
  }
}

Deno.serve(withSentry("sms-inbound", async (req) => {
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  const name = route === "sms-inbound" ? "twilio" : route;
  const provider = name && Object.hasOwn(SMS_PROVIDERS, name) ? SMS_PROVIDERS[name] : undefined;
  if (!provider || req.method !== "POST") return answer(404);
  const env = (name: string) => { const value = Deno.env.get(name); return value ? value : ""; };

  // The exact bytes that were signed: parsing and re-printing them would break the signature.
  const rawBody = await req.text();
  const base = env("SMS_INBOUND_URL").replace(/\/+$/, "");
  const signedUrl = base ? base + (route === "sms-inbound" ? "" : "/" + name) : req.url;
  if (!await provider.verify(req.headers, rawBody, env(provider.secrets.verify), Date.now(), signedUrl)) return answer(401);

  const text = provider.parse(rawBody);
  if (text) {
    if (!env("SMS_FROM_NUMBER") || text.to !== env("SMS_FROM_NUMBER")) return answer(200);
    // The provider wants its 200 within seconds and the assistant takes longer, so the answer is worked out and sent after it.
    const reply = replyTo(text, req, env("SUPABASE_ANON_KEY"), env("APP_URL"))
      .then((words) => words === null ? undefined : provider.send({ from: text.to, to: text.from, text: words }, provider.secrets.send.map(env)))
      .catch((error) => reportCaughtError("sms-inbound", req, error));
    (globalThis as { EdgeRuntime?: { waitUntil(work: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(reply);
  }
  return answer(200);
}));
