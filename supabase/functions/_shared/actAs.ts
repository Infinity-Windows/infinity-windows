// A client that reads and writes AS one named person, for a door that has no
// login token of theirs to forward (R2's text door: a text carries a phone
// number, not a session).
//
// It asks the auth server for a real, ordinary session for that person, the
// same kind the app holds, so every RPC and row policy sees auth.uid() as
// them and decides exactly as it would in the app. The service-role client is
// used for that one request and is never handed to a tool. A login whose
// access was pulled is banned at the auth server (manage-crew-access), so no
// session comes back and the door has nobody to act as.
//
// The session is one-off: the caller ends it when the reply is sent.
//
// NOT YET RUN AGAINST THE LIVE PROJECT (2026-12-04): the auth calls here are
// the documented ones, but nothing in this repo used them before. Try it on a
// test login before the text door is switched on.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

export interface ActingClient {
  client: SupabaseClient;
  askPreference?: unknown;
  /** Ends the one-off session. Never throws. */
  done(): Promise<void>;
}

export async function clientActingAs(service: SupabaseClient, profileId: string, url: string, anonKey: string): Promise<ActingClient | null> {
  if (!url || !anonKey) return null;
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const { data: found } = await service.auth.admin.getUserById(profileId);
  const email = found?.user?.email;
  if (!email) return null;
  // Makes a one-time sign-in token without sending any email; exchanging it
  // below is what a tapped sign-in link would do.
  const { data: link } = await service.auth.admin.generateLink({ type: "magiclink", email });
  const tokenHash = link?.properties?.hashed_token;
  if (!tokenHash) return null;
  const signIn = createClient(url, anonKey, options);
  const { data } = await signIn.auth.verifyOtp({ token_hash: tokenHash, type: "magiclink" });
  const token = data?.session?.access_token;
  // The auth server can answer for a different account only if something is badly wrong; act for nobody then.
  if (!token || data.user?.id !== profileId) return null;
  return {
    askPreference: data.user.user_metadata?.forge_ask_model,
    client: createClient(url, anonKey, { ...options, global: { headers: { Authorization: `Bearer ${token}` } } }),
    done: async () => { await signIn.auth.signOut({ scope: "local" }).catch(() => undefined); },
  };
}
