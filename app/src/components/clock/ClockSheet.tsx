import { VoiceTextarea } from "../voice/VoiceTextarea";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeftRight,
  Coffee,
  Pause,
  Play,
  Square,
  UtensilsCrossed,
  X,
  type LucideIcon,
} from "lucide-react";
import { listProjects } from "../../lib/api";
import { listMyPublished } from "../../lib/schedule/api";
import { captureGeoSoft } from "../../lib/geo";
import { formatApiError } from "../../lib/errors";
import { pushToast, toastError, toastSuccess } from "../../lib/toast";
import { announceClockedOut } from "../../lib/dailyLogNudge";
import { useDailyLogHold } from "../../lib/dailyLogHold";
import { supabase } from "../../lib/supabase";
import { getMyOpenSession } from "../../lib/install/sessions";
import { isNetworkError } from "../../lib/offline/outbox-core";
import {
  enqueueBreakStart,
  enqueueBreakStop,
  enqueueClockIn,
  enqueueClockOut,
  pendingRefForShift,
  todaysSignatureOnPhone,
} from "../../lib/offline/outbox";
import { ToolboxTalkNagBanner } from "../time/ToolboxTalkNagBanner";
import { WrongClockBanner } from "../time/WrongClockBanner";
import { ToolboxSignCard } from "./ToolboxSignCard";
import { ToolboxSignStatus } from "./ToolboxSignStatus";
import { ClockedInByLine } from "./ClockedInByLine";
import { ClockQueueStatus } from "./ClockQueueStatus";
import type { QueuedClockAction, RefusedClockAction } from "../../lib/clockQueueView";
import { useTodayTalk, useToolboxToday } from "../../lib/useToolboxGate";
import { listMyOpeningsAllJobs, startOpeningWork } from "../../lib/install/api";
import {
  formatPhaseClock,
  listMyActivePhases,
  pauseOpeningPhase,
  phaseElapsedSeconds,
  resumeOpeningPhase,
} from "../../lib/install/phases";
import {
  BREAK_TYPES,
  breakTypeLabel,
  carriedPunch,
  clockIn,
  clockOut,
  CLOCK_REFUSAL_KEY,
  ClockRefusal,
  currentBreakSeconds,
  type ClockInPick,
  type CostCode,
  elapsedWorkSeconds,
  endBreak,
  finishShiftAt,
  formatClock,
  isOnTheClock,
  isPendingShiftRef,
  listRecentJobs,
  mintPunch,
  startBreak,
  type BreakType,
  type TimeShift,
} from "../../lib/timeclock";
import { getClockCostCodesForProject } from "../../lib/costCodes";
import { readWorkQueue, stopWorkForClock } from "../../lib/customWork/queue";
import type { WorkSession } from "../../lib/customWork/model";
import { getCompanySettings } from "../../lib/companySettings";
import { paidTimeRuleActive } from "../../lib/paidTimeRule";
import {
  checkFinishTime,
  describeDuration,
  finishTimeBounds,
  shiftGuard,
  SHIFT_CAP_HOURS,
  type FinishTimeCheck,
} from "../../lib/shiftGuard";
import { useT } from "../../lib/i18n";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { effectiveClockInMode } from "../../lib/jobModes";
import { askClockEntryMode } from "../../lib/askClockHandoff";

import {ClockReadNotice} from "./ClockReadNotice";
import type {ClockReadState} from "../../lib/clockReadState";
import {signInMark,stillSignedInAs} from "../../lib/signedIn";

const BREAK_ICONS: Record<BreakType, LucideIcon> = {
  lunch: UtensilsCrossed,
  rest: Coffee,
  other: Pause,
};

function todayLocalISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A `<input type="datetime-local">` value → ISO, or null if it is unusable. */
function localInputToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

type Mode = "pick" | "main" | "break-type" | "switch";

