// The one rule of the texting webhook that must not break: only the provider's
// own signature, over these exact bytes and recently, gets a message in.
import { expect, it } from "vitest";
import { telnyx, twilio } from "../../../supabase/functions/_shared/sms";

const base64 = (buffer: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const body = JSON.stringify({ data: { event_type: "message.received", payload: { id: "m1", text: "stop", from: { phone_number: "+13125550001" }, to: [{ phone_number: "+13125550002" }] } } });

it("lets in a Telnyx text only when Telnyx signed it, unchanged and recently", async () => {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]) as CryptoKeyPair;
  const key = base64(await crypto.subtle.exportKey("raw", pair.publicKey)), now = Date.parse("2026-12-01T12:00:00Z"), stamp = String(now / 1000);
  const signature = base64(await crypto.subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(`${stamp}|${body}`)));
  const headers = new Headers({ "telnyx-signature-ed25519": signature, "telnyx-timestamp": stamp });

  expect(await telnyx.verify(headers, body, key, now, "")).toBe(true);
  expect(await telnyx.verify(headers, body.replace("stop", "clock out"), key, now, "")).toBe(false);
  expect(await telnyx.verify(headers, body, key, now + 6 * 60_000, "")).toBe(false);
  expect(await telnyx.verify(new Headers(), body, key, now, "")).toBe(false);
  expect(telnyx.parse(body)).toEqual({ provider: "telnyx", id: "m1", from: "+13125550001", to: "+13125550002", text: "stop", media: [] });
  expect(telnyx.parse(body.replace("message.received", "message.finalized"))).toBeNull();
});

it("lets in a Twilio text only when Twilio signed it, unchanged, for this address", async () => {
  // Signed here the way Twilio documents it, with a made-up token: address, then each field's name and value in name order.
  const url = "https://forge.example/functions/v1/sms-inbound/twilio", token = "test-token";
  const form = "To=%2B14355550002&MessageSid=SM1&Body=clock+out&From=%2B14355550001&NumMedia=1&MediaUrl0=https%3A%2F%2Fapi.twilio.com%2Fm1";
  const signedText = `${url}Bodyclock outFrom+14355550001MediaUrl0https://api.twilio.com/m1MessageSidSM1NumMedia1To+14355550002`;
  const hmac = await crypto.subtle.importKey("raw", new TextEncoder().encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const headers = new Headers({ "x-twilio-signature": base64(await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(signedText))) });

  expect(await twilio.verify(headers, form, token, 0, url)).toBe(true);
  expect(await twilio.verify(headers, form.replace("clock+out", "clock+in"), token, 0, url)).toBe(false);
  expect(await twilio.verify(headers, form, token, 0, url + "x")).toBe(false);
  expect(await twilio.verify(headers, form, "other-token", 0, url)).toBe(false);
  expect(await twilio.verify(new Headers(), form, token, 0, url)).toBe(false);
  expect(twilio.parse(form)).toEqual({ provider: "twilio", id: "SM1", from: "+14355550001", to: "+14355550002", text: "clock out", media: ["https://api.twilio.com/m1"] });
  expect(twilio.parse("MessageStatus=delivered")).toBeNull();
});
