// Text messages in and out, with the provider kept behind one small shape.
//
// A prototype (Matthew, 2026-12-01). Forge is getting a phone number, and the
// provider may change (Twilio is the one Forge is registering on, 2026-12-02;
// Telnyx came first; both work the same way: a webhook in, an API call out). Everything a provider does differently lives
// in one adapter here: how it signs a webhook, what its payload looks like,
// and how a reply is sent. The rest of Forge only ever sees an InboundText.
//
// No Deno globals in this file, so the app's vitest can load it: keys are
// passed in by the function that owns them.

/** One received text, whichever provider carried it. Numbers are +E.164. */
export interface InboundText { provider: string; id: string; from: string; to: string; text: string; /** Links to any pictures or videos sent with it. */ media: string[] }

export interface SmsProvider {
  /** The secrets this provider needs, by Deno.env name. */
  secrets: { verify: string; send: string[] };
  /** True only if the provider itself signed these exact bytes (recently, where the provider dates them). `url` is the webhook's public address. */
  verify(headers: Headers, rawBody: string, key: string, nowMs: number, url: string): Promise<boolean>;
  /** The text, or null for anything that is not a received message (delivery reports and the like). */
  parse(rawBody: string): InboundText | null;
  send(message: { from: string; to: string; text: string }, keys: string[]): Promise<void>;
}

const bytes = (base64: string) => Uint8Array.from(atob(base64), char => char.charCodeAt(0));

// Telnyx signs `{timestamp}|{raw body}` with Ed25519; the account's public key
// and the signature are base64, and anything over five minutes old is a replay
// (developers.telnyx.com, "Receiving webhooks", read 2026-12-01).
const REPLAY_MS = 5 * 60_000;
export const telnyx: SmsProvider = {
  secrets: { verify: "TELNYX_PUBLIC_KEY", send: ["TELNYX_API_KEY"] },
  async verify(headers, rawBody, key, nowMs) {
    const signature = headers.get("telnyx-signature-ed25519"), timestamp = headers.get("telnyx-timestamp");
    if (!signature || !timestamp || !key || Math.abs(nowMs - Number(timestamp) * 1000) > REPLAY_MS) return false;
    try {
      const publicKey = await crypto.subtle.importKey("raw", bytes(key), "Ed25519", false, ["verify"]);
      return await crypto.subtle.verify("Ed25519", publicKey, bytes(signature), new TextEncoder().encode(`${timestamp}|${rawBody}`));
    } catch { return false; }
  },
  parse(rawBody) {
    try {
      const data = (JSON.parse(rawBody) as { data?: { event_type?: string; payload?: { id?: string; text?: string; media?: { url?: string }[]; from?: { phone_number?: string }; to?: { phone_number?: string }[] } } }).data;
      const message = data?.payload, from = message?.from?.phone_number, to = message?.to?.[0]?.phone_number;
      if (data?.event_type !== "message.received" || !message?.id || !from || !to) return null;
      return { provider: "telnyx", id: message.id, from, to, text: (message.text ?? "").slice(0, 2000), media: (message.media ?? []).flatMap(item => item.url ? [item.url] : []).slice(0, 10) };
    } catch { return null; }
  },
  async send(message, [key]) {
    const response = await fetch("https://api.telnyx.com/v2/messages", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(message), signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`telnyx_send_${response.status}`);
  },
};

// Twilio posts a form, and signs the webhook's public address followed by every
// field's name and value, fields in name order, with HMAC-SHA1 keyed by the
// account's auth token (twilio.com/docs/usage/webhooks/webhooks-security). The
// signature carries no time, so a replay is stopped by the message id, once
// there is a table to remember it in. A reply is a form posted to the
// account's Messages address, signed in as the account.
export const twilio: SmsProvider = {
  secrets: { verify: "TWILIO_AUTH_TOKEN", send: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"] },
  async verify(headers, rawBody, key, _nowMs, url) {
    const signature = headers.get("x-twilio-signature");
    if (!signature || !key || !url) return false;
    try {
      const signed = url + [...new URLSearchParams(rawBody)].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([name, value]) => name + value).join("");
      const hmac = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-1" }, false, ["verify"]);
      return await crypto.subtle.verify("HMAC", hmac, bytes(signature), new TextEncoder().encode(signed));
    } catch { return false; }
  },
  parse(rawBody) {
    const form = new URLSearchParams(rawBody), id = form.get("MessageSid"), from = form.get("From"), to = form.get("To");
    if (!id || !from || !to) return null;
    const media = Array.from({ length: Math.min(Number(form.get("NumMedia")) || 0, 10) }, (_, index) => form.get(`MediaUrl${index}`) ?? "").filter(Boolean);
    return { provider: "twilio", id, from, to, text: (form.get("Body") ?? "").slice(0, 2000), media };
  },
  async send(message, [account, token]) {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Messages.json`, {
      method: "POST", headers: { Authorization: `Basic ${btoa(`${account}:${token}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: message.from, To: message.to, Body: message.text }), signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`twilio_send_${response.status}`);
  },
};

/** Keyed by the last part of the webhook's address: /sms-inbound/twilio. */
export const SMS_PROVIDERS: Record<string, SmsProvider> = { telnyx, twilio };
