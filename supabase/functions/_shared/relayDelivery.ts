import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { twilio } from "./sms.ts";
import { relay, relayCommand } from "./textRelay.ts";

// Called after Ask's internal-account and request checks. Directory reads
// use the asker's permissions. Only the transport can see verified numbers.
export async function deliverRelay(client: SupabaseClient, service: SupabaseClient, me: string, question: string,
  source: { requestId: string; sms: boolean; lastAssistantAt: string | null; phone?: string },
  report: (error: unknown) => Promise<unknown>) {
  const command = relayCommand(question, source.sms);
  if (!command) return null;
  const from = Deno.env.get("SMS_FROM_NUMBER");
  const keys = twilio.secrets.send.map(key => Deno.env.get(key) ?? "");
  const failed = command.es ? "No se pudo confirmar el envío. Revisa antes de repetirlo." : "Couldn’t confirm the text. Check before sending again.";
  if (!from || keys.some(key => !key)) return command.kind === "short" ? null : failed;
  const requests = () => service.from("sms_relays");
  let attempted = false;
  try {
    const sender = await client.from("profiles").select("is_test").eq("id", me).single();
    if (sender.error || typeof sender.data?.is_test !== "boolean") throw new Error("relay_sender");
    return await relay(command, me, {
      async people() {
        const result = await client.from("profiles").select("id, display_name", { count: "exact" })
          .eq("is_test", sender.data.is_test).eq("is_partner", false).is("retired_at", null).is("access_revoked_at", null);
        if (result.error || result.data.length !== result.count) throw new Error("relay_directory");
        return result.data.filter(person => person.display_name?.trim());
      },
      async link(id) {
        const result = await service.from("phone_links").select("profile_id, phone, verified_at, relay_stopped_at")
          .eq("profile_id", id).not("verified_at", "is", null).maybeSingle();
        if (result.error) throw result.error;
        if (id === me && source.phone && result.data?.phone !== source.phone) return null;
        return result.data;
      },
      async inbox(since) {
        const result = await requests().select("sender_id, sender_verified_at, recipient_verified_at, accepted_at", { count: "exact" })
          .eq("recipient_id", me).gt("accepted_at", since).order("accepted_at", { ascending: false });
        if (result.error || result.count !== result.data.length) throw new Error("relay_inbox");
        return result.data;
      },
      async claim(to, mine) {
        const result = await requests().insert({ sender_id: me, recipient_id: to.profile_id, request_id: source.requestId,
          sender_verified_at: mine.verified_at, recipient_verified_at: to.verified_at });
        if (result.error?.code === "23505") return false;
        if (result.error) throw result.error;
        return true;
      },
      async send(to, text) {
        attempted = true;
        await twilio.send({ from, to, text }, keys);
      },
      async accepted() {
        const result = await requests().update({ accepted_at: new Date().toISOString() })
          .eq("sender_id", me).eq("request_id", source.requestId).select("sender_id").single();
        if (result.error) throw result.error;
      },
    }, Date.now(), source.lastAssistantAt);
  } catch {
    // Never include a phone, a person's words or provider details in a report.
    await report(new Error("relay_failed"));
    return !attempted && command.kind === "short" ? null : failed;
  }
}
