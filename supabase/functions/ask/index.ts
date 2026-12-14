// ask: the app's door to the assistant.
//
// R2 is one assistant with two doors (docs/ai-field-operations.md). This door
// is for a person signed in to the app: it proves who they are from their
// login and hands the request to the shared core (core.ts) on a client scoped
// to them. The text door (sms-inbound) reaches the same core. Nothing about
// what the assistant may do is decided here.
import { callerSupabaseClient, verifyCaller } from "../_shared/auth.ts";
import { corsHeaders, jsonResponse } from "../_shared/openai.ts";
import { reportCaughtError, withSentry } from "../_shared/sentry.ts";
import { runAssistant } from "./core.ts";

Deno.serve(withSentry("ask", async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  const auth = await verifyCaller(req);
  if (auth.status !== "ok" || auth.user.id === "service_role") {
    return jsonResponse({ error: "unauthorized" }, 401, cors);
  }
  const client = callerSupabaseClient(req);
  if (!client) return jsonResponse({ error: "Sign in again to use Forge AI." }, 401, cors);

  // A body that is not JSON reads as an empty request, which the core answers
  // with "question is required", as it always has.
  const body = await req.json().catch(() => ({}));
  const result = await runAssistant({ client, userId: auth.user.id, askPreference: auth.user.askPreference,
    body, report: (error) => reportCaughtError("ask", req, error) });
  return jsonResponse(result.body, result.status, cors);
}));
