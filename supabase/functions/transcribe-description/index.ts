import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { callerSupabaseClient, verifyCaller } from "../_shared/auth.ts";
import { corsHeaders, jsonResponse, requireOpenAI, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } from "../_shared/openai.ts";
import { reserveAiSpend, releaseAiSpend, settleAiSpend, notifyOwnersOfSpend, AUDIO_MICROS_PER_SECOND } from "../_shared/spendGuard.ts";
import { withSentry, reportCaughtError } from "../_shared/sentry.ts";
import { ACTIVITY_SPANISH } from "../_shared/activityNames.ts";
import { DICTATION_MAX_BYTES, DICTATION_MAX_SECONDS, dictationExtension, readDictationBody } from "../_shared/dictation.ts";

// Only returns words. Saving those words still uses the original field's own
// permissions. Audio is held in memory for this call; never put in storage.
Deno.serve(withSentry("transcribe-description", async req => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", {headers: cors});
  if (req.method !== "POST") return jsonResponse({error: "method_not_allowed"}, 405, cors);
  const auth = await verifyCaller(req);
  if (auth.status !== "ok" || auth.user.id === "service_role") return jsonResponse({error: "sign_in_required"}, 401, cors);
  const caller = callerSupabaseClient(req);
  if (!caller) return jsonResponse({error: "sign_in_required"}, 401, cors);
  const {data: profile, error: profileError} = await caller.from("profiles")
    .select("id, access_revoked_at, retired_at").eq("id", auth.user.id).maybeSingle();
  if (profileError || !profile || profile.access_revoked_at || profile.retired_at) return jsonResponse({error: "access_unavailable"}, 403, cors);
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  let reservation: string | null = null;
  try {
    const bytes = await readDictationBody(req);
    let form: FormData;
    try { form = await new Response(bytes, {headers: {"Content-Type": req.headers.get("Content-Type") ?? ""}}).formData(); }
    catch { return jsonResponse({error: "invalid_audio"}, 400, cors); }
    const audio = form.get("audio");
    if (!(audio instanceof File) || audio.size === 0) return jsonResponse({error: "empty_audio"}, 400, cors);
    if (audio.size > DICTATION_MAX_BYTES) return jsonResponse({error: "audio_too_large"}, 413, cors);
    const extension = dictationExtension(audio.type);
    if (!extension) return jsonResponse({error: "unsupported_audio"}, 415, cors);
    // "auto" (Ask's microphone, K2.6) permits English, Spanish or a mix.
    // Text-field dictation still hints its selected language.
    const language = form.get("language");
    if (language !== "en" && language !== "es" && language !== "auto") return jsonResponse({error: "invalid_language"}, 400, cors);
    const key = requireOpenAI();
    const rate = await service.rpc("claim_description_dictation", {p_user_id: auth.user.id});
    if (rate.error) return jsonResponse({error: "temporarily_unavailable"}, 503, cors);
    if (rate.data !== true) return jsonResponse({error: "daily_limit"}, 429, cors);
    const gate = await reserveAiSpend(service, {userId: auth.user.id, functionName: "transcribe-description"});
    if (gate.alert) await notifyOwnersOfSpend(gate.alert, gate.alertProfileIds, {supabaseUrl: SUPABASE_URL, serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY});
    if (!gate.allowed) return jsonResponse({error: "dictation_limit"}, 429, cors);
    reservation = gate.reservationId;
    // What the assistant's microphone is most likely to hear and most often
    // gets wrong: the Workday's activity names, and the job and unit numbers
    // of the job this person is clocked in on ("RO checked on unit 1-1" came
    // back as "RL check on unit 11", 2026-12-06). Their own open shift only.
    const jobWords: string[] = [];
    if (language === "auto") {
      try {
        const shift = await service.from("time_shifts").select("project_id, projects(name, job_code)").eq("profile_id", auth.user.id).eq("status", "open").is("clock_out_at", null).order("clock_in_at", {ascending: false}).limit(1).maybeSingle();
        const project = shift.data?.projects as {name?: string | null; job_code?: string | null} | null | undefined;
        if (shift.data?.project_id) {
          const units = await service.from("project_openings").select("opening_code").eq("project_id", shift.data.project_id).order("opening_code").limit(30);
          jobWords.push(...[project?.name, project?.job_code].filter((v): v is string => !!v), ...(units.data ?? []).map((u: {opening_code: string}) => `unit ${u.opening_code}`));
        }
      } catch { /* the words are a help, never a requirement */ }
      jobWords.push("RO checked", "Staging", "Flashing", "Setting frame", "Setting glass", "Rubber gaskets / sealing", "Sealing", "QC / adjustments", "Repairs", "RO framing", "Setup", "Hauling", "Unloading product", "Cleanup", "toolbox talk", "daily log");
      // Spanish speakers say the Workday's Spanish names for the same work.
      jobWords.push(...["RO checked", "Staging", "Flashing", "Setting frame", "Setting glass", "Rubber gaskets / sealing", "Sealing", "Setup", "Hauling", "Cleanup"].map((name) => ACTIVITY_SPANISH[name]).filter(Boolean), "registro diario");
    }
    const send = (extra: string[]) => {
      const upload = new FormData();
      upload.append("file", audio, `description.${extension}`);
      upload.append("model", "gpt-transcribe");
      if (language === "auto") {
        upload.append("languages[]", "en");
        upload.append("languages[]", "es");
      } else upload.append("language", language);
      for (const term of ["sill pan", "rough opening", "flashing tape", "jamb", "shim", "glazing", "weep hole", ...extra])
        upload.append("keywords[]", term.slice(0, 60));
      // Forge AI's microphone only. Crews say a dashed unit digit by digit
      // ("one one" is 1-1) and a plain one as a number ("eleven" is 11); written
      // as digits the two look alike, so numbers come back as the words said
      // (Matt, 2026-12-10). A hint to the provider, sent with the job words.
      if (language === "auto" && extra.length) upload.append("prompt", "A window installer on a job site speaking to an assistant about jobs, units and activities. Write every number as words exactly as spoken, never as digits: \"one one\", \"eleven\", \"twenty one\".");
      upload.append("response_format", "json");
      return fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST", headers: {Authorization: `Bearer ${key}`}, body: upload,
        signal: AbortSignal.timeout(60_000),
      });
    };
    let response = await send(jobWords);
    // A provider that will not take the longer list still transcribes the memo.
    if (!response.ok && response.status === 400 && jobWords.length) response = await send([]);
    if (!response.ok) throw new Error(`transcription_provider_${response.status}`);
    const result = await response.json();
    const duration = Number(result.usage?.type === "duration" ? result.usage.seconds : result.duration);
    // Provider duration, never a phone-supplied claim, determines the charge.
    await settleAiSpend(service, reservation, null, "gpt-transcribe", Math.ceil((Number.isFinite(duration) ? Math.max(0, duration) : DICTATION_MAX_SECONDS) * AUDIO_MICROS_PER_SECOND["gpt-transcribe"]));
    reservation = null;
    if (duration > DICTATION_MAX_SECONDS + 5) return jsonResponse({error: "recording_too_long"}, 413, cors);
    const text = typeof result.text === "string" ? result.text.trim() : "";
    return jsonResponse({text}, 200, cors);
  } catch (error) {
    if (reservation) await releaseAiSpend(service, reservation, "dictation_failed", false);
    if (error instanceof Error && ["audio_too_large", "empty_audio"].includes(error.message)) return jsonResponse({error: error.message}, 400, cors);
    await reportCaughtError("transcribe-description", req, error);
    return jsonResponse({error: "transcription_failed"}, 502, cors);
  }
}));