export function ClockSheet({
  profileId,
  shift,
  pending = null,
  refused = [],
  initialPick = null,
  verification,
  onRecheck,
  onClose,
  onChanged,
}: {
  profileId: string | null;
  shift: TimeShift | null;
  verification?: ClockReadState;
  onRecheck?: () => void;
  /**
   * The punch still on this phone and the ones the phone gave up on (K0.1),
   * from the clock provider. Drawn as one status line under the hero, so a
   * person looking at the sheet knows their clock-in is saved and not yet
   * in Forge — and never taps it twice.
   */
  pending?: QueuedClockAction | null;
  refused?: readonly RefusedClockAction[];
  /**
   * What to open pre-filled with (2026-09-06): the landing block's job, cost
   * code, note and mode when its own punch was refused, so nobody picks them
   * a second time here. Null for every other opener — the sheet then primes
   * from today's schedule or the last job, as it always has.
   */
  initialPick?: ClockInPick | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const prepareWorkPunch = (at: string) => {
    if (!profileId) throw new Error("Sign in again before changing your work clock.");
    const sessions = queryClient.getQueryData<WorkSession[]>(["customWorkSessions", profileId, "mine"]) ?? [];
    if (!sessions.some(session => !session.ended_at) && !readWorkQueue(profileId).length) return Promise.resolve(false);
    return stopWorkForClock(profileId, sessions, at, pending ? [pending.entryId] : []);
  };
  const navigate = useNavigate();
  const t = useT();
  // Escape, Tab containment and focus-restore, through the same hook
  // ui/Sheet.tsx and nav/CaptureSheet.tsx use — this sheet was the one that
  // hand-rolled its dialog chrome and had none of the three.
  //
  // The open flag is the literal `true`, not a piece of state: clockContext
  // only mounts this component while the sheet is open, so the trap arms once
  // per open. That matters here more than anywhere else in the app — the 1s
  // timer tick below re-renders this whole tree every second, and anything
  // that made the hook's effect re-run would drag focus back to the close
  // button and scroll the sheet to the top mid-note. The hook keeps `onClose`
  // in a ref for exactly the same reason, so a fresh callback each render is
  // fine.
  const sheetRef = useRef<HTMLDivElement>(null);
  const autoClockInAttempted = useRef(false);
  const [autoClockOutStarted, setAutoClockOutStarted] = useState(false);
  useEffect(() => {
    if (initialPick?.workdayClockAction === "clock-out")
      sheetRef.current?.querySelector(".clock-btn.out")?.scrollIntoView?.({ block: "nearest" });
  }, [initialPick?.workdayClockAction]);
  const entryMode = askClockEntryMode(shift, initialPick);
  const logHold = useDailyLogHold(shift?.project_id);
  const requestedMode = initialPick?.workdayClockAction === "break"
    && shift?.status === "open" && !shift.break_started_at && shiftGuard(shift, Date.now()).state !== "over-cap"
      ? "break-type" : entryMode;
  const [mode, setMode] = useState<Mode>(requestedMode);
  const liveClock = useRef({ profileId, shiftId: shift?.id ?? null, recovery: !!verification?.recoveryRequired });
  liveClock.current = { profileId, shiftId: shift?.id ?? null, recovery: !!verification?.recoveryRequired };
  // A handler can outlive its button while location or a request is pending.
  const clockIntent = () => {
    const mark = signInMark(), original = { ...liveClock.current };
    const check = () => {
      const current = liveClock.current;
      if (current.recovery || current.profileId !== original.profileId || current.shiftId !== original.shiftId ||
        (verification !== undefined && (!original.profileId || !stillSignedInAs(mark, original.profileId)))) {
        throw new Error(t("clockBadge.check"));
      }
    };
    check();
    return check;
  };
  const previousRecovery = useRef(!!verification?.recoveryRequired);
  useEffect(() => {
    if (previousRecovery.current && !verification?.recoveryRequired) setMode(askClockEntryMode(shift, initialPick));
    previousRecovery.current = !!verification?.recoveryRequired;
  }, [verification?.recoveryRequired, shift, initialPick]);
  const appliedEntryRef = useRef<string | null>(null);
  const [pickProjectId, setPickProjectId] = useState<string>(initialPick?.projectId ?? "");
  const [pickCostCodeId, setPickCostCodeId] = useState<string>(initialPick?.costCodeId ?? "");
  /** Optional first window to start on, in the same tap as clocking in. */
  const [pickOpeningId, setPickOpeningId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [showFullList, setShowFullList] = useState(false);
  const [note, setNote] = useState(initialPick?.note ?? "");
  const [injured, setInjured] = useState(initialPick?.autoClockOut?.injured ?? false);
  // "What happened?" — appears the moment the injured box is ticked (owner
  // ask, 2026-08-19). The app is the record, never the emergency channel —
  // the label says so in plain words.
  const [injuryNote, setInjuryNote] = useState(initialPick?.autoClockOut?.injuryNote ?? "");
  // The BusyBusy-style sign-off, inverted to keep clock-out one tap: leaving
  // this unchecked IS "yes, my time is correct" (time_confirmed = true), and
  // checking it flags the day for office review without ever blocking the
  // clock-out. The column has existed since the time clock shipped; this is
  // the first UI that actually asks.
  const [timeWrong, setTimeWrong] = useState(initialPick?.autoClockOut ? !initialPick.autoClockOut.timeConfirmed : false);
  const [now, setNow] = useState(Date.now());
  const [finishAt, setFinishAt] = useState("");
  // A carried pick counts as already primed: the schedule / recents priming
  // below runs when those queries land, which is AFTER this mount, and it
  // would otherwise overwrite the job the person just chose on the landing
  // with yesterday's — the exact double-pick this hand-off exists to end.
  const primedRef = useRef(Boolean(initialPick?.projectId || initialPick?.companyWork));

  const projects = useQuery({ queryKey: ["projects"], queryFn: listProjects, enabled: !initialPick?.workdaySwitch });
  // Cost codes scoped to the job in play (slice 3): while picking or switching,
  // the job being picked; on the clock, the job of the current shift. A job with
  // its own subset shows only those codes (plus the general fallback); a job with
  // none shows the full active library.
  const clockScopeProjectId =
    mode === "pick" || mode === "switch"
      ? pickProjectId || null
      : shift?.project_id ?? null;
  const costCodes = useQuery({
    queryKey: ["clockCostCodes", clockScopeProjectId ?? "all"],
    queryFn: () => getClockCostCodesForProject(clockScopeProjectId),
    // Cost codes are company-wide. A saved list from another job also works
    // when switching jobs/company work without signal.
    initialData: () => queryClient.getQueriesData<CostCode[]>({ queryKey: ["clockCostCodes"] })
      .map(([, codes]) => codes).find(codes => codes && codes.length > 0),
    initialDataUpdatedAt: 0,
  });
  const workdayStart = initialPick?.workdayStart;
  const selectedCostCodeId = workdayStart
    ? (costCodes.data?.find(code => code.is_general) ?? costCodes.data?.[0])?.id
    : pickCostCodeId;
  const recents = useQuery({
    queryKey: ["recentJobs", profileId],
    queryFn: () => listRecentJobs(profileId!),
    enabled: Boolean(profileId) && !initialPick?.workdaySwitch,
  });
  const todayISO = todayLocalISO();
  const companySettings = useQuery({
    queryKey: ["companySettings"],
    queryFn: getCompanySettings,
    enabled: Boolean(workdayStart) && !shift,
  });
  const scheduledToday = useQuery({
    queryKey: ["mySchedule", profileId, todayISO, todayISO],
    queryFn: () => listMyPublished(profileId!, todayISO, todayISO),
    enabled: Boolean(profileId) && !shift && !workdayStart,
  });
  const scheduled = scheduledToday.data?.[0] ?? null;

  // The whole morning ritual lives in this sheet: today's talk (sign it here,
  // not on a separate page) and the assigned windows on the picked job (start
  // the first one in the same tap as the clock-in).
  // A signature still on this phone counts as signed, and today's talk comes
  // from the days kept ahead when the last read was yesterday's
  // (lib/useToolboxGate.ts, offline toolbox signing).
  const todayTalk = useTodayTalk(!shift);
  const toolboxDone = useToolboxToday(profileId, !shift);
  const myPhases = useQuery({
    queryKey: ["myActivePhases", profileId],
    queryFn: () => listMyActivePhases(profileId!),
    enabled: Boolean(profileId) && Boolean(shift),
    refetchInterval: 30_000,
  });
  const myOpenings = useQuery({
    queryKey: ["myOpenings", profileId],
    queryFn: () => listMyOpeningsAllJobs(profileId!),
    enabled: Boolean(profileId) && !shift && !workdayStart,
  });
  // Signed, or no talk exists today: nothing to sign either way.
  const toolboxOk = Boolean(toolboxDone.data) || todayTalk.data === null;
  const projectOpenings = useMemo(
    () =>
      (myOpenings.data ?? []).filter(
        (o) => o.project_id === pickProjectId && o.status !== "installed",
      ),
    [myOpenings.data, pickProjectId],
  );
  const pickedOpening = projectOpenings.find((o) => o.id === pickOpeningId) ?? null;

  // Follow a new shift or handoff, not live timer/refetch renders. Otherwise a
  // guard threshold can reset the screen while the worker is making a choice.
  useEffect(() => {
    const key = `${shift?.id ?? "off"}:${initialPick?.returnToAsk ? "ask" : "plain"}:${initialPick?.projectId ?? ""}`;
    if (appliedEntryRef.current === key) return;
    appliedEntryRef.current = key;
    setMode(requestedMode);
    setPickProjectId(initialPick?.projectId ?? "");
    setPickCostCodeId(initialPick?.costCodeId ?? "");
  }, [shift, initialPick, requestedMode]);

  // 1s tick drives the live timers.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Prime the picker with today's scheduled job when there is one (fewer wrong
  // clock-ins), otherwise fall back to the most recent job so "Resume" is one tap.
  // Skipped entirely when the sheet opened with a carried pick (primedRef above).
  useEffect(() => {
    if (primedRef.current || shift) return;
    const r = recents.data?.[0];
    if (scheduled) {
      primedRef.current = true;
      if (!scheduled.project_id) return;
      setPickProjectId(scheduled.project_id);
      const match = recents.data?.find((j) => j.projectId === scheduled.project_id);
      const costCodeId = match?.costCodeId ?? r?.costCodeId;
      if (costCodeId) setPickCostCodeId(costCodeId);
      return;
    }
    if (r) {
      primedRef.current = true;
      setPickProjectId(r.projectId);
      if (r.costCodeId) setPickCostCodeId(r.costCodeId);
    }
  }, [scheduled, recents.data, shift]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["openShift"] });
    void queryClient.invalidateQueries({ queryKey: ["myShifts"] });
    void queryClient.invalidateQueries({ queryKey: ["recentJobs"] });
    onChanged();
  };

  // A punch either goes straight through (online + healthy) or gets saved to
  // the offline outbox and synced later. Callers show the right copy off this.
  type PunchResult = {
    queued: boolean;
    /** Queued behind today's toolbox talk signature, still on this phone. */
    behindSignature?: boolean;
    /** Opening whose install clock started in the same tap, when one did. */
    startedOpening?: string | null;
    startFailed?: boolean;
    startedShift?: TimeShift;
  };

  // `isNetworkError` opens with the same `navigator.onLine === false` check
  // this used to wrap it in, so the wrapper was a second copy of one rule
  // saying the same thing. There is one copy now, and the far-from-job prompt
  // (Wave K) queues its switch off exactly this test rather than a third.
  const shouldQueue = isNetworkError;

  // A refusal the server wrote for the person to read (K0.4: "we couldn't
  // find the start of that break") is shown in their language; anything else
  // goes through formatApiError as before.
  const toastPunchError = (e: unknown) => {
    if (e instanceof ClockRefusal) {
      pushToast(t(CLOCK_REFUSAL_KEY[e.code]), "error");
      return;
    }
    toastError(e);
  };

  // A punch on a clock-in that is still on the phone (`pending:` id) can never
  // go to the server directly — there is no shift id to send. It queues behind
  // the clock-in, which is what the offline branches below already do; this is
  // the fork that takes them straight there instead of first sending a made-up
  // id to a uuid RPC (K0.4 — CurrentWork and Servicing had this guard; the
  // sheet did not).
  const shiftIsPending = () => isPendingShiftRef(shift?.id);

  // Today's toolbox talk signed on this phone and not in Forge yet (offline
  // toolbox signing, 2026-09-25). A clock-in sent straight to the server now
  // would arrive before the signature and be refused on the toolbox gate —
  // "complete today's toolbox talk" over a talk the person just signed — so
  // every clock-in made here while one is on the phone queues behind it
  // instead (enqueueClockIn with the profile id), and the outbox sends the
  // signature first and the clock-in right after, at once with signal.
  const signatureOnPhone = () => Boolean(todaysSignatureOnPhone(profileId));

  const openShiftKey = ["openShift", profileId] as const;

  /** Optimistically drop a synthetic open shift into the cache while queued. */
  const setOptimisticShift = (next: TimeShift | null) => {
    queryClient.setQueryData(openShiftKey, next);
    onChanged();
  };

  const synthOpenShift = (
    entryId: string,
    projectId: string | null,
    costCodeId: string | null,
    noteText: string | null = null,
    at: string = new Date().toISOString(),
  ): TimeShift => {
    const proj = (projects.data ?? []).find((p) => p.id === projectId);
    const cc = (costCodes.data ?? []).find((c) => c.id === costCodeId);
    const nowIso = at;
    return {
      id: pendingRefForShift(entryId),
      profile_id: profileId ?? "",
      project_id: projectId,
      cost_code_id: costCodeId,
      clock_in_at: nowIso,
      clock_out_at: null,
      break_seconds: 0,
      break_started_at: null,
      break_type: null,
      injured: null,
      time_confirmed: null,
      status: "open",
      created_at: nowIso,
      note: noteText,
      projects: proj ? { job_code: proj.job_code, name: proj.name } : null,
      cost_codes: cc ? { code: cc.code, label: cc.label } : null,
    };
  };

  const pausePhase = useMutation({
    mutationFn: (ph: { opening_id: string; kind: "flashing" }) => { clockIntent(); return pauseOpeningPhase(ph.opening_id, ph.kind); },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["myActivePhases"] }),
    onError: (e) => toastError(e),
  });
  const resumePhase = useMutation({
    mutationFn: (ph: { opening_id: string; kind: "flashing" }) => { clockIntent(); return resumeOpeningPhase(ph.opening_id, ph.kind); },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["myActivePhases"] }),
    onError: (e) => toastError(e),
  });
  const phaseBusy = pausePhase.isPending || resumePhase.isPending;

  // EVERY PUNCH IS STAMPED AT ITS TAP (Release 0, K0.2/K0.5): each mutation
  // below mints its punch — the one-time id and the tap time — before it
  // awaits anything, and so before the location wait. captureGeoSoft can take
  // 12.5 seconds on a weak fix, and a punch minted after it told the server
  // the tap happened up to 12.5 seconds later than it did; pay uses the tap
  // time when it trusts the phone. The live try and the queued fallback carry
  // that one punch. (A mutation's first try runs the moment it is tapped:
  // mutations are offlineFirst, lib/queryClient.ts.)
  const doStart = useMutation<PunchResult>({
    mutationFn: async () => {
      const checkIntent = clockIntent();
      const projectId = pickProjectId || null;
      const costCodeId = selectedCostCodeId || null;
      const noteText = note.trim() || null;
      // The mode the shift records (standard-tracking-jobs slice 2). The
      // landing block is where a both-mode job gets asked, so a carried pick
      // wins — but only for the job it was answered for: the pickers stay
      // live after a pre-filled open, and the server does not check p_mode
      // against the job's allowed_modes, so a tracking answer carried from
      // one job must not ride onto a data-only job tapped here (review,
      // 2026-09-06). Opened bare, or on a different job, this sheet has no
      // mode step: a single-mode job records its one mode and a both-mode job
      // records nothing — which is what every sheet punch recorded before
      // 2026-09-06, when this path always sent null and a both-mode job
      // clocked here lost its mode.
      //
      // The offline queue below carries the mode too, since 20261028000000
      // gave clock_in an overload that takes both p_client_id and p_mode (the
      // stated limit of 2026-09-06, closed by Release 0).
      const jobsOwnMode = effectiveClockInMode(
        (projects.data ?? []).find((p) => p.id === projectId)?.allowed_modes,
        null,
      );
      const jobMode =
        initialPick && initialPick.projectId === projectId
          ? (initialPick.mode ?? jobsOwnMode)
          : jobsOwnMode;
      // One punch per tap (K0.2/K0.5). A pick carried from the landing block
      // IS the block's tap: the same punch — its id, its tap time and its
      // clock check — never re-stamped at this later tap. If the block's
      // request was SAVED before its reply was lost, the server answers this
      // repeat with the shift it made; if it never arrived, this send is still
      // paid from the block's tap (Codex review of #640, 2026-09-25) — or from
      // today's talk, if it was signed here after that tap (carriedPunch).
      // Only for the job it was tapped for: a different job picked here is a
      // different punch, stamped now, before the location wait (see above).
      const carried =
        initialPick?.punch && initialPick.projectId === projectId ? initialPick.punch : null;
      const punch = carried ? carriedPunch(carried, toolboxDone.data?.signed_at) : mintPunch();
      const waitsForWork = await prepareWorkPunch(punch.tappedAt);
      const geo = navigator.onLine && !waitsForWork ? await captureGeoSoft() : {};
      checkIntent();
      const behindSignature = signatureOnPhone();
      if (navigator.onLine && !waitsForWork && !behindSignature) {
        try {
          const startedShift = await clockIn(projectId, costCodeId, geo, noteText, jobMode, punch);
          // Same tap starts the first window when one was picked. The clock-in
          // stands even if this part fails — a refused start must never un-ring
          // that bell, so the failure becomes a toast, not an error.
          let startedOpening: string | null = null;
          let startFailed = false;
          if (pickedOpening && toolboxOk) {
            try {
              checkIntent();
              await startOpeningWork(pickedOpening.id);
              startedOpening = pickedOpening.id;
            } catch {
              startFailed = true;
            }
          }
          return { queued: false, startedOpening, startFailed, startedShift };
        } catch (e) {
          if (!shouldQueue(e)) throw e;
          checkIntent();
        }
      }
      const entryId = await enqueueClockIn({
        projectId,
        costCodeId,
        lat: geo?.lat ?? null,
        lng: geo?.lng ?? null,
        note: noteText,
        mode: jobMode,
        punch,
        profileId,
      });
      const startedShift = synthOpenShift(entryId, projectId, costCodeId, noteText, punch.tappedAt);
      setOptimisticShift(startedShift);
      // Queued (no signal, or behind today's signature): a unit start can't
      // be confirmed against the server gate — they start it from My Work
      // once the clock-in is in.
      return { queued: true, behindSignature, startedShift };
    },
    onSuccess: async (r) => {
      if (r.startedOpening && pickedOpening) {
        toastSuccess(
          t("clock.toast.clockedInOnUnit", { code: pickedOpening.opening_code }),
        );
      } else {
        toastSuccess(
          r.behindSignature
            ? t("clock.toast.clockedInAfterTalk")
            : r.queued
              ? t("clock.toast.clockedInQueued")
              : t("clock.toast.clockedIn"),
        );
      }
      if (r.startFailed && pickedOpening) {
        pushToast(
          `Couldn't start ${pickedOpening.opening_code} — open it from My Work to start the clock on it.`,
          "error",
        );
      }
      if (!r.queued) refresh();
      if (r.startedShift && workdayStart?.onClockIn && !toolboxKnownUnsigned && !toolboxDone.refused) {
        try {
          await workdayStart.onClockIn(r.startedShift);
        } catch (error) {
          pushToast(`Clocked in. Activity didn't start: ${formatApiError(error)}`, "error");
        }
      } else workdayStart?.onReady();
      if (initialPick?.returnToAsk) {
        navigate("/ask");
      } else if (r.startedOpening && pickedOpening) {
        navigate(`/current-work?job=${pickedOpening.project_id}&opening=${r.startedOpening}`);
      } else if (!r.startedOpening && !initialPick?.stayOnPage) navigate("/current-work");
      onClose();
    },
    onError: (e) => toastPunchError(e),
  });

  // A switch is a clock-in that closes the shift before it. On a shift that
  // is itself still on the phone (K0.1) it never goes to the server directly:
  // sent first, it would be the open shift the queued clock-in then has to
  // close, and the hours before the switch would be paid from the moment
  // that clock-in ARRIVED rather than the moment it was tapped. So it queues
  // behind that clock-in, the way a queued clock-out does.
  const doSwitch = useMutation<PunchResult>({
    mutationFn: async () => {
      const checkIntent = clockIntent();
      const punch = mintPunch();
      const waitsForWork = await prepareWorkPunch(punch.tappedAt);
      const geo = navigator.onLine && !waitsForWork && !initialPick?.workdaySwitch ? await captureGeoSoft() : {};
      checkIntent();
      const projectId = pickProjectId || null;
      const costCodeId = selectedCostCodeId || null;
      const noteText = note.trim() || null;
      if (!initialPick?.workdaySwitch && navigator.onLine && !waitsForWork && !shiftIsPending() && !signatureOnPhone()) {
        try {
          // clock_in auto-closes the prior open shift, so switching leaves no gap.
          await clockIn(projectId, costCodeId, geo, noteText, null, punch);
          return { queued: false };
        } catch (e) {
          if (!shouldQueue(e)) throw e;
          checkIntent();
        }
      }
      const entryId = await enqueueClockIn({
        projectId,
        costCodeId,
        lat: geo?.lat ?? null,
        lng: geo?.lng ?? null,
        note: noteText,
        punch,
        afterShiftRef: shiftIsPending() ? shift!.id : null,
        profileId,
      });
      setOptimisticShift(synthOpenShift(entryId, projectId, costCodeId, noteText, punch.tappedAt));
      return { queued: true };
    },
    onSuccess: (r) => {
      toastSuccess(r.queued ? t("clock.toast.switchedQueued") : t("clock.toast.switched"));
      if (!initialPick?.stayOnPage) navigate(initialPick?.returnToAsk ? "/ask" : "/current-work");
      if (!r.queued) refresh();
      workdayStart?.onReady();
      onClose();
    },
    onError: (e) => toastPunchError(e),
  });

  const doPhaseSwitch = useMutation<PunchResult, Error, string>({
    mutationFn: async (costCodeId: string) => {
      const checkIntent = clockIntent();
      const punch = mintPunch();
      const waitsForWork = await prepareWorkPunch(punch.tappedAt);
      const geo = navigator.onLine && !waitsForWork ? await captureGeoSoft() : {};
      checkIntent();
      const projectId = shift?.project_id ?? null;
      if (navigator.onLine && !waitsForWork && !shiftIsPending() && !signatureOnPhone()) {
        try {
          await clockIn(projectId, costCodeId, geo, null, null, punch);
          return { queued: false };
        } catch (e) {
          if (!shouldQueue(e)) throw e;
          checkIntent();
        }
      }
      const entryId = await enqueueClockIn({
        projectId,
        costCodeId,
        lat: geo?.lat ?? null,
        lng: geo?.lng ?? null,
        punch,
        afterShiftRef: shiftIsPending() ? shift!.id : null,
        profileId,
      });
      setOptimisticShift(synthOpenShift(entryId, projectId, costCodeId, null, punch.tappedAt));
      return { queued: true };
    },
    onSuccess: (r) => {
      toastSuccess(r.queued ? t("clock.toast.costSwitchedQueued") : t("clock.toast.costSwitched"));
      if (!r.queued) refresh();
    },
    onError: (e) => toastPunchError(e),
  });

  const doBreakStart = useMutation<PunchResult, Error, BreakType>({
    mutationFn: async (type: BreakType) => {
      const checkIntent = clockIntent();
      const punch = mintPunch();
      const waitsForWork = await prepareWorkPunch(punch.tappedAt);
      if (navigator.onLine && !waitsForWork && !shiftIsPending()) {
        try {
          await startBreak(shift!.id, type, punch);
          return { queued: false };
        } catch (e) {
          if (!shouldQueue(e)) throw e;
          checkIntent();
        }
      }
      await enqueueBreakStart(shift!.id, type, punch);
      if (shift) {
        setOptimisticShift({
          ...shift,
          break_started_at: punch.tappedAt,
          break_type: type,
        });
      }
      return { queued: true };
    },
    onSuccess: (r, type) => {
      pushToast(
        r.queued
          ? `On ${breakTypeLabel(type).toLowerCase()} break — will sync when online`
          : `On ${breakTypeLabel(type).toLowerCase()} break`,
        "info",
      );
      setMode("main");
      // The server paused this person's phase clocks with the break — re-read
      // them so the "You're on" card shows paused immediately.
      void queryClient.invalidateQueries({ queryKey: ["myActivePhases"] });
      if (!r.queued) refresh();
    },
    onError: (e) => toastPunchError(e),
  });

  const doBreakEnd = useMutation<PunchResult>({
    mutationFn: async () => {
      const checkIntent = clockIntent();
      const punch = mintPunch();
      if (navigator.onLine && !shiftIsPending()) {
        try {
          await endBreak(shift!.id, punch);
          return { queued: false };
        } catch (e) {
          if (!shouldQueue(e)) throw e;
          checkIntent();
        }
      }
      await enqueueBreakStop(shift!.id, punch);
      if (shift) {
        setOptimisticShift({
          ...shift,
          break_seconds: currentBreakSeconds(shift, Date.parse(punch.tappedAt)),
          break_started_at: null,
          break_type: null,
        });
      }
      return { queued: true };
    },
    onSuccess: (r) => {
      toastSuccess(r.queued ? t("clock.toast.backOnClockQueued") : t("clock.toast.backOnClock"));
      if (!r.queued) refresh();
      if (workdayStart && shift?.project_id === initialPick?.projectId) {
        workdayStart.onReady();
        onClose();
      }
      // The held unit auto-resumed server-side (sessions trigger, owner
      // call): tell them which window they're back on.
      if (!r.queued) {
        void (async () => {
          try {
            const uid = (await supabase.auth.getUser()).data.user?.id;
            if (!uid) return;
            const open = await getMyOpenSession(uid);
            if (!open) return;
            const { data } = await supabase
              .from("project_openings")
              .select("opening_code")
              .eq("id", open.opening_id)
              .maybeSingle();
            const code = (data as { opening_code?: string } | null)?.opening_code;
            if (code) toastSuccess(t("clock.toast.backOnUnit", { code }));
          } catch {
            /* cosmetic only */
          }
        })();
      }
    },
    onError: (e) => toastPunchError(e),
  });

  const doClockOut = useMutation<PunchResult>({
    mutationFn: async () => {
      const checkIntent = clockIntent();
      // A break still running ends at the tap too, with the punch — not after
      // the location wait, which would count those seconds as break.
      const tapMs = Date.now();
      const punch = mintPunch(null, tapMs);
      const breakSeconds = currentBreakSeconds(shift!, tapMs);
      const waitsForWork = await prepareWorkPunch(punch.tappedAt);
      const geo = navigator.onLine && !waitsForWork ? await captureGeoSoft() : {};
      checkIntent();
      if (navigator.onLine && !waitsForWork && !shiftIsPending()) {
        try {
          await clockOut(
            shift!.id,
            { injured, injuryNote, timeConfirmed: !timeWrong, breakSeconds, geo },
            punch,
          );
          return { queued: false };
        } catch (e) {
          if (!shouldQueue(e)) throw e;
          checkIntent();
        }
      }
      await enqueueClockOut({
        shiftRef: shift!.id,
        injured,
        injuryNote: injured ? injuryNote.trim() || null : null,
        timeConfirmed: !timeWrong,
        breakSeconds,
        lat: geo?.lat ?? null,
        lng: geo?.lng ?? null,
        punch,
      });
      // Optimistically clear the open shift — the crew is off the clock now.
      setOptimisticShift(null);
      return { queued: true };
    },
    onSuccess: (r) => {
      toastSuccess(r.queued ? t("clock.toast.clockedOutQueued") : t("clock.toast.clockedOut"));
      setInjured(false);
      setInjuryNote("");
      setTimeWrong(false);
      if (!r.queued) refresh();
      onClose();
      // The day just ended on this job, and a foreman is still holding the
      // phone — the one moment the app knows both of those (DailyLogNudge
      // decides whether to say anything). Deliberately the LAST thing here:
      // the punch is already saved, the sheet is already closed, and nothing
      // downstream of this line can undo either. Queued punches count too — a
      // log written offline queues the same way the punch did.
      announceClockedOut(shift?.project_id ?? null, shift?.projects);
    },
    onError: (e) => toastPunchError(e),
  });

  /**
   * The shift ran so long that the running total is no longer evidence of a
   * working day. We hand the question back to the person instead of stamping
   * `now()` on it — see lib/shiftGuard.ts for why that mattered.
   */
  const doFinish = useMutation({
    mutationFn: async () => {
      clockIntent();
      const check = checkFinishTime(shift!, localInputToIso(finishAt), Date.now());
      if (!check.ok) throw new Error(check.error ?? t("clock.error.badFinishTime"));
      return finishShiftAt(shift!.id, localInputToIso(finishAt)!, {
        injured,
        breakSeconds: shift!.break_seconds ?? 0,
      });
    },
    onSuccess: () => {
      toastSuccess(t("clock.toast.finishSaved"));
      setInjured(false);
      setFinishAt("");
      refresh();
      onClose();
    },
    onError: (e) => toastError(e),
  });

  const onBreak = Boolean(shift?.break_started_at);
  const breakSec = shift ? currentBreakSeconds(shift, now) : 0;
  const runningBreakSec =
    shift?.break_started_at
      ? Math.max(0, Math.floor((now - new Date(shift.break_started_at).getTime()) / 1000))
      : 0;
  const workSec = shift ? elapsedWorkSeconds(shift, now) : 0;

  // The server REFUSES the first clock-in of the day without today's signed
  // toolbox talk (migration 20260813000000). The old copy here claimed clock-in
  // was ungated — a mismatch that let a tap sail through and then fail with a
  // raw server error. Reflect the real gate: hold the button when we POSITIVELY
  // know a talk exists today and isn't signed. Fail OPEN when the talk itself
  // couldn't load — a network blip must never strand a crew who may already be
  // signed, and the server stays the backstop either way. Once-per-day, all
  // jobs: a switch (already on the clock, so already signed today) is never
  // re-gated, which is why this only bites in "pick" mode.
  const toolboxKnownUnsigned =
    todayTalk.isSuccess &&
    todayTalk.data !== null &&
    toolboxDone.isSuccess &&
    !toolboxDone.data;
  const startPaidToolbox = Boolean(workdayStart) && mode === "pick" && toolboxKnownUnsigned
    && paidTimeRuleActive(companySettings.data, todayISO);
  const clockInBlockedByToolbox = mode === "pick" && toolboxKnownUnsigned && !startPaidToolbox;
  const canStart =
    Boolean((pickProjectId || initialPick?.companyWork) && selectedCostCodeId) &&
    !(pickedOpening && !toolboxOk) &&
    !clockInBlockedByToolbox;

  const directClockIn = Boolean(workdayStart?.autoClockIn) && !shift && mode === "pick" &&
    !toolboxKnownUnsigned && !toolboxDone.refused && !doStart.isError &&
    (canStart || (costCodes.isPending && costCodes.fetchStatus === "fetching"));
  const startClock = doStart.mutate;
  useEffect(() => {
    if (!directClockIn || !canStart || autoClockInAttempted.current) return;
    autoClockInAttempted.current = true;
    startClock();
  }, [directClockIn, canStart, startClock]);
  // Clock-out the assistant already asked the questions for (the owner's
  // capability map marks it "just do it"): the answers arrived on the pick, so
  // this runs the same clock-out the button below does and shows no form. A
  // shift past its cap still needs a real finish time, and an error still
  // needs reading, so both fall back to the sheet.
  const outGuard = shift ? shiftGuard(shift, now).state : null;
  const directClockOut = Boolean(initialPick?.autoClockOut) && !doClockOut.isError &&
    (autoClockOutStarted || (!!shift && outGuard !== "over-cap" && outGuard !== "needs-finish"));
  const outClock = doClockOut.mutate;
  useEffect(() => {
    if (!directClockOut || autoClockOutStarted) return;
    setAutoClockOutStarted(true);
    outClock();
  }, [directClockOut, autoClockOutStarted, outClock]);
  // The same for "switch me to the Miller job": the assistant named the job,
  // and the switch below is the one the Switch project button makes.
  const directSwitch = Boolean(initialPick?.autoSwitch) && !!shift && mode === "switch" && !doSwitch.isError &&
    (canStart || (costCodes.isPending && costCodes.fetchStatus === "fetching"));
  const switchClock = doSwitch.mutate;
  useEffect(() => {
    if (!directSwitch || !canStart || autoClockInAttempted.current) return;
    autoClockInAttempted.current = true;
    switchClock();
  }, [directSwitch, canStart, switchClock]);
  useFocusTrap(sheetRef, !directClockIn && !directClockOut && !directSwitch, onClose);

  const busy =
    doStart.isPending ||
    doSwitch.isPending ||
    doPhaseSwitch.isPending ||
    doBreakStart.isPending ||
    doBreakEnd.isPending ||
    doClockOut.isPending ||
    doFinish.isPending;

  const guard = shift ? shiftGuard(shift, now) : null;
  /** Past the believable maximum: stop counting and ask for the real finish. */
  const needsRealFinish =
    guard?.state === "over-cap" || guard?.state === "needs-finish";
  const finishCheck: FinishTimeCheck = shift
    ? checkFinishTime(shift, localInputToIso(finishAt), now)
    : { ok: false };
  const finishBounds = shift ? finishTimeBounds(shift, now) : null;

  const filteredProjects = useMemo(() => {
    const list = projects.data ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) =>
      `${p.job_code} ${p.name} ${p.address ?? ""}`.toLowerCase().includes(q),
    );
  }, [projects.data, search]);

  const pickedProject = (projects.data ?? []).find((p) => p.id === pickProjectId);
  const resumeJob = recents.data?.[0];
  const canResume =
    !shift &&
    resumeJob &&
    pickProjectId === resumeJob.projectId &&
    Boolean(pickCostCodeId);

  const title =
    mode === "switch"
      ? t("clock.title.switch")
      : mode === "break-type"
        ? t("clock.title.break")
        : shift
          ? onBreak
            ? t("clock.title.onBreak")
            : t("clock.title.onClock")
          : t("clock.title.pick");

  const stop = (e: React.MouseEvent) => e.stopPropagation();

  if (directClockIn) return <p className="sr-only" role="status">{t("clock.action.clockingIn")}</p>;
  if (directSwitch) return <p className="sr-only" role="status">{t("clock.action.switching")}</p>;
  if (directClockOut) return <p className="sr-only" role="status">{t("clock.action.clockingOut")}</p>;

  return (
    <div className="clock-sheet-backdrop" onClick={onClose} role="presentation">
      <div
        ref={sheetRef}
        className="clock-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t("clock.a11y.timeClock")}
        onClick={stop}
      >
        <div className="clock-sheet-grip" aria-hidden />
        <div className="clock-sheet-head">
          <h2 className="clock-sheet-title">{verification?.recoveryRequired ? t("clockBadge.check") : title}</h2>
          <button type="button" className="clock-sheet-x" onClick={onClose} aria-label={t("clock.a11y.close")}>
            <X size={18} />
          </button>
        </div>
        {initialPick?.returnToAsk && <Link className="clock-return-ask" to="/ask" onClick={onClose}>{t("clock.returnToAsk")}</Link>}

        {verification?.recoveryRequired ? <div className="clock-sheet-body"><ClockReadNotice state={verification} onRetry={onRecheck??(()=>{})} onNavigate={onClose}/></div> : <>
        {verification?.status==="saved"&&<ClockReadNotice state={verification} onRetry={onRecheck??(()=>{})} savedOffClock={!shift}/>}
        {/* ---- ON THE CLOCK ---- */}
        {mode === "main" && shift && (
          <div className="clock-sheet-body">
            <WrongClockBanner />
            <ToolboxTalkNagBanner
              profileId={profileId}
              clockedIn={isOnTheClock(shift)}
              onNavigate={onClose}
            />
            {needsRealFinish ? (
              /* We stopped counting on purpose. Ask, never guess. */
              <div className="clock-hero-card needs-finish">
                <span className="clock-status-pill needs-finish">
                  Clock stopped counting
                </span>
                <p className="clock-hero-stopped">
                  You've been clocked in for{" "}
                  <strong>{describeDuration(guard!.sinceClockInSeconds)}</strong>.
                </p>
                <p className="clock-hero-sub">
                  That's longer than a shift can really run, so we stopped adding
                  hours rather than put a made-up number on your timecard. When
                  did you actually finish?
                </p>
              </div>
            ) : (
              <div className={onBreak ? "clock-hero-card break" : "clock-hero-card work"}>
                <span className={onBreak ? "clock-status-pill break" : "clock-status-pill work"}>
                  <span className="clock-live-dot" aria-hidden />
                  {onBreak ? `On ${breakTypeLabel(shift.break_type).toLowerCase()} break` : t("clock.status.working")}
                </span>
                <div className="clock-hero-time">
                  {formatClock(onBreak ? runningBreakSec : workSec)}
                </div>
                {onBreak ? (
                  <p className="clock-hero-sub">
                    {t("clock.hero.workedSoFar")} <strong>{formatClock(workSec)}</strong>
                  </p>
                ) : (
                  breakSec > 0 && (
                    <p className="clock-hero-sub">
                      {t("clock.hero.breaksToday")} {formatClock(breakSec)}
                    </p>
                  )
                )}
                {onBreak && shift.break_type === "lunch" && <p className="clock-hero-sub">{t("lunch.hint")} <Link to="/settings" onClick={onClose}>{t("lunch.settings")}</Link></p>}
                {guard?.state === "long" && (
                  <p className="clock-hero-warn">
                    That's a long day — clock out when you're done, or the app
                    will stop counting at {SHIFT_CAP_HOURS} hours and ask you for
                    the real finish time.
                  </p>
                )}
                {/* K0.1: the punch that made this state is still on the phone. */}
                <ClockQueueStatus pending={pending} refused={refused} />
              </div>
            )}

            <button
              type="button"
              className="clock-job-chip"
              disabled={busy || onBreak || needsRealFinish}
              onClick={() => {
                const requested = initialPick?.companyWork ? "" : (initialPick?.returnToAsk || initialPick?.switchToProject) && initialPick.projectId && initialPick.projectId.toLowerCase() !== shift.project_id?.toLowerCase()
                  ? initialPick.projectId : shift.project_id ?? "";
                setPickProjectId(requested);
                setPickCostCodeId(requested === shift.project_id ? shift.cost_code_id ?? "" : "");
                setMode("switch");
              }}
              title={onBreak ? t("clock.title.endBreakToSwitch") : t("clock.title.tapToSwitch")}
            >
              <span className="clock-job-chip-main">
                <span className="clock-job-chip-label">{t("clock.jobLabel")}</span>
                <span className="clock-job-chip-name">
                  {shift.projects?.job_code ?? "—"} · {shift.projects?.name ?? t("clock.noJob")}
                </span>
                {shift.cost_codes && (
                  <span className="clock-job-chip-code">
                    {shift.cost_codes.code} — {shift.cost_codes.label}
                  </span>
                )}
                {/* Absent unless a supervisor started this punch for them. */}
                <ClockedInByLine shift={shift} />
              </span>
              <span className="clock-job-chip-arrow" aria-hidden>
                <ArrowLeftRight size={16} />
              </span>
            </button>

            {/* What your time is going to RIGHT NOW — the task under the
                shift. A flashing clock shows live (net of pauses) with its
                own Pause/Resume; tapping the row opens that window's sheet.
                Between tasks says so, which quietly surfaces off-task time. */}
            {!needsRealFinish && (myPhases.data ?? []).length > 0 && (
              <div className="clock-chip-row-wrap">
                <p className="clock-row-label">{t("clock.label.youreOn")}</p>
                {(myPhases.data ?? []).map((ph) => (
                  <div
                    key={ph.id}
                    className="detail-card"
                    style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px" }}
                  >
                    <span aria-hidden style={{ width: 10, height: 10, borderRadius: "50%", background: "#3fd4c0", flex: "none" }} />
                    <button
                      className="link"
                      style={{ textAlign: "left", minWidth: 0 }}
                      onClick={() => {
                        onClose();
                        navigate(`/projects/${ph.opening?.project_id}/opening/${ph.opening_id}`);
                      }}
                    >
                      <strong>Flashing · {ph.opening?.opening_code ?? "?"}</strong>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {" "}· {ph.opening?.projects?.job_code ?? ""}
                      </span>
                    </button>
                    <span style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>
                      {ph.paused_at ? "paused · " : ""}
                      {formatPhaseClock(phaseElapsedSeconds(ph, now))}
                    </span>
                    {ph.paused_at ? (
                      <button
                        className="button-like active-pill"
                        disabled={phaseBusy}
                        onClick={() => resumePhase.mutate(ph)}
                      >
                        Resume
                      </button>
                    ) : (
                      <button
                        className="button-like"
                        disabled={phaseBusy}
                        onClick={() => pausePhase.mutate(ph)}
                      >
                        Pause
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Switch cost code — one tap, same job. Hidden while a finish time is
                outstanding: switching calls clock_in, and the question on the
                screen is "when did you stop", not "what are you doing now". */}
            {!onBreak && !needsRealFinish && (costCodes.data?.length ?? 0) > 1 && (
              <div className="clock-chip-row-wrap">
                <p className="clock-row-label">{t("clock.label.switchCostCode")}</p>
                <div className="clock-chip-row wrap">
                  {(costCodes.data ?? []).map((c) => {
                    const current = shift.cost_code_id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={current ? "clock-chip cost current" : "clock-chip cost"}
                        disabled={busy || current}
                        onClick={() => doPhaseSwitch.mutate(c.id)}
                      >
                        {/* Code AND name — a bare number means nothing on a
                            phone, where the hover tooltip never existed. */}
                        <span className="clock-chip-num">{c.code}</span>
                        <span className="clock-chip-desc">
                          {c.label}
                          {current ? " · now" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {needsRealFinish ? null : onBreak ? (
              <button
                type="button"
                className="clock-btn resume"
                disabled={busy}
                onClick={() => doBreakEnd.mutate()}
              >
                <Play size={18} aria-hidden /> {t("clock.action.resumeWork")}
              </button>
            ) : (
              <button
                type="button"
                className="clock-btn break"
                disabled={busy}
                onClick={() => setMode("break-type")}
              >
                <Coffee size={18} aria-hidden /> {t("clock.action.goOnBreak")}
              </button>
            )}

            {/* SAFETY / injury strings — Spanish flagged for bilingual review. */}
            <label className="clock-injury">
              <input
                type="checkbox"
                checked={injured}
                onChange={(e) => setInjured(e.target.checked)}
              />
              {t("clock.injury.was")}
            </label>
            {injured && (
              <div style={{ margin: "6px 0 2px" }}>
                <label className="field-label" htmlFor="injury-what-happened">
                  {t("clock.injury.whatHappened")}{" "}
                  <strong style={{ color: "var(--danger)" }}>
                    {t("clock.injury.emergency")}
                  </strong>
                </label>
                <VoiceTextarea
                  id="injury-what-happened"
                  rows={3}
                  value={injuryNote}
                  onChange={(e) => setInjuryNote(e.target.value)}
                  placeholder={t("clock.injury.placeholder")}
                  style={{ width: "100%" }}
                />
              </div>
            )}

            <label className="clock-injury">
              <input
                type="checkbox"
                checked={timeWrong}
                onChange={(e) => setTimeWrong(e.target.checked)}
              />
              {t("clock.timeWrong")}
            </label>

            {needsRealFinish ? (
              <>
                <label className="clock-row-label" htmlFor="clock-finish-at">
                  {t("clock.label.whenFinish")}
                </label>
                <input
                  id="clock-finish-at"
                  className="clock-finish-input"
                  type="datetime-local"
                  value={finishAt}
                  min={finishBounds?.min}
                  max={finishBounds?.max}
                  onChange={(e) => setFinishAt(e.target.value)}
                />
                {finishAt && !finishCheck.ok && (
                  <p className="error">{finishCheck.error}</p>
                )}
                {finishAt && finishCheck.ok && (
                  <p className="clock-pick-summary">
                    That's <strong>{finishCheck.hours!.toFixed(1)} hours</strong> on
                    this shift.
                  </p>
                )}
                <button
                  type="button"
                  className="clock-btn out"
                  disabled={busy || !finishCheck.ok}
                  onClick={() => doFinish.mutate()}
                >
                  {doFinish.isPending ? (
                    t("clock.action.saving")
                  ) : (
                    <>
                      <Square size={16} aria-hidden /> {t("clock.action.saveFinish")}
                    </>
                  )}
                </button>
                <p className="muted clock-switch-note">
                  Not sure? Leave it and tell your foreman — they can set it for
                  you. Nothing is counted until somebody puts a real time in.
                </p>
              </>
            ) : logHold.owed && shift?.project_id ? (
              <>
                {/* A foreman's own part of today's log comes before clocking out (lib/dailyLogHold.ts). */}
                <p className="muted clock-switch-note">{t("clock.logFirst")}</p>
                <button type="button" className="clock-btn out" onClick={() => { logHold.writeLog(shift.projects); onClose(); }}>
                  {t("clock.logFirst.write")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="clock-btn out"
                disabled={busy}
                onClick={() => doClockOut.mutate()}
              >
                {doClockOut.isPending ? (
                  t("clock.action.clockingOut")
                ) : (
                  <>
                    <Square size={16} aria-hidden /> {t("clock.action.clockOut")}
                  </>
                )}
              </button>
            )}

            {/* /clock is another clock-in screen; the hours summary is
                /timecard, which is exactly what this link says. */}
            <Link to="/timecard" className="clock-timecard-link" onClick={onClose}>
              {t("clock.action.viewTimecard")}
            </Link>
          </div>
        )}

        {/* ---- PICK BREAK TYPE ---- */}
        {mode === "break-type" && shift && (
          <div className="clock-sheet-body">
            <p className="clock-row-label">
              {t("clock.break.pauseNote")}
            </p>
            <div className="clock-break-grid">
              {BREAK_TYPES.map((b) => {
                const BreakIcon = BREAK_ICONS[b.type];
                return (
                  <button
                    key={b.type}
                    type="button"
                    className="clock-break-option"
                    disabled={busy}
                    onClick={() => doBreakStart.mutate(b.type)}
                  >
                    <span className="clock-break-icon" aria-hidden>
                      <BreakIcon size={22} />
                    </span>
                    <span className="clock-break-name">{b.label}</span>
                  </button>
                );
              })}
            </div>
            <button type="button" className="clock-cancel" onClick={() => setMode("main")}>
              {t("clock.action.cancel")}
            </button>
          </div>
        )}

        {/* ---- PICK / SWITCH JOB ---- */}
        {(mode === "pick" || mode === "switch") && (
          <div className="clock-sheet-body">
            {
              <>
                {mode === "pick" && <WrongClockBanner />}
                {/* K0.1: off the clock because a clock-out is still on the
                    phone, or a punch was refused — say so before the pickers. */}
                {mode === "pick" && <ClockQueueStatus pending={pending} refused={refused} />}
                {mode === "switch" && shift && (
                  <p className="muted clock-switch-note">
                    Currently on <strong>{shift.projects?.job_code ?? "a job"}</strong> — no gap, the
                    switch closes it cleanly.
                  </p>
                )}

                {workdayStart ? <p className="clock-pick-summary"><strong>{workdayStart.label}</strong></p> : <>
                {initialPick?.companyWork && <button type="button" className={pickProjectId ? "clock-chip" : "clock-chip current"} onClick={() => setPickProjectId("")}>Company work - no job</button>}
                {/* Scheduled today — pre-selects the right job for clock-in */}
                {!shift && scheduled && (
                  <div className="clock-chip-row-wrap">
                    <p className="clock-row-label">{t("clock.label.scheduledToday")}</p>
                    <div className="clock-chip-row">
                      <button
                        type="button"
                        className={
                          pickProjectId === scheduled.project_id
                            ? "clock-chip current"
                            : "clock-chip"
                        }
                        onClick={() =>
                          scheduled.project_id &&
                          setPickProjectId(scheduled.project_id)
                        }
                      >
                        {scheduled.project?.job_code ??
                          scheduled.project?.name ??
                          t("clock.todaysJob")}
                      </button>
                    </div>
                  </div>
                )}

                {/* Recent jobs chips */}
                {(recents.data?.length ?? 0) > 0 && (
                  <div className="clock-chip-row-wrap">
                    <p className="clock-row-label">{t("clock.label.recentJobs")}</p>
                    <div className="clock-chip-row">
                      {(recents.data ?? []).map((r) => {
                        const selected = pickProjectId === r.projectId;
                        return (
                          <button
                            key={r.projectId}
                            type="button"
                            className={selected ? "clock-chip current" : "clock-chip"}
                            onClick={() => {
                              setPickProjectId(r.projectId);
                              if (r.costCodeId) setPickCostCodeId(r.costCodeId);
                            }}
                          >
                            {r.jobCode || r.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Searchable full project list */}
                <button
                  type="button"
                  className="clock-list-toggle"
                  onClick={() => setShowFullList((v) => !v)}
                >
                  {showFullList ? t("clock.label.hideJobList") : t("clock.label.chooseDifferentJob")}
                </button>
                {showFullList && (
                  <div className="clock-picker">
                    <input
                      className="clock-search"
                      placeholder={t("clock.search.jobs")}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    <div className="clock-project-list">
                      {filteredProjects.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className={
                            pickProjectId === p.id
                              ? "clock-project-item selected"
                              : "clock-project-item"
                          }
                          onClick={() => setPickProjectId(p.id)}
                        >
                          <span className="clock-project-code">{p.job_code}</span>
                          <span className="clock-project-name">{p.name}</span>
                        </button>
                      ))}
                      {filteredProjects.length === 0 && (
                        <p className="muted">{t("clock.search.noJobs", { q: search })}</p>
                      )}
                    </div>
                  </div>
                )}

                {/* Cost code — full label so the worker sees exactly what
                    they're charging to, not just the bare code. */}
                <p className="clock-row-label">{t("clock.label.costCode")}</p>
                <div className="clock-costcode-list">
                  {(costCodes.data ?? []).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={
                        pickCostCodeId === c.id
                          ? "clock-costcode-item selected"
                          : "clock-costcode-item"
                      }
                      onClick={() => setPickCostCodeId(c.id)}
                    >
                      <span className="clock-costcode-code">
                        {c.code} — {c.label}
                      </span>
                      {c.description && (
                        <span className="clock-costcode-desc">{c.description}</span>
                      )}
                    </button>
                  ))}
                </div>

                {/* Your assigned windows on this job — pick one and the same
                    tap that clocks you in starts its install clock too. */}
                {!shift && projectOpenings.length > 0 && (
                  <div className="clock-chip-row-wrap">
                    <p className="clock-row-label">
                      Start on your assigned window (optional)
                    </p>
                    <div className="clock-chip-row" style={{ flexWrap: "wrap" }}>
                      {projectOpenings.slice(0, 12).map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          className={
                            pickOpeningId === o.id ? "clock-chip current" : "clock-chip"
                          }
                          onClick={() =>
                            setPickOpeningId((v) => (v === o.id ? "" : o.id))
                          }
                        >
                          {o.opening_code}
                          {o.label ? ` · ${o.label}` : ""}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                </>}

                {/* Sign today's toolbox talk right here — the whole morning
                    checklist in one sheet. Hidden once signed (or when no talk
                    exists today). */}
                {!shift && !startPaidToolbox && profileId && todayTalk.data && toolboxDone.isSuccess &&
                  !toolboxDone.data && (
                    <ToolboxSignCard
                      key={`${todayTalk.data.id}:${todayTalk.data.for_day ?? ""}`}
                      profileId={profileId}
                      talk={todayTalk.data}
                    />
                  )}
                {!shift && Boolean(toolboxDone.data) &&
                  (toolboxDone.pending ? (
                    /* Signed on this phone, not in Forge yet — or refused. */
                    <ToolboxSignStatus done={toolboxDone} />
                  ) : (
                    /* SAFETY / toolbox — Spanish flagged for bilingual review. */
                    !workdayStart && <p className="clock-pick-summary">{t("clock.toolbox.signed")}</p>
                  ))}

                {/* Optional note the worker can add for the office. */}
                <label className="clock-row-label" htmlFor="clock-note">
                  {t("clock.label.notesOffice")}
                </label>
                <VoiceTextarea
                  id="clock-note"
                  className="clock-note-input"
                  rows={3}
                  maxLength={1000}
                  placeholder={t("clock.notePlaceholder")}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />

                {pickedOpening && !toolboxOk && (
                  <p className="error" style={{ margin: "4px 0 0" }}>
                    Sign today's toolbox talk above to start on{" "}
                    {pickedOpening.opening_code} — or unselect it to just clock in.
                  </p>
                )}
                {/* SAFETY / toolbox — the clock-in gate, plainly. Only when no
                    window is picked; the picked-window hint above covers that. */}
                {clockInBlockedByToolbox && !pickedOpening && (
                  <p className="error" style={{ margin: "4px 0 0" }}>
                    {t("clock.toolbox.signToClockIn")}
                  </p>
                )}
                {workdayStart && !selectedCostCodeId && !costCodes.isPending && (
                  <p role="alert">{costCodes.isError ? formatApiError(costCodes.error) : t("clock.error.noCostCodes")}</p>
                )}
                <div className="clock-start-actions">
                  {pickedProject && !initialPick?.workdaySwitch && (
                    <p className="clock-pick-summary">
                      {mode === "switch" ? t("clock.summaryTo") : t("clock.summaryOn")}
                      <strong>{pickedProject.job_code}</strong> · {pickedProject.name}
                      {!workdayStart && pickCostCodeId &&
                        (() => {
                          const cc = (costCodes.data ?? []).find(
                            (c) => c.id === pickCostCodeId,
                          );
                          return cc ? ` · ${cc.code} — ${cc.label}` : "";
                        })()}
                    </p>
                  )}
                  <button
                    type="button"
                    className="clock-btn primary big"
                    disabled={busy || !canStart}
                    onClick={() => (mode === "switch" ? doSwitch.mutate() : doStart.mutate())}
                  >
                    {mode === "switch" ? (
                      doSwitch.isPending ? (
                        t("clock.action.switching")
                      ) : (
                        <>
                          <ArrowLeftRight size={18} aria-hidden /> {t("clock.action.switchProject")}
                        </>
                      )
                    ) : doStart.isPending ? (
                      t("clock.action.clockingIn")
                    ) : (
                      <>
                        <Play size={18} aria-hidden />{" "}
                        {startPaidToolbox ? t("clock.action.startToolboxTalk") : pickedOpening && toolboxOk
                          ? t("clock.action.startOn", { code: pickedOpening.opening_code })
                          : canResume
                            ? t("clock.action.resumeOn", {
                                job: resumeJob?.jobCode || resumeJob?.name || "",
                              })
                            : t("clock.action.startClock")}
                      </>
                    )}
                  </button>
                </div>
                {mode === "switch" && (
                  <button type="button" className="clock-cancel" onClick={() => initialPick?.workdaySwitch ? onClose() : setMode("main")}>
                    {t("clock.action.cancel")}
                  </button>
                )}
              </>
            }
          </div>
        )}
        </>}
      </div>
    </div>
  );
}
