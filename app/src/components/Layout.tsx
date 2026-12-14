import { AppUpdates } from "./updates/AppUpdates";
import { SteelHeader, SteelBrand } from "./steel/SteelHeader";
import "./steel/steel.css";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  CalendarDays,
  Camera,
  Clock as ClockIcon,
  Coffee,
  Hammer,
  LayoutGrid,
  Mic,
  Menu as MenuIcon,
  Plus,
  ScanLine,
  Sparkles,
  MicOff,
  Radio,
  Square,
  ArrowUp,
  MessageCircle,
  X,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { getMyProfile, getRealProfile, listMyOpeningsAllJobs, listProfiles } from "../lib/install/api";
import { openingReadiness } from "../lib/install/fit";
import { ROLE_LABELS, type CrewRole } from "../lib/install/types";
import { CoreValuesStrip } from "./CoreValuesStrip";
import { bottomBarForRole, menuForRole, roleRank, type MenuAction } from "../lib/nav";
import { useClock } from "../lib/clockContext";
import { useDesign } from "../lib/design/context";
import { useDisplayMode } from "../lib/displayMode";
import { useT } from "../lib/i18n";
import { formatClock } from "../lib/timeclock";
import { shiftGuard } from "../lib/shiftGuard";
import { effectiveRole, previewableRoles, useViewAsRole } from "../lib/viewAsRoleContext";
import { useRealtimeMyOpenings } from "../lib/useRealtimeOpenings";
import { signOutOnRequest } from "../lib/signOut";
import { ToastHost } from "./ToastHost";
import { MicGuide } from "./permissions/MicGuide";
import { UndoToast } from "./UndoToast";
import { InfinityLogo } from "./brand/InfinityLogo";
import { AppMenu } from "./nav/AppMenu";
import { AppMenuDrawer } from "./nav/AppMenuDrawer";
import { CaptureSheet } from "./nav/CaptureSheet";
import { DailyLogNudge } from "./dailyLogs/DailyLogNudge";
import { GlobalAskFab } from "./nav/GlobalAskFab";
import { setAskPage } from "../lib/knowledge";
import type { QuickNote, QuickVoiceControls, QuickVoiceState } from "../pages/AskInfinity";
import { ScanFab } from "./nav/ScanFab";
import { FeatureTip } from "./assistant/FeatureTip";
import { SyncStatusPill } from "./offline/SyncStatusPill";
import { OnboardingWizard } from "./permissions/OnboardingWizard";
import type { LiveAskShellControls, LiveAskShellState } from "../pages/AskInfinity";
import { canContinueLive, liveStatusLine, liveText } from "../lib/liveAskPilot";
import { navigationHref, navigationLabel } from "../../../supabase/functions/_shared/askNavigation";
import { askClockLabel, askClockPick } from "../lib/askClockHandoff";
import { openClockGlobally } from "../lib/clockContext";
import { useLanguage } from "../lib/i18n";
import {
  closeOnboardingWizard,
  getWizardOpen,
  maybeAutoOpenWizard,
  subscribeWizard,
} from "../lib/permissions/wizardBus";

/** Icons for the registry-driven bottom-bar link tabs (see `bottomBarForRole`). */
const TAB_ICONS: Record<string, ReactNode> = {
  today: <Hammer size={20} />,
  // Release 1's bar: Work keeps the hammer, Schedule gets the calendar.
  work: <Hammer size={20} />,
  schedule: <CalendarDays size={20} />,
  scan: <ScanLine size={20} />,
  ask: <Sparkles size={20} />,
  jobs: <LayoutGrid size={20} />,
  photos: <Camera size={20} />,
};
const BlurbActions = lazy(() => import("./ask/ClockButtons").then((m) => ({ default: m.BlurbActions })));
const PersistentAskInfinity = lazy(() => import("../pages/AskInfinity").then((m) => ({ default: m.AskInfinity })));
const idleLiveAsk: LiveAskShellState = { status: "idle", saving: false, needsClock: false, clockHandoff: null, muted: false, expiring: false, navigation: null };

/**
 * Infinity Windows app shell — reskinned to the "Horizon Windows Hub" visual
 * system. Desktop (>=860px) shows the grouped left sidebar; phone shows a fixed
 * bottom bar (Menu / Jobs / Capture(+) / Clock / Photos) where "Menu" opens the
 * full grouped slide-out drawer and the center Capture is an overhanging coral
 * FAB. The menu content + role gating flow from the shared NAV registry.
 */
