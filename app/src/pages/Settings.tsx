import { AppUpdates } from "../components/updates/AppUpdates";
import { lazy, Suspense, useState } from "react";
import { DisplayModePicker } from "../components/DisplayModePicker";
import { BackChip } from "../components/BackChip";
import { Link } from "react-router-dom";
import { BuildIdentityCard } from "../components/BuildIdentityCard";
import { PermissionsSettings } from "../components/permissions/PermissionsSettings";
import { micGuideMode, showMicGuide } from "../lib/permissions/micGuide";
import { PhoneLinkCard } from "../components/PhoneLinkCard";
import { PinSetter } from "../components/PinGate";
import { SkeletonCard } from "../components/ui/States";

// Release 1's design switch and the owner's two release controls. Lazy: this
// page is in the classic shell every phone downloads first, and the shell's
// budget (scripts/check-bundle-budget.mjs) has no room for a card most
// mornings never open. It lands in its own small chunk, precached with the rest.
const DesignSettings = lazy(() =>
  import("../components/design/DesignSettings").then((m) => ({ default: m.DesignSettings })),
);
const WorkConfigurationSettings = lazy(() =>
  import("../components/workConfiguration/WorkConfigurationSettings").then((m) => ({ default: m.WorkConfigurationSettings })),
);
// Monthly core-value reviews (20261106000000) — same lazy-chunk reasoning as
// DesignSettings: most mornings nobody opens this card, so it should not cost
// the Settings chunk anything until it renders. Importing it registers
// lib/i18n/valuesCatalog.ts's strings into the live catalog as a side effect.
const MyValuesSettingsCard = lazy(() =>
  import("../components/values/MyValuesSettingsCard").then((m) => ({ default: m.MyValuesSettingsCard })),
);
import { playSuccessTone, setSoundsEnabled, soundsEnabled } from "../lib/sound";
import { useLanguage, useT } from "../lib/i18n";
import type { Lang } from "../lib/i18n";

type ThemeChoice = "system" | "light" | "dark";

function readTheme(): ThemeChoice {
  try {
    const t = localStorage.getItem("infinity.theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

/** Applies the choice instantly and keeps the browser chrome color honest. */
function applyTheme(t: ThemeChoice) {
  try {
    if (t === "system") {
      localStorage.removeItem("infinity.theme");
      delete document.documentElement.dataset.theme;
    } else {
      localStorage.setItem("infinity.theme", t);
      document.documentElement.dataset.theme = t;
    }
    const dark =
      t === "dark" ||
      (t === "system" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", dark ? "#1a1512" : "#f6f1ea");
  } catch {
    // Storage can be blocked; the choice just won't survive a reload.
  }
}

/** Settings hub. For now it hosts the Notifications & location controls (p1-10). */
export function Settings() {
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  const [sounds, setSounds] = useState<boolean>(soundsEnabled);
  const { lang, setLang } = useLanguage();
  const t = useT();

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="home-greeting">{t("settings.pageTitle")}</p>
          <h1>{t("settings.pageTitle")}</h1>
        </div>
        <BackChip label={t("settings.back")} />
      </header>

      {/* Release 1 (K-X2): the person's own front door, first — it is the
          reason most people open Settings during the rollout — plus the
          owner's release switches, which the component shows only to owners. */}
      <Suspense fallback={<SkeletonCard height={120} />}>
        <DesignSettings />
      </Suspense>
      <Suspense fallback={<SkeletonCard height={120} />}>
        <WorkConfigurationSettings />
      </Suspense>

      <section className="detail-card" style={{ marginBottom: 12 }}>
        <DisplayModePicker />
        <p className="muted">{t("display.help")}</p>
      </section>

      <section className="detail-card" style={{ marginBottom: 12 }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t("settings.language.heading")}</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          {t("settings.language.help")}
        </p>
        <div className="row-gap">
          {(["en", "es"] as const).map((l: Lang) => (
            <button
              key={l}
              className={lang === l ? "button-like active-pill" : "button-like"}
              // Takes effect immediately: setLang flips the whole app's language
              // and persists it to the profile in the same tap.
              onClick={() => setLang(l)}
            >
              {l === "en" ? t("picker.english") : t("picker.spanish")}
            </button>
          ))}
        </div>
      </section>

      {/* Your own PIN, for every role (2026-09-25). No role check on purpose:
          it sat on the supervisor-only Roster, so installers and foremen could
          not set one. It always acts for the real signed-in login, never a
          role being previewed (PinSetter reads signedInUserId). */}
      <section className="detail-card" style={{ marginBottom: 12 }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t("pin.setter.heading")}</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          {t("pin.setter.help")}
        </p>
        <PinSetter />
      </section>

      {/* Your own phone number for texting Forge (R2). Every role, like the PIN. */}
      <section className="detail-card" style={{ marginBottom: 12 }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t("phoneLink.heading")}</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          {t("phoneLink.help")}
        </p>
        <PhoneLinkCard />
      </section>

      <section className="detail-card" style={{ marginBottom: 12 }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t("settings.appearance.heading")}</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          {t("settings.appearance.help")}
        </p>
        <div className="row-gap">
          {(["system", "light", "dark"] as const).map((choice) => (
            <button
              key={choice}
              className={theme === choice ? "button-like active-pill" : "button-like"}
              onClick={() => {
                setTheme(choice);
                applyTheme(choice);
              }}
            >
              {choice === "system"
                ? t("settings.appearance.system")
                : choice === "light"
                  ? t("settings.appearance.light")
                  : t("settings.appearance.dark")}
            </button>
          ))}
        </div>
      </section>

      <section className="detail-card" style={{ marginBottom: 12 }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t("settings.sounds.heading")}</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
          {t("settings.sounds.help")}
        </p>
        <button
          className={sounds ? "button-like active-pill" : "button-like"}
          onClick={() => {
            const next = !sounds;
            setSounds(next);
            setSoundsEnabled(next);
            // The click that turns it on IS the user gesture the browser
            // wants before it will play anything — the same tap doubles as
            // proof the phone's audio actually works.
            if (next) playSuccessTone();
          }}
        >
          {sounds ? t("settings.sounds.on") : t("settings.sounds.off")}
        </button>
      </section>

      <Suspense fallback={<SkeletonCard height={100} />}>
        <MyValuesSettingsCard />
      </Suspense>

      <PermissionsSettings />
      {micGuideMode() && (
        <button type="button" className="button-like mic-help-link" onClick={() => showMicGuide("open")}>
          {lang === "es" ? "Ayuda con el micrófono del iPhone" : "iPhone microphone help"}
        </button>
      )}
      <section className="detail-card" style={{ marginBottom: 12 }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t("settings.diagnostics.heading")}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{t("settings.diagnostics.help")}</p>
        <Link to="/diagnostics" className="action-btn" data-testid="open-diagnostics">
          {t("settings.diagnostics.open")}
        </Link>
      </section>
      <AppUpdates history />
      <BuildIdentityCard />
    </div>
  );
}
