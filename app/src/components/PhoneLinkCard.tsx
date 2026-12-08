import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useT } from "../lib/i18n";
import { getMyPhoneLink, phoneLinkStep, type PhoneLinkReason } from "../lib/phoneLink";
import { signedInUserId } from "../lib/signedIn";

/**
 * Your own phone number, for texting Forge (R2). On Settings, not the Roster,
 * for the reason the PIN is: every role needs it and the Roster is
 * supervisor-only. It always acts for the real signed-in login, never a role
 * being previewed, because the number is a credential for that login.
 */
export function PhoneLinkCard() {
  const t = useT(), phoneId = useId(), codeId = useId();
  const userId = signedInUserId();
  const link = useQuery({ queryKey: ["phoneLink", userId], queryFn: () => getMyPhoneLink(userId!), enabled: !!userId });
  const [phone, setPhone] = useState(""), [consent, setConsent] = useState(false), [code, setCode] = useState("");
  const [busy, setBusy] = useState(false), [reason, setReason] = useState<PhoneLinkReason | null>(null);

  const step = async (body: Parameters<typeof phoneLinkStep>[0]) => {
    setBusy(true);
    const failed = await phoneLinkStep(body);
    setReason(failed);
    if (!failed) { setCode(""); await link.refetch(); }
    setBusy(false);
  };
  const row = link.data;

  // The link R2 texts for a guarded request lands here. Being signed in to
  // the app (past its PIN lock, if set) is the sign-in, so there is nothing
  // to tap: the session opens once, and the mark is taken out of the address
  // so a reload or the back button does not open another.
  const [params, setParams] = useSearchParams(), asked = params.get("text-sign-in") === "1", opened = useRef(false);
  useEffect(() => {
    if (!asked || opened.current || link.isPending) return;
    opened.current = true;
    params.delete("text-sign-in");
    setParams(params, { replace: true });
    void step({ action: "open_session" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the link's own read has landed
  }, [asked, link.isPending]);
  const sessionOpen = !!row?.session_until && Date.parse(row.session_until) > Date.now();

  return (
    <div style={{ marginTop: 8 }}>
      {row?.verified_at ? (
        <div className="row-gap">
          <p className="ok" style={{ margin: 0 }}>{t("phoneLink.linked", { phone: row.phone })}</p>
          <button className="button-like" disabled={busy} onClick={() => step({ action: "unlink" })}>{t("phoneLink.remove")}</button>
          {sessionOpen && <p className="ok" role="status" style={{ margin: 0, flexBasis: "100%", fontSize: 13 }}>{t("phoneLink.sessionOpen", { time: new Date(row.session_until!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })}</p>}
        </div>
      ) : row ? (
        <>
          <label className="field-label" htmlFor={codeId}>{t("phoneLink.codeLabel", { phone: row.phone })}</label>
          <div className="row-gap">
            <input id={codeId} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder={t("phoneLink.codePlaceholder")} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} style={{ maxWidth: 140, marginBottom: 0 }} />
            <button className="button-like" disabled={busy || code.length !== 6} onClick={() => step({ action: "verify", code })}>{t("phoneLink.confirm")}</button>
            <button className="button-like" disabled={busy} onClick={() => step({ action: "unlink" })}>{t("phoneLink.startOver")}</button>
          </div>
        </>
      ) : (
        <>
          <label className="field-label" htmlFor={phoneId}>{t("phoneLink.numberLabel")}</label>
          <input id={phoneId} type="tel" inputMode="tel" autoComplete="tel" placeholder="(435) 555-0100" value={phone}
            onChange={(e) => setPhone(e.target.value)} style={{ maxWidth: 220 }} />
          {/* The person's own tick, never pre-ticked: it is the record that they agreed to be texted. */}
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, margin: "8px 0" }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ width: "auto", marginTop: 2 }} />
            <span>{t("phoneLink.consent")}</span>
          </label>
          {/* Outside the label, so opening one does not tick the box. Plain
              files, not app screens: a reviewer with no login must reach them. */}
          <p style={{ fontSize: 13, margin: "0 0 8px" }}>
            <a href={`${import.meta.env.BASE_URL}privacy.html`} target="_blank" rel="noreferrer">{t("phoneLink.privacy")}</a>
            {" · "}
            <a href={`${import.meta.env.BASE_URL}sms-terms.html`} target="_blank" rel="noreferrer">{t("phoneLink.terms")}</a>
          </p>
          <button className="button-like" disabled={busy || !consent || phone.replace(/\D/g, "").length < 10}
            onClick={() => step({ action: "start", phone, consent })}>{t("phoneLink.sendCode")}</button>
        </>
      )}
      {reason && <p className="error" role="alert" style={{ fontSize: 13 }}>{t(`phoneLink.reason.${reason}`)}</p>}
    </div>
  );
}
