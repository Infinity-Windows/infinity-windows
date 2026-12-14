// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { micGuideEvent, micGuideMode, rememberMicGuide, watchMicPermission } from "./micGuide";

const safari = "iPhone Version/26.0 Mobile/15E148 Safari/604.1";
const offer = vi.fn();
function onAction(event: Event) {
  if ((event as CustomEvent).detail === "offer") offer();
}
function setDevice(query: () => Promise<unknown>, userAgent = safari) {
  vi.stubGlobal("navigator", { userAgent, permissions: { query } });
  window.addEventListener(micGuideEvent, onAction);
}
afterEach(() => {
  window.removeEventListener(micGuideEvent, onAction);
  localStorage.clear();
  offer.mockClear();
  vi.unstubAllGlobals();
});
async function record() {
  const done = watchMicPermission();
  await Promise.resolve();
  done?.();
}

it("offers help only after two possible prompts and stays quiet once seen", async () => {
  const query = vi.fn(async () => ({ state: "prompt" }));
  setDevice(query);
  await record();
  expect(offer).not.toHaveBeenCalled();
  await record();
  expect(offer).toHaveBeenCalledOnce();
  rememberMicGuide();
  await record();
  expect(query).toHaveBeenCalledTimes(2);
});

it.each(["granted", "denied", "unknown"])("does not equate %s with an actual prompt", async state => {
  const query = vi.fn(async () => ({ state: "prompt" }));
  setDevice(query);
  await record();
  if (state === "unknown") query.mockRejectedValueOnce(new TypeError());
  else query.mockResolvedValueOnce({ state });
  await record();
  await record();
  expect(offer).not.toHaveBeenCalled();
});

it("does not show a tip for a cancelled clip or wait on an unsupported API", async () => {
  setDevice(async () => ({ state: "prompt" }));
  watchMicPermission();
  await record();
  setDevice(() => { throw new TypeError(); });
  await record();
  expect(offer).not.toHaveBeenCalled();
});

it.each(["Android Chrome/124 Safari/604.1", "iPhone CriOS/120 Safari/604.1", "Macintosh Version/26 Safari/604.1"])(
  "skips other browsers without querying the mic on %s", userAgent => {
    const query = vi.fn();
    setDevice(query, userAgent);
    expect(micGuideMode()).toBeNull();
    expect(watchMicPermission()).toBeUndefined();
    expect(query).not.toHaveBeenCalled();
  },
);
