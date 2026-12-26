import { detectIsIos, detectIsStandalone } from "../pwa/installCore";

const seenKey = "forge.ios-mic-tip.v1";
export const micGuideEvent = "forge:mic-guide";
type Action = "dismiss" | "offer" | "open";

export function micGuideMode() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  const ua = navigator.userAgent ?? "";
  if (!detectIsIos(ua, navigator.maxTouchPoints)) return null;
  if (detectIsStandalone()) return "home";
  return /Safari\//.test(ua) && /Version\//.test(ua) && !/(CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo)\//.test(ua)
    ? "safari" : null;
}

export function showMicGuide(action: Action) {
  window.dispatchEvent(new CustomEvent(micGuideEvent, { detail: action }));
}

export function rememberMicGuide() {
  try { localStorage.setItem(seenKey, "1"); } catch { /* Private storage may be unavailable. */ }
}

// Safari exposes a permission state, not an event for its system prompt.
// Start the query on the mic tap, without delaying getUserMedia or observing
// later changes to the live PermissionStatus object. Unknown means stay quiet.
export function watchMicPermission() {
  if (!micGuideMode()) return;
  showMicGuide("dismiss");
  let state: PermissionState | undefined;
  try {
    if (localStorage.getItem(seenKey) === "1" || !navigator.permissions?.query) return;
    void navigator.permissions.query({ name: "microphone" as PermissionName })
      .then(status => { state = status.state; })
      .catch(() => {});
  } catch { return; }
  return () => {
    if (document.visibilityState === "hidden") return;
    try {
      const prior = localStorage.getItem(seenKey);
      if (prior === "1") return;
      if (state !== "prompt") {
        if (prior === "once") localStorage.removeItem(seenKey);
        return;
      }
      if (prior !== "once") { localStorage.setItem(seenKey, "once"); return; }
      showMicGuide("offer");
    } catch { /* A storage failure must never interfere with a recording. */ }
  };
}