export function Layout() {
  const t = useT();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ["myProfile"], queryFn: getMyProfile });
  const realMe = useQuery({ queryKey: ["myRealProfile"], queryFn: getRealProfile });
  const view = useViewAsRole();
  const role = effectiveRole(me.data?.role, view);
  const isInstaller = roleRank(role) === 0;
  // Release 1 (K-X2): which front door this person chose. The classic bar and
  // menus are untouched when it is "classic"; "new" swaps in K1.1's bar.
  const { design } = useDesign();
  const isNewDesign = design === "new";
  const { layout } = useDisplayMode();
  const location = useLocation();
  const navigate = useNavigate();
  const es = useLanguage().lang === "es";
  const isAsk = location.pathname === "/ask";
  const [askMounted, setAskMounted] = useState(isAsk);
  const [liveAsk, setLiveAsk] = useState<LiveAskShellState>(idleLiveAsk);
  const showLiveMini = !isAsk && realMe.data?.role === "owner" && liveAsk.status !== "idle" && !(liveAsk.status === "ended" && liveAsk.detail === "user");
  const liveControls = useRef<LiveAskShellControls | null>(null);
  useEffect(() => { if (isAsk) setAskMounted(true); }, [isAsk]);
  // Forge AI from any page (R2), two ways in. The chat button opens Ask OVER
  // the page as a panel. The mic button takes a spoken command at once with
  // the panel still shut, so the page stays in view: the button itself shows
  // the recording and the wait, and the panel opens when there is an answer
  // to read (or the recording went wrong). Both are the same always-mounted
  // Ask, so the conversation is the one on the Ask screen. The page the
  // person was on rides with each request.
  const [askPopup, setAskPopup] = useState(false), [listen, setListen] = useState(0);
  // Ask working with its panel shut: the mic was pressed and nothing is ready to read yet.
  const [quiet, setQuiet] = useState(false);
  const [quickVoice, setQuickVoice] = useState<QuickVoiceState>({ voice: "idle", seconds: 0, thinking: false });
  const quickControls = useRef<QuickVoiceControls | null>(null);
  const askShown = isAsk || askPopup;
  const notePage = useCallback(() => {
    setAskPage({ path: location.pathname, title: document.querySelector("main h1")?.textContent ?? document.title });
    setAskMounted(true);
  }, [location.pathname]);
  const openChat = useCallback(() => { notePage(); setQuiet(false); setAskPopup(true); setBlurbRef.current?.(null); }, [notePage]);
  const speak = useCallback(() => { spoke.current = false; notePage(); setQuiet(true); setListen((n) => n + 1); }, [notePage]);
  const setBlurbRef = useRef<((note: null) => void) | null>(null);
  const cancelSpeak = useCallback(() => { quickControls.current?.cancel(); setQuiet(false); }, []);
  // Kept in refs as well, so the answer's arrival reads them as they are now.
  const quietNow = useRef(false), voiceNow = useRef<QuickVoiceState["voice"]>("idle");
  quietNow.current = quiet;
  // True once this press's recording has actually begun: until then nothing
  // Ask shows can be an answer to it.
  const spoke = useRef(false);
  // New design on a phone: the assistant lives in the bar, not in floating buttons.
  const barAssistant = isNewDesign && layout === "phone";
  const barNow = useRef(false);
  barNow.current = barAssistant;
  // Hold to talk, release to send. A release that comes before the recorder
  // has started is too short to be a message: it is dropped, with a hint.
  const releasedEarly = useRef(false);
  const [blurb, setBlurb] = useState<QuickNote | null>(null);
  setBlurbRef.current = setBlurb;
  const onQuickVoice = useCallback((next: QuickVoiceState) => {
    voiceNow.current = next.voice;
    if (next.voice !== "idle") spoke.current = true;
    if (next.voice === "recording" && releasedEarly.current) {
      releasedEarly.current = false;
      quickControls.current?.cancel(); setQuiet(false);
      setBlurb({ text: t("nav.assistant.tooShort") });
    }
    setQuickVoice(next);
  }, [t]);
  const [holdAway, setHoldAway] = useState(false);
  const holdStart = useCallback(() => { releasedEarly.current = false; setBlurb(null); speak(); }, [speak]);
  const holdEnd = useCallback((cancelled: boolean) => {
    if (cancelled) { cancelSpeak(); return; }
    if (voiceNow.current === "recording") quickControls.current?.send();
    else releasedEarly.current = true;
  }, [cancelSpeak]);
  // The reply blurb steps aside by itself; the conversation keeps it.
  useEffect(() => {
    // One that still needs a tap (sign today's talk) stays until it is dismissed.
    if (!blurb || blurb.buttons?.some((b) => b.action === "clock_in" && b.project)) return;
    const id = window.setTimeout(() => setBlurb(null), 14000);
    return () => window.clearTimeout(id);
  }, [blurb]);
  // Not while the person is still speaking: an old conversation coming back
  // as Ask loads is not an answer to what they are saying.
  const needsPanel = useCallback((note?: QuickNote) => {
    if (!quietNow.current || !spoke.current || voiceNow.current === "starting" || voiceNow.current === "recording") return;
    setQuiet(false);
    // In the bar the answer shows as a blurb over the button, and the page
    // stays in view; a tap on the blurb opens the chat.
    if (barNow.current && note?.text) setBlurb(note); else setAskPopup(true);
  }, []);
  const closeVoice = useCallback(() => { setAskPopup(false); setAskPage(null); }, []);
  // Moving to another page shuts the panel; a spoken command already on its
  // way carries on, and its answer opens the panel on the new page.
  useEffect(() => { closeVoice(); }, [location.pathname, closeVoice]);
  const quickBusy = quiet && (quickVoice.voice !== "idle" || quickVoice.thinking);
  const onLiveState = useCallback((next: LiveAskShellState) => {
    setLiveAsk((old) => Object.keys(next).every((key) =>
      old[key as keyof LiveAskShellState] === next[key as keyof LiveAskShellState]) ? old : next);
  }, []);
  const registerLiveControls = useCallback((controls: LiveAskShellControls | null) => {
    liveControls.current = controls;
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);

  // Only the on-screen keyboard needs a visual-viewport correction. Safari's
  // browser chrome also changes visualViewport while a page scrolls; applying
  // that difference to the fixed tab bar lifted it into the middle of photos
  // and Ask, leaving scrollable content underneath. With no editable focused,
  // CSS bottom: 0 is the stable phone edge.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focused = document.activeElement;
        const editing = focused instanceof HTMLElement &&
          (focused.matches("input, textarea") || focused.isContentEditable);
        // Pinch zoom also shrinks visualViewport. That must never masquerade
        // as a keyboard and move navigation over the page.
        const keyboardOpen = editing && viewport.scale <= 1.05 &&
          window.innerHeight - viewport.height > 120;
        const inset = keyboardOpen
          ? Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height)
          : 0;
        document.documentElement.style.setProperty("--visual-bottom-inset", `${Math.round(inset)}px`);
      });
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      document.documentElement.style.removeProperty("--visual-bottom-inset");
    };
  }, []);

  // First-run permissions onboarding: auto-open once when warranted; also
  // re-openable from Settings via the shared wizard bus.
  const wizardOpen = useSyncExternalStore(subscribeWizard, getWizardOpen, getWizardOpen);
  useEffect(() => {
    void maybeAutoOpenWizard();
  }, []);

  const clock = useClock();
  const shift = clock.shift;
  const onBreak = Boolean(shift?.break_started_at);
  const [clockNow, setClockNow] = useState(Date.now());
  useEffect(() => {
    if (!shift) return;
    // Named `tick`, not `t`: `t` is the translator now and a shadow here would
    // read as one at a glance.
    const tick = setInterval(() => setClockNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [shift?.id]);
  // Past the believable maximum the nav tab stops showing a running total and
  // says what it actually needs, so a runaway shift reads as a job to do rather
  // than a number to trust.
  const clockGuard = shift ? shiftGuard(shift, clockNow) : null;
  const clockLabel = clock.verification?.recoveryRequired
    ? t("clockBadge.check")
    : clock.verification?.status === "saved" ? t("clockBadge.saved") : !shift
    ? "Clock"
    : clockGuard!.workedSeconds == null
      ? "Finish time?"
      : formatClock(clockGuard!.workedSeconds);

  useRealtimeMyOpenings(isInstaller ? me.data?.id : undefined);
  // The badge means what it says (grilled Q5): TRULY ready windows — the
  // "how much can I actually do right now" number — not merely assigned.
  const openCount = useQuery({
    queryKey: ["myReadyCount", me.data?.id],
    queryFn: async () => {
      const rows = await listMyOpeningsAllJobs(me.data!.id);
      return rows.filter(
        (o) => o.status !== "installed" && openingReadiness(o).status === "ready",
      ).length;
    },
    enabled: Boolean(me.data?.id) && isInstaller,
  });
  const readyBadge = isInstaller ? openCount.data ?? 0 : 0;

  // Close overlays whenever the route changes.
  useEffect(() => {
    setMenuOpen(false);
    setCaptureOpen(false);
  }, [location.pathname]);

  const applyPreview = (nextRole: CrewRole | null) => {
    view.setPreviewRole(nextRole);
    view.setPreviewPerson(null);
    navigate("/");
  };
  // Owner-only person preview: every "my …" query keys off getMyProfile, so
  // switching person must drop the whole query cache and start clean.
  const crew = useQuery({
    queryKey: ["profiles"],
    queryFn: listProfiles,
    enabled: view.canPreviewPerson,
  });
  const testInstallers = useQuery({
    queryKey: ["viewAsTestInstallers", realMe.data?.id],
    enabled: view.canPreviewPerson,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id,display_name,role")
        .eq("is_test", true).eq("role", "installer").is("retired_at", null)
        .is("access_revoked_at", null).order("display_name");
      if (error) throw error;
      return data as { id: string; display_name: string; role: "installer" }[];
    },
  });
  const previewPeople = [...new Map([
    ...(crew.data ?? []).filter(person => person.active),
    ...(testInstallers.data ?? []),
  ].filter(person => person.id !== realMe.data?.id).map(person => [person.id, person])).values()];
  const applyPersonPreview = (personId: string) => {
    if (!personId) {
      view.setPreviewPerson(null);
    } else {
      const p = previewPeople.find((c) => c.id === personId);
      if (!p) return;
      view.setPreviewPerson({ id: p.id, name: p.display_name, role: p.role });
    }
    void queryClient.invalidateQueries();
    navigate("/");
  };

  const handleSignOut = async () => {
    await signOutOnRequest();
  };

  // Wave Z: the money grants come off the REAL profile and are dropped while
  // previewing another role, so the drawer a preview draws is the one that
  // role really gets — same rule useEffectiveRole applies to the route guard.
  const sections = menuForRole(
    role,
    role === realMe.data?.role
      ? { costs: realMe.data?.can_see_costs === true, pay: realMe.data?.can_see_pay === true }
      : {},
    design,
  ).map((section) => ({
    ...section,
    // Rows with a catalog key read in the person's language (lib/nav.ts).
    items: section.items.map((item) => (item.labelKey ? { ...item, label: t(item.labelKey) } : item)),
  }));
  const isActionActive = (action: MenuAction) => (action === "open-clock" ? clock.isOpen : false);
  const onMenuAction = (action: MenuAction) => {
    if (action === "open-clock") {
      setMenuOpen(false);
      setCaptureOpen(false);
      clock.openClock();
    }
  };

  const openMenu = () => {
    setCaptureOpen(false);
    setMenuOpen((o) => !o);
  };
  const openCapture = () => {
    setMenuOpen(false);
    setCaptureOpen((o) => !o);
  };
  const openClockSheet = () => {
    setMenuOpen(false);
    setCaptureOpen(false);
    clock.openClock();
  };

  if (me.isLoading) {
    return (
      <div className="app-shell">
        <ToastHost />
        <UndoToast />
        <div className="app-frame">
          <aside className="app-rail" aria-label="Primary">
            <span className="rail-brand" aria-label="Forge Windows home">
              <InfinityLogo variant="full" size={22} />
            </span>
          </aside>
          <main className="app-main">
            <CoreValuesStrip pathname={location.pathname} />
            <Outlet />
          </main>
        </div>
        <nav className="tabbar" aria-label="Main" aria-busy="true" />
      </div>
    );
  }

  const previewingPerson = view.canPreviewPerson ? view.previewPerson : null;
  // `role` (above) already went through effectiveRole's clamp, so this is
  // true only for a preview that actually took effect — not for a stale or
  // forged previewRole above the real user's rank, which `role` fell back
  // past (the view-as ceiling, 2026-09-01). Person preview wins the render
  // when both are somehow set, so it's excluded here.
  const previewing =
    !previewingPerson && view.canPreview && view.previewRole != null && role === view.previewRole;

  const clockTab = (
    <button
      key="clock"
      type="button"
      className={`tab${shift ? " clock-on" : ""}`}
      aria-label={onBreak ? "On break — open time tracking" : shift ? "On the clock" : "Clock in"}
      onClick={openClockSheet}
    >
      <span className="tab-icon">
        {shift ? (
          <span className="clock-tab-live">
            {onBreak ? <Coffee size={20} /> : <ClockIcon size={20} />}
            <span className={onBreak ? "clock-nav-dot break" : "clock-nav-dot work"} />
          </span>
        ) : (
          <ClockIcon size={20} />
        )}
      </span>
      <span className={`tab-label${shift ? " nav-clock-time" : ""}`}>{clockLabel}</span>
    </button>
  );

  const viewAsPicker = view.canPreview ? (
    <div className="view-as-picker">
      <p className="view-as-title">View as role (preview)</p>
      <div className="view-as-options">
        {previewableRoles(realMe.data?.role).map((r) => {
          // Only trust view.previewRole for the active chip when it's a
          // legitimate (non-clamped) preview — a stale/forged value above
          // rank never lights up a chip that isn't even offered.
          const active = (previewing ? view.previewRole : realMe.data?.role) === r;
          return (
            <button
              key={r}
              type="button"
              className={active ? "view-as-chip active" : "view-as-chip"}
              aria-pressed={active}
              onClick={() => applyPreview(r === realMe.data?.role ? null : r)}
            >
              {ROLE_LABELS[r]}
            </button>
          );
        })}
      </div>
      {view.canPreviewPerson && (
        <select
          className="view-as-person"
          aria-label="View as a specific person"
          value={view.previewPerson?.id ?? ""}
          onChange={(e) => applyPersonPreview(e.target.value)}
        >
          <option value="">— view as a person —</option>
          {previewPeople.map((c) => (
              <option key={c.id} value={c.id}>
                {c.display_name} ({c.role})
              </option>
            ))}
        </select>
      )}
      {(view.previewRole || view.previewPerson) && (
        <button
          type="button"
          className="view-as-reset"
          onClick={() => {
            view.setPreviewPerson(null);
            applyPreview(null);
            void queryClient.invalidateQueries();
          }}
        >
          Reset to my view
        </button>
      )}
    </div>
  ) : null;

  return (
    <div className="app-shell">
      <ToastHost />
      <UndoToast />
      <MicGuide es={es} />
      <div className="app-frame">
        <aside className="app-rail" aria-label="Primary">
          {isNewDesign ? <SteelBrand /> : <Link to="/" className="rail-brand" aria-label="Forge Windows home">
            <InfinityLogo variant="full" size={22} />
          </Link>}
          {/* Desktop's only door to Capture. The bottom bar — and with it the
              centre (+) FAB — is display:none from 860px up, so without this
              the button the owner asked to be "on every tab and view" simply
              did not exist on a laptop. Primary weight, directly under the
              brand and above the menu, because it is an action and the rows
              below it are destinations. Whenever the rail is hidden (a small
              screen, or the phone layout) the bottom bar's FAB is showing
              instead, so there is exactly one Capture on screen. */}
          <button
            type="button"
            className={`rail-capture${captureOpen ? " open" : ""}`}
            aria-label={t("capture.a11y.open")}
            aria-expanded={captureOpen}
            onClick={openCapture}
          >
            <Plus size={18} aria-hidden />
            <span>{t("capture.tab")}</span>
          </button>
          <div className="rail-sync">
            <SyncStatusPill />
          </div>
          <nav className="rail-scroll" aria-label="Sections">
            <AppMenu
              sections={sections}
              onAction={onMenuAction}
              isActionActive={isActionActive}
              onSignOut={handleSignOut}
            />
          </nav>
          {viewAsPicker && <div className="rail-viewas">{viewAsPicker}</div>}
        </aside>

        <main className="app-main">
          {/* S6: My Work mounts its own copy at the bottom of the page, held
              on one line while a shift is open — skip the ordinary
              top-mounted one only there, only for the installer's own
              landing. Home and Heartbeat (and "/my-work" for anyone else)
              are untouched. */}
          <CoreValuesStrip
            pathname={location.pathname}
            // Release 1: the new design's Work screen has one stated job and
            // carries no strip (K-X3, no fat), for every role.
            hidden={(isInstaller || isNewDesign) && location.pathname === "/"}
          />
          {/* Phones only (hidden from 860px up, where the rail carries it).
              In the page flow rather than floating over it, so it can never
              land on top of a job title. In the new design (K1.1) the same
              row carries the "Clocked in 7:02" badge on the left — the door
              to break / clock out from any screen now that the bar has no
              Clock tab. */}
          {isNewDesign ? <SteelHeader /> :
            <div className="sync-strip"><SyncStatusPill /></div>}
          {previewingPerson ? (
            <div className="view-as-banner" role="status">
              <span>
                Viewing as <strong>{previewingPerson.name}</strong> (their data) —
                anything you tap still acts as <strong>you</strong>
              </span>
              <button
                type="button"
                className="view-as-reset"
                onClick={() => applyPersonPreview("")}
              >
                Reset
              </button>
            </div>
          ) : previewing ? (
            <div className="view-as-banner" role="status">
              <span>
                Viewing as{" "}
                <strong>{ROLE_LABELS[view.previewRole as CrewRole] ?? view.previewRole}</strong>{" "}
                (your data)
              </span>
              <button type="button" className="view-as-reset" onClick={() => applyPreview(null)}>
                Reset
              </button>
            </div>
          ) : null}
          <AppUpdates />
          {(askMounted || isAsk) && <div hidden={!askShown} aria-hidden={!askShown} className={(askPopup || quiet) && !isAsk ? "persistent-ask ask-popup" : "persistent-ask"}>
            <Suspense fallback={askShown ? <p>Opening Ask Infinity…</p> : null}>
              <PersistentAskInfinity active={askShown || quiet} onLiveState={onLiveState} registerLiveControls={registerLiveControls} popup={(askPopup || quiet) && !isAsk} onClosePopup={closeVoice} listen={listen}
                onQuickVoice={onQuickVoice} quickVoiceControls={quickControls} onNeedsPanel={needsPanel} panelOpen={askShown} />
            </Suspense>
          </div>}
          <Outlet />
        </main>
      </div>

      {/* K1.1: the floating Ask button goes on phones in the new design —
          Ask is a bar tab there, and a second door stacked over it was fat.
          It stays on the desktop layout, whose rail has no bar, and on the
          classic design everywhere. */}
      {!showLiveMini && !isNewDesign && <GlobalAskFab />}
      {/* On every page and every layout, phones included: speaking is the
          point of it there. Hidden while Ask itself is on screen, which has
          its own microphone. */}
      {!showLiveMini && !askShown && <div className={barAssistant ? "voice-dock is-centered" : "voice-dock"}>
        {!quickBusy && !isNewDesign && <button type="button" className="chat-fab" onClick={openChat} aria-label={es ? "Abrir el chat de Forge AI" : "Open Forge AI chat"}><MessageCircle size={18} aria-hidden="true" /></button>}
        {barAssistant ? (quiet && (quickVoice.voice === "starting" || quickVoice.voice === "recording")
          ? <p className={`assistant-hint${holdAway ? " is-cancel" : ""}`} role="status">
            <span className="voice-pill-dot" aria-hidden="true" />
            <span className="voice-pill-time">{Math.floor(quickVoice.seconds / 60)}:{String(quickVoice.seconds % 60).padStart(2, "0")}</span>
            {holdAway ? t("nav.assistant.cancel") : <>{t("nav.assistant.release")} <small>· {t("nav.assistant.slide")}</small></>}
          </p>
          : blurb && !quickBusy ? <div className="assistant-blurb" role="status">
            <button type="button" className="assistant-blurb-main" onClick={openChat} aria-label={t("nav.assistant.openChat")}>
              {blurb.said && <span className="assistant-blurb-said">{blurb.said}</span>}
              <span className="assistant-blurb-text">{blurb.text}</span>
              {blurb.saved && <span className="assistant-blurb-saved">{blurb.saved}</span>}
            </button>
            <button type="button" className="assistant-blurb-x" onClick={() => setBlurb(null)} aria-label={t("nav.assistant.dismiss")}><X size={14} aria-hidden="true" /></button>
            {blurb.buttons && blurb.buttons.length > 0 && <div className="assistant-blurb-actions"><Suspense fallback={null}><BlurbActions buttons={blurb.buttons} /></Suspense></div>}
          </div> : null)
        : quiet && (quickVoice.voice === "starting" || quickVoice.voice === "recording") ? <div className="voice-pill">
          <button type="button" className="voice-pill-cancel" onClick={cancelSpeak} aria-label={es ? "Cancelar la grabación" : "Cancel the recording"}><X size={16} aria-hidden="true" /></button>
          <button type="button" className="voice-pill-send" disabled={quickVoice.voice !== "recording"} onClick={() => quickControls.current?.send()}
            aria-label={es ? `Enviar, ${quickVoice.seconds} segundos grabados` : `Send, ${quickVoice.seconds} seconds recorded`}>
            <span className="voice-pill-dot" aria-hidden="true" />
            <span className="voice-pill-time">{Math.floor(quickVoice.seconds / 60)}:{String(quickVoice.seconds % 60).padStart(2, "0")}</span>
            <ArrowUp size={18} strokeWidth={2.6} aria-hidden="true" />
          </button>
        </div> : quickBusy ? <div className="voice-pill is-working" role="status" aria-label={es ? "Forge AI está trabajando" : "Forge AI is working"}><span className="voice-pill-dots" aria-hidden="true" /></div>
          : isNewDesign ? <button type="button" className="ask-ai-fab" onClick={openChat}><Sparkles size={18} aria-hidden="true" /> {t("nav.assistant")}</button>
          : <button type="button" className="voice-fab" onClick={speak} aria-label={es ? "Hablar con Forge AI" : "Talk to Forge AI"}><Mic size={22} aria-hidden="true" /></button>}
      </div>}
      <ScanFab />
      {showLiveMini && (
        <div className={`live-ask-mini${captureOpen ? " capture-open" : ""}`} role="region" aria-label={es ? "Conversación en vivo" : "Live conversation"}>
          <button type="button" className="live-ask-mini-main" onClick={() => navigate("/ask")}>
            <Radio size={18} className={liveAsk.status === "live" || liveAsk.status === "unstable" ? "live-ask-mini-pulse" : ""} aria-hidden="true" />
            <span>{liveAsk.saving ? liveText(es, "saving") : liveAsk.expiring && (liveAsk.status === "live" || liveAsk.status === "unstable") ? liveText(es, "endingSoonShort") : liveStatusLine(es, liveAsk.status, liveAsk.detail)}</span>
          </button>
          {liveAsk.clockHandoff && <button type="button" className="live-ask-mini-action" onClick={() => { setCaptureOpen(false); openClockGlobally(askClockPick(liveAsk.clockHandoff!)); }}>
            {askClockLabel(liveAsk.clockHandoff, es)}
          </button>}
          {liveAsk.navigation && liveAsk.detail !== "account" && <button type="button" className="live-ask-mini-action" onClick={() => { setCaptureOpen(false); navigate(navigationHref(liveAsk.navigation!)); }}>
            {navigationLabel(liveAsk.navigation, es)}
          </button>}
          {canContinueLive(liveAsk.status, liveAsk.detail) && <button type="button" className="live-ask-mini-action" disabled={liveAsk.saving} onClick={() => liveControls.current?.restart()}>
            <Radio size={14} aria-hidden="true" /> {liveText(es, liveAsk.detail === "cap" ? "continue" : "tryAgain")}
          </button>}
          {(liveAsk.status === "starting" || liveAsk.status === "live" || liveAsk.status === "unstable") && <div className="live-ask-mini-controls">
            <button type="button" onClick={() => liveControls.current?.toggleMute()} aria-label={liveAsk.muted ? (es ? "Activar micrófono" : "Unmute microphone") : (es ? "Silenciar micrófono" : "Mute microphone")}>{liveAsk.muted ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />} {liveAsk.muted ? (es ? "Activar" : "Unmute") : (es ? "Silenciar" : "Mute")}</button>
            <button type="button" onClick={() => liveControls.current?.end()} aria-label={es ? "Terminar conversación" : "End conversation"}><Square size={14} aria-hidden="true" /> {es ? "Terminar" : "End"}</button>
          </div>}
        </div>
      )}

      {/* The first-run tip for "/" describes the classic landing ("Tap Clock
          to start your shift"); on the new design's Work screen it would be
          wrong, so it stays off there. */}
      {!menuOpen && !captureOpen && !clock.isOpen && !(isNewDesign && location.pathname === "/") && <FeatureTip />}

      <nav className="tabbar" aria-label="Main">
        {bottomBarForRole(role, design).map((tab) => {
          if (tab.kind === "menu") {
            const menuLabel = tab.i18nKey ? t(tab.i18nKey) : (tab.label ?? "Menu");
            return (
              <TabButton
                key="menu"
                label={menuLabel}
                icon={<MenuIcon size={20} />}
                active={menuOpen}
                onClick={openMenu}
                ariaLabel={tab.i18nKey ? t("nav.more.a11y") : "Open menu"}
                ariaExpanded={menuOpen}
              />
            );
          }
          if (tab.kind === "assistant") {
            const state = quiet && (quickVoice.voice === "starting" || quickVoice.voice === "recording") ? "listening" : quickBusy ? "thinking" : "idle";
            return <AssistantTab key="assistant" state={state} open={askPopup} onTap={askPopup ? closeVoice : openChat} onHold={holdStart} onRelease={holdEnd} onAway={setHoldAway}
              label={t(state === "listening" ? "nav.assistant.listening" : state === "thinking" ? "nav.assistant.thinking" : "nav.assistant.a11y")} />;
          }
          if (tab.kind === "capture" && isNewDesign) {
            return <TabButton key="capture" label={t("capture.tab")} icon={<Plus size={20} />} active={captureOpen} onClick={openCapture}
              ariaLabel={t("capture.a11y.open")} ariaExpanded={captureOpen} />;
          }
          if (tab.kind === "capture") {
            return (
              <div className="tab tab-capture" key="capture">
                <button
                  type="button"
                  className={`capture-fab${captureOpen ? " open" : ""}`}
                  aria-label={t("capture.a11y.open")}
                  aria-expanded={captureOpen}
                  onClick={openCapture}
                >
                  <Plus size={24} className="capture-fab-plus" />
                </button>
                <span className={`tab-label${captureOpen ? " active" : ""}`}>
                  {t("capture.tab")}
                </span>
              </div>
            );
          }
          if (tab.kind === "clock") {
            return clockTab;
          }
          return (
            <TabLink
              key={tab.id}
              label={tab.i18nKey ? t(tab.i18nKey) : tab.label}
              to={tab.to}
              end={tab.end}
              icon={TAB_ICONS[tab.id] ?? <LayoutGrid size={20} />}
              badge={tab.readyBadge ? readyBadge : undefined}
            />
          );
        })}
      </nav>

      {/* `role` is the effective one (view-as included), so an owner previewing
          installer sees the installer's tiles. Every write underneath is still
          keyed to the real signed-in user and gated by RLS. */}
      <CaptureSheet open={captureOpen} onClose={() => setCaptureOpen(false)} role={role} />
      {/* Rides every screen the same way the clock sheet does, for the same
          reason: whoever clocks out is looking at whatever they happened to be
          looking at, and that is where the day's log has to be offered.
          Renders nothing until there is something to ask. */}
      <DailyLogNudge role={role} />
      <AppMenuDrawer
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={isNewDesign ? t("nav.more") : "Menu"}
        sections={sections}
        onNavigate={() => setMenuOpen(false)}
        onAction={onMenuAction}
        isActionActive={isActionActive}
        onSignOut={handleSignOut}
        footer={viewAsPicker}
      />
      <OnboardingWizard open={wizardOpen} onClose={closeOnboardingWizard} />
    </div>
  );
}

/**
 * The assistant, centre of the new design's bar (Matthew, 2026-12-06). A tap
 * opens the chat pane (a second tap closes it); a hold records while the
 * finger is down and the release sends it, unless the finger slid away first. Pointer events only, the same on iPhone and Android: the long-press
 * menu, text selection and scrolling are all switched off on the button, and
 * a press shorter than HOLD_MS is a tap.
 */
const HOLD_MS = 350;
/** How far a finger may drift off the button before the release cancels. */
const AWAY_PX = 70;
function AssistantTab({ state, open, onTap, onHold, onRelease, onAway, label }: {
  state: "idle" | "listening" | "thinking"; open: boolean; onTap: () => void; onHold: () => void;
  onRelease: (cancelled: boolean) => void; onAway: (away: boolean) => void; label: string;
}) {
  const timer = useRef<number | null>(null), holding = useRef(false), away = useRef(false);
  const clear = () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; return true; } return false; };
  useEffect(() => () => { clear(); }, []);
  const isAway = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) > AWAY_PX;
  };
  const end = (cancelled: boolean) => { if (!holding.current) return; holding.current = false; away.current = false; onAway(false); onRelease(cancelled); };
  return (
    <div className="tab tab-assistant">
      <button type="button" className={`assistant-orb is-${state}${open ? " is-open" : ""}`} aria-label={label} aria-expanded={open}
        onPointerDown={(e) => {
          if (e.button !== 0 || state !== "idle") return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          clear();
          timer.current = window.setTimeout(() => { timer.current = null; holding.current = true; onHold(); }, HOLD_MS);
        }}
        onPointerMove={(e) => { if (!holding.current) return; const now = isAway(e); if (now !== away.current) { away.current = now; onAway(now); } }}
        onPointerUp={(e) => { if (clear()) onTap(); else end(isAway(e)); }}
        onPointerCancel={() => { clear(); end(true); }}
        onContextMenu={(e) => e.preventDefault()}
        // A keyboard or screen-reader activation arrives as a click with no pointer behind it.
        onClick={(e) => { if (e.detail === 0) onTap(); }}>
        <span className="assistant-orb-halo" aria-hidden="true" />
        <span className="assistant-orb-face" aria-hidden="true">
          {state === "listening" ? <Mic size={24} /> : state === "thinking" ? <span className="assistant-fab-dots" /> : open ? <X size={24} /> : <Sparkles size={24} />}
        </span>
      </button>
    </div>
  );
}

function TabButton({
  label,
  icon,
  active,
  onClick,
  ariaLabel,
  ariaExpanded,
}: {
  label: string;
  icon: ReactNode;
  active: boolean;
  onClick: () => void;
  ariaLabel?: string;
  ariaExpanded?: boolean;
}) {
  return (
    <button
      type="button"
      className={`tab${active ? " active" : ""}`}
      onClick={onClick}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
    >
      <span className="tab-icon">{icon}</span>
      <span className={`tab-label${active ? " active" : ""}`}>{label}</span>
    </button>
  );
}

function TabLink({
  label,
  to,
  icon,
  badge,
  end,
}: {
  label: string;
  to: string;
  icon: ReactNode;
  badge?: number;
  end?: boolean;
}) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `tab${isActive ? " active" : ""}`}>
      <span className="tab-icon">
        {icon}
        {badge != null && badge > 0 && <span className="tab-badge">{badge > 99 ? "99+" : badge}</span>}
      </span>
      <span className="tab-label">{label}</span>
    </NavLink>
  );
}
