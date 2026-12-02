import { startVoiceRecording, voiceFilename, type VoiceRecording } from "../../lib/voiceRecording";
import { VoiceTextarea } from "../../components/voice/VoiceTextarea";
import { BackChip } from "../../components/BackChip";
import { SavedCopyNotice } from "../../components/offline/SavedCopyNotice";
import { useSavedCopy } from "../../lib/offline/useSavedCopy";
import { useT } from "../../lib/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Link2 } from "lucide-react";
import { type BeforeAfterValue } from "../../components/PhotoCaptureSheet";
import { signedInEmail, signInMark } from "../../lib/signedIn";
import {
  findWindowByCode,
  findWindowBySerial,
  getWindowByWindowId,
  searchUnits,
} from "../../lib/api";
import {
  confirmOpening,
  addJobNote,
  addOpeningNote,
  assignWindowToOpening,
  clearOpeningFlag,
  flagOpening,
  getMyProfile,
  getOpening,
  getTypeBrainStats,
  listMarkSpecs,
  listMyOpeningsAllJobs,
  listOpeningNotes,
  listUndoneInstalls,
  quickCheckRoughOpening,
  setOpeningCondition,
  setRoughOpening,
  undoInstall,
  synthesizeTypeTips,
  generateHowto,
  listProfiles,
} from "../../lib/install/api";
import { rankAssignCandidates } from "../../lib/install/assignRank";
import { pickNextOpening } from "../../lib/install/nextOpening";
import { submitBlockersLine } from "../../lib/install/submitGate";
import { autoOpenBeforeSlot } from "../../lib/install/beforePhotoGate";
import {
  creditChoices,
  creditToSend,
  defaultCredit,
  shouldAskWhoInstalled,
} from "../../lib/install/credit";
import {
  flashingOutstanding,
  listOpeningPhases,
  setOpeningNeedsFlashing,
} from "../../lib/install/phases";
import { computeInstallPoints } from "../../lib/points";
import {
  blockedUnits,
  laborBreakdown,
  listOpeningSessions,
  listSessionsForOpenings,
  pressRedo,
  blockUnit,
  chainGraceRemainingMs,
  reattributeSession,
  startUnitSession,
} from "../../lib/install/sessions";
import { checkFit, isInstallReadyStatus, readyToInstall, smallest } from "../../lib/install/fit";
import {
  framingIssueNote,
  requiredMidHeightCount,
  roFailures,
  roVerdicts,
  type RoCheckId,
  type RoJudgment,
} from "../../lib/install/roCheck";
import {
  canStartInstall,
  clockEligibility,
  installTimer,
  isClockGateError,
  isToolboxGateError,
  recordedMinutes,
  resolveStartedAt,
} from "../../lib/install/installTimer";
import {
  forgetLocalStart,
  recallLocalStart,
  rememberLocalStart,
} from "../../lib/install/installStart";
import {
  getOpenShift,
  isOnTheClock,
  startBreak,
  type BreakType,
} from "../../lib/timeclock";
import { useToolboxToday } from "../../lib/useToolboxGate";
import { useClock } from "../../lib/clockContext";
import { useEffectiveRole } from "../../lib/useEffectiveRole";
import {
  submitInstallViaOutbox,
} from "../../lib/install/installOutbox";
import {
  initTranscriptionAutoRetry,
  pendingTranscriptionCount,
  retryTranscriptions,
} from "../../lib/install/transcriptions";
import { pendingMediaCount, subscribe as subscribeOutbox } from "../../lib/offline/outbox";
import {
  isForemanPlus,
  isSupervisorPlus,
  openingStatusLabel,
  type MemoTopics,
} from "../../lib/install/types";
import type { DataOffKind } from "../../lib/install/dataOff";
import { claimUnsavedWork } from "../../lib/pwa/unsavedWork";
import { formatInches, indexSpecsByMark, specForOpeningCode } from "../../lib/install/specs";
import { SpecCard } from "../../components/install/SpecCard";
import { PartsPanel } from "../../components/install/PartsPanel";
import { MissingSpecNotice } from "../../components/install/MissingSpecNotice";
// Loaded when "Unit details" is tapped: this sheet is in the chunk every phone
// downloads first, and the details panel (with the plan and unit-state code
// behind it) put that chunk over its budget.
const AgendaUnitDetails = lazy(() => import("../work/AgendaUnitDetails").then(module => ({ default: module.AgendaUnitDetails })));
import { unitSourceMark } from "../../lib/install/unitDetails";
import { unitNominalSize } from "../../lib/install/unitSize";
import { typeCodeLabel } from "../../lib/catalogTypes";
import { UnitFactsCard } from "../../components/install/UnitFactsCard";
import { OpeningMoved } from "../../components/install/OpeningMoved";
import { rememberOpening } from "../../lib/install/staleOpening";
import { useRealtimeOpenings } from "../../lib/useRealtimeOpenings";
import { createIssue, listProjectIssues, resolveIssue } from "../../lib/issues";
import type { QrPayload } from "../../lib/qr";
import { resolveWindowFromScan } from "../../lib/scanResolve";
import { formatApiError } from "../../lib/install/errors";
import { pushToast } from "../../lib/toast";
import { showUndoToast } from "../../lib/undoToast";
import { sendPush } from "../../lib/permissions/pushServer";
import { Sheet } from "../../components/ui/Sheet";
import { CheckStage } from "./sheet/CheckStage";
import { InstallStage } from "./sheet/InstallStage";
import { CaptureStage } from "./sheet/CaptureStage";
import { SheetMore, type SheetMoreProps } from "./sheet/SheetMore";
import { sheetStageLabel, SHEET_STAGES, type SheetStage } from "../../lib/install/sheetStages";

const windowLookups = { getWindowByWindowId, findWindowByCode, findWindowBySerial };

const READY_LABEL: Record<string, string> = {
  ready: "READY TO INSTALL",
  blocked: "DO NOT INSTALL",
  incomplete: "CHECKS INCOMPLETE",
};

/**
 * A status line for the user, carrying its own tone instead of one guessed
 * from its first word. That guess (a regex against the message text, below)
 * is the bug this replaces: "Redo filed" and "Marked damaged" both matched no
 * recognized prefix and rendered in the error class, so an installer reading
 * a red confirmation for something that had just succeeded tapped again.
 * `null` clears the line.
 */
type SheetMessage = { text: string; tone: "ok" | "error" } | null;

export function OpeningSheet() {
  const t = useT();
  const { projectId = "", openingId = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  // The map's "Record install for…" preset (wave Y, Y3). A profile id, not a
  // person's details — the same class of internal id the route already carries.
  const presetCredit = searchParams.get("credit");
  // Set when we recovered a dead opening link and sent them here instead.
  const movedFrom = (location.state as { movedFrom?: string } | null)
    ?.movedFrom;

  const { effectiveRole } = useEffectiveRole();

  const [scanOpen, setScanOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [message, setMessage] = useState<SheetMessage>(null);
  // Post-install "spam-through" modal (installers) + start-of-task gate error.
  const [doneModal, setDoneModal] = useState(false);
  const [startGateError, setStartGateError] = useState<string | null>(null);
  // The gate refused for the SIGNATURE, not the clock: under the paid-time
  // rule a person is on the clock before the talk is signed, so the banner
  // must not say "not on the clock" or offer the clock as the fix.
  const [startGateTalk, setStartGateTalk] = useState(false);

  const [recording, setRecording] = useState(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const recorderRef = useRef<VoiceRecording | null>(null);
  const micRequest = useRef<AbortController | null>(null);
  const [recordingStarting, setRecordingStarting] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  useEffect(() => () => { micRequest.current?.abort(); recorderRef.current?.cancel(); }, []);
  useEffect(() => {
    if (!audioBlob) { setAudioUrl(null); return; }
    const url = URL.createObjectURL(audioBlob); setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audioBlob]);

  // When work began, as this device knows it. The server's stamp is the
  // authority; this only carries a start made with no signal. Seeded from
  // device memory so a reload mid-install does not lose the elapsed time.
  const [localStartedAt, setLocalStartedAt] = useState<string | null>(() =>
    recallLocalStart(openingId),
  );
  const [now, setNow] = useState(() => Date.now());

  const [photos, setPhotos] = useState<BeforeAfterValue>({ before: null, after: null });
  const [video, setVideo] = useState<File | null>(null);
  const [stage, setStage] = useState<SheetStage>("check");
  // The hand-typed minutes era ended with sessions (spec .scratch/sessions);
  // these stay only to feed recordedMinutes' points estimate untouched-mode.
  const [minutes] = useState("");
  const [minutesTouched] = useState(false);
  const [grade, setGrade] = useState<number | null>(null);
  // Wave Y: who the install gets filed under. Null means "not answered yet",
  // and the effect below seeds it from the assignee the first time the
  // question is worth asking. A map "Record install for…" tap arrives with the
  // person already chosen in the URL.
  const [creditedTo, setCreditedTo] = useState<string | null>(null);
  const [topics, setTopics] = useState<Partial<MemoTopics>>({});
  const [pending, setPending] = useState(0);
  const [transcribing, setTranscribing] = useState(0);

  // Rough-opening + condition local inputs
  const [roW, setRoW] = useState<string[]>(["", "", ""]);
  const [roH, setRoH] = useState<string[]>(["", ""]);
  const [roDiag, setRoDiag] = useState<string[]>(["", ""]);
  const [roJudge, setRoJudge] = useState<Record<RoCheckId, RoJudgment>>({
    square: null,
    width: null,
    height: null,
  });
  const [conditionNote, setConditionNote] = useState("");
  const [jobNoteText, setJobNoteText] = useState("");
  const [complicationText, setComplicationText] = useState("");
  const [noteText, setNoteText] = useState("");

  // Everything captured on this screen lives in the state above and NOWHERE
  // else until submit hands it to the outbox, which is the point it becomes
  // durable in IndexedDB. Photos and the voice memo are the worst case: they
  // exist only as in-memory blobs, so a reload before submit loses them for
  // good. Claiming here stops the PWA update flow from auto-reloading over an
  // installer mid-opening; they get the "new version" banner instead and choose
  // their own moment. See lib/pwa/updateCore.ts.
  const hasCapture =
    audioBlob !== null ||
    photos.before !== null ||
    photos.after !== null ||
    video !== null ||
    grade !== null ||
    minutesTouched ||
    conditionNote.trim() !== "" ||
    jobNoteText.trim() !== "" ||
    complicationText.trim() !== "" ||
    noteText.trim() !== "" ||
    roW.some((v) => v.trim() !== "") ||
    roH.some((v) => v.trim() !== "");

  useEffect(() => {
    if (!hasCapture) return;
    return claimUnsavedWork();
  }, [hasCapture]);

  const refreshStatus = () => {
    pendingMediaCount().then(setPending).catch(() => {});
    pendingTranscriptionCount().then(setTranscribing).catch(() => {});
  };

  useEffect(() => {
    // The transcript retry stays with this sheet on purpose — see
    // lib/install/transcriptions.ts for why the pill does not start it.
    initTranscriptionAutoRetry();
    refreshStatus();
    // The media rides the global outbox now, which announces every change —
    // so "N upload(s) waiting for signal" falls as they go, instead of
    // freezing at whatever it said when the sheet opened.
    return subscribeOutbox(() => {
      pendingMediaCount().then(setPending).catch(() => {});
    });
  }, []);

  const [showUnitDetails, setShowUnitDetails] = useState(false);
  const opening = useQuery({
    queryKey: ["opening", openingId],
    queryFn: () => getOpening(openingId),
  });
  const savedCopy = useSavedCopy(opening, "opening");

  // Who's on the crew — only so a data-off flag can say whose it is by name
  // rather than by a uuid nobody recognises. Shared query key, so it rides
  // whatever the rest of the app has already fetched.
  const crew = useQuery({ queryKey: ["profiles"], queryFn: listProfiles });

  // Stream this job's openings so a phone left open on a window notices when
  // the office reloads the plans, instead of holding a dead id until someone
  // thinks to reload the page.
  useRealtimeOpenings(projectId);

  // Restore the saved checklist so a revisit shows exactly what was judged -
  // and a fixer can flip Bad back to Good. Seeded once per opening; typing in
  // progress is never clobbered by a background refetch.
  const roSeededRef = useRef<string | null>(null);
  useEffect(() => {
    const loaded = opening.data;
    if (!loaded || roSeededRef.current === loaded.id) return;
    roSeededRef.current = loaded.id;
    const saved = loaded.ro_check;
    if (!saved) return;
    const strs = (a: (string | number | null)[] | undefined, n: number) =>
      Array.from({ length: n }, (_, i) => {
        const v = a?.[i];
        return v == null || v === "" ? "" : String(v);
      });
    setRoDiag(strs(saved.diagonals, 2));
    setRoW(strs(saved.widths, 3));
    // However many height points this check was saved with - 2 for every
    // check before the mid-span rule, maybe more since. The grow-to-fit
    // effect below adds any further slot a wide opening now requires.
    setRoH(strs(saved.heights, Math.max(2, saved.heights?.length ?? 2)));
    setRoJudge({
      square: saved.judgments?.square ?? null,
      width: saved.judgments?.width ?? null,
      height: saved.judgments?.height ?? null,
    });
  }, [opening.data]);

  // The code is what survives a re-extract; the id does not. Remembering it
  // per-device is what lets a dead link find the same window on the new plans.
  useEffect(() => {
    const loaded = opening.data;
    if (loaded) rememberOpening(loaded.id, loaded.project_id, loaded.opening_code);
  }, [opening.data]);

  const myProfile = useQuery({ queryKey: ["myProfile"], queryFn: getMyProfile });

  // Installer's assignments across all jobs — precomputed so tapping "Next one"
  // after an install is instant (sub-5s loop goal).
  const myOpenings = useQuery({
    queryKey: ["myOpenings", myProfile.data?.id],
    queryFn: () => listMyOpeningsAllJobs(myProfile.data!.id),
    enabled: Boolean(myProfile.data?.id),
  });

  // The app-wide clock, the very same shift the nav bar's timer counts — so
  // "on the clock" means one thing everywhere, and Lunch/Break can start a
  // break without a round-trip.
  const clock = useClock();

  // A signature still on this phone counts (offline toolbox signing): unit
  // work opens the moment the talk is signed, signal or none.
  const toolboxToday = useToolboxToday(myProfile.data?.id);

  // The gate the banner shows AND the gate the timer obeys, read from the same
  // place so the screen can never say "you can't start this" over a running
  // clock. These are the same two conditions start_opening_work enforces
  // server-side, asked up front instead of discovered by a failed call.
  const eligibility = clockEligibility({
    clockedIn: isOnTheClock(clock.shift),
    toolboxSigned: Boolean(toolboxToday.data),
    resolved: Boolean(clock.profileId) && !clock.loading && toolboxToday.isSuccess,
  });

  const isInstaller = !isForemanPlus(effectiveRole);

  // Live session-blocks for my queue (grilled Q4): the chain must never
  // propose a window that's sitting blocked.
  const myQueueIds = useMemo(
    () =>
      (myOpenings.data ?? [])
        .filter((o) => o.status !== "installed")
        .map((o) => o.id),
    [myOpenings.data],
  );
  const queueBlockSessions = useQuery({
    queryKey: ["myOpeningBlocks", myQueueIds.join(",")],
    queryFn: () => listSessionsForOpenings(myQueueIds),
    enabled: myQueueIds.length > 0,
  });
  const queueBlockedIds = useMemo(
    () =>
      new Set(blockedUnits(queueBlockSessions.data ?? []).map((b) => b.openingId)),
    [queueBlockSessions.data],
  );

  // The single next window to jump to (excludes this one; ready-first ordering).
  const nextOpening = useMemo(
    () => pickNextOpening(myOpenings.data ?? [], openingId, queueBlockedIds),
    [myOpenings.data, openingId, queueBlockedIds],
  );

  const goToNext = (chainedAt?: string | null) => {
    if (nextOpening) {
      // The CHAIN (spec .scratch/sessions): finish_unit already started the
      // next unit's session server-side in the same transaction — the sheet
      // arrives with the clock running and shows the 5-minute "change?"
      // banner instead of asking for a tap. When the chain didn't run (the
      // outbox held the finish offline, or the next unit refused its gate),
      // the sheet's normal Start button is simply there as always.
      navigate(`/projects/${nextOpening.project_id}/opening/${nextOpening.id}`, {
        state: chainedAt ? { chainedAt } : { carryStart: true },
      });
    } else {
      navigate("/");
    }
  };

  // When work genuinely began. Server first: `work_started_at` is only ever
  // stamped for someone with an open shift and a signed toolbox talk, so its
  // presence is itself proof this time was earned on the clock — and it
  // outlives a refresh, a new phone, and this component.
  const startedAt = resolveStartedAt(opening.data?.work_started_at, localStartedAt);
  const timer = installTimer({ eligibility: eligibility.status, startedAt, now });

  // The figure that is actually recorded, scored against par time and paid on.
  // Null when we timed nothing and nobody typed anything — an install with no
  // duration must not be filed as an install that took zero minutes.
  const submittedMinutes = recordedMinutes({
    touched: minutesTouched,
    manual: minutes,
    timer,
  });

  // Phases: work on this opening that isn't the install (flashing today).
  // One project-level query so the map and every sheet share a cache entry.
  const phases = useQuery({
    queryKey: ["openingPhases", projectId],
    queryFn: () => listOpeningPhases(projectId),
  });
  // Left UNDEFINED while the phase read has not answered, on purpose: the
  // gate below reads that as "not known yet" rather than "flashing owed".
  // `?? []` here would make a phone that could not reach the phase table say
  // a flashed unit still owes flashing — see flashingOutstanding's comment.
  const myPhases = phases.data?.filter((p) => p.opening_id === openingId);
  const flashing = myPhases?.find((p) => p.kind === "flashing") ?? null;
  const flashingBlocked = opening.data
    ? flashingOutstanding(opening.data, myPhases)
    : false;

  // No partial submits: an install is filed with its proof (after photo +
  // quality grade) or it is not filed. See lib/install/submitGate.ts.
  //
  // Flashing joined this gate on 2026-09-02: the server has always refused
  // `finish_unit` on a unit that still owes flashing, but the screen used to
  // let you tap Submit anyway and then blame the network for the refusal.
  const submitBlockedBy = submitBlockersLine({
    grade,
    hasAfterPhoto: photos.after !== null,
    flashingOwed: flashingBlocked,
  });

  // --- Who installed this? (wave Y, Y2) ------------------------------------
  // Only asked when the unit is on somebody ELSE'S list. Finishing your own
  // work stays one tap, which is the overwhelming majority of finishes and the
  // thing that must not get slower.
  const myId = myProfile.data?.id ?? null;
  const askWhoInstalled = shouldAskWhoInstalled({
    meId: myId,
    assignedTo: opening.data?.assigned_to ?? null,
  });
  const creditPeople = useMemo(
    () =>
      creditChoices({
        meId: myId,
        assignedTo: opening.data?.assigned_to ?? null,
        canCreditAnyone: isForemanPlus(effectiveRole),
        crew: (crew.data ?? [])
          .filter((p) => p.active)
          .map((p) => ({ id: p.id, name: p.display_name ?? p.id.slice(0, 8), role: p.role })),
      }),
    [myId, opening.data?.assigned_to, effectiveRole, crew.data],
  );
  // Shown whenever somebody OTHER than the person holding the phone is about to
  // be credited — the unit being on their list, or the map having named them on
  // the way in. A credit nobody can see is a credit nobody can correct, and the
  // map's "Record install for…" arrives with one already made.
  const showCreditPicker =
    creditPeople.length > 1 &&
    (isForemanPlus(effectiveRole) || askWhoInstalled || (creditedTo != null && creditedTo !== myId));
  // Seed once the answer is knowable: the person the map named if there is
  // one, otherwise the assignee. Left alone afterwards so a deliberate change
  // is never quietly overwritten by a refetch.
  useEffect(() => {
    if (creditedTo || creditPeople.length === 0) return;
    if (presetCredit && creditPeople.some((c) => c.id === presetCredit)) {
      setCreditedTo(presetCredit);
      return;
    }
    if (!askWhoInstalled) return;
    setCreditedTo(
      defaultCredit({
        meId: myId,
        assignedTo: opening.data?.assigned_to ?? null,
        choices: creditPeople,
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creditPeople, presetCredit, askWhoInstalled]);
  // Undo an install from the window itself (foreman+): required reason,
  // nothing lost - the event is voided, never deleted.
  const [undoReason, setUndoReason] = useState("");
  const [undoOpen, setUndoOpen] = useState(false);
  // Always loaded: the history matters MOST after an undo, when the status
  // is no longer "installed". Cheap filtered query; empty for most windows.
  const undoHistory = useQuery({
    queryKey: ["undoneInstalls", openingId],
    queryFn: () => listUndoneInstalls(openingId),
  });
  // Notes: visible on every stage, so loaded unconditionally like the
  // history above. The point (owner ask, 2026-08-21) is explaining why one
  // window took much longer than expected - worth reading at any status.
  const openingNotes = useQuery({
    queryKey: ["openingNotes", openingId],
    queryFn: () => listOpeningNotes(openingId),
  });
  const undo = useMutation({
    mutationFn: () => undoInstall(openingId, undoReason.trim()),
    onSuccess: () => {
      setUndoOpen(false);
      setUndoReason("");
      setMessage({
        text: "Install undone - every record kept. The unit is back on the list.",
        tone: "ok",
      });
      refresh();
      void queryClient.invalidateQueries({ queryKey: ["undoneInstalls", openingId] });
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // The unit's true cost line (CONTEXT.md labor-minutes): sessions +
  // flashing, rework separate. Only fetched once installed.
  const unitSessions = useQuery({
    queryKey: ["openingSessions", openingId],
    queryFn: () => listOpeningSessions(openingId),
    enabled: opening.data?.status === "installed",
  });
  const crewTime =
    opening.data?.status === "installed"
      ? laborBreakdown(unitSessions.data ?? [], flashing?.minutes ?? null)
      : null;

  // Redo (spec .scratch/sessions): press → foreman push → back in play.
  const [redoSheetOpen, setRedoSheetOpen] = useState(false);
  const [redoReason, setRedoReason] = useState("");
  const doRedo = useMutation({
    mutationFn: () => pressRedo(openingId, redoReason.trim()),
    onSuccess: async () => {
      setRedoSheetOpen(false);
      setRedoReason("");
      setMessage({ text: "Redo filed — the unit is back on the list.", tone: "ok" });
      refresh();
      // Foreman notified, never asked (owner rule). Best-effort.
      try {
        const foremen = (await listProfiles()).filter(
          (p) => p.active && isForemanPlus(p.role),
        );
        if (foremen.length > 0 && opening.data) {
          await sendPush({
            profileIds: foremen.map((f) => f.id),
            title: `🔁 Redo — ${opening.data.opening_code}`,
            body: `${myProfile.data?.display_name ?? "An installer"}: ${redoReason.trim()}`,
            tag: `redo-${openingId}`,
            url: `/projects/${projectId}/opening/${openingId}`,
          });
        }
      } catch {
        /* push is best-effort */
      }
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  const toggleNeedsFlashing = useMutation({
    mutationFn: (needs: boolean) => setOpeningNeedsFlashing(openingId, needs),
    onSuccess: () => refresh(),
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // Re-read the clock only while something is actually being timed. The
  // flashing stopwatch is WATCHED (people check it mid-task), so it ticks
  // every second; the install figure only needs minutes.
  const flashingRunning = flashing?.status === "active" && !flashing.paused_at;
  useEffect(() => {
    if (!startedAt && !flashingRunning) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), flashingRunning ? 1000 : 15000);
    return () => clearInterval(id);
  }, [startedAt, flashingRunning]);

  const brain = useQuery({
    queryKey: ["typeBrain", opening.data?.window_type_id],
    queryFn: () => getTypeBrainStats(opening.data!.window_type_id!),
    enabled: Boolean(opening.data?.window_type_id),
  });

  // Rich per-mark spec (shared across this mark's openings). Best-effort read.
  const markSpecs = useQuery({
    queryKey: ["markSpecs", projectId],
    queryFn: () => listMarkSpecs(projectId),
    enabled: Boolean(projectId),
  });
  const specMark = opening.data ? unitSourceMark(opening.data) : undefined;
  const openingSpec = useMemo(
    () =>
      specForOpeningCode(
        indexSpecsByMark(markSpecs.data ?? []),
        specMark ?? undefined,
      ),
    [markSpecs.data, specMark],
  );

  // The nominal size this opening's window is supposed to be: the size on the
  // unit, then this job's spec, then the catalog type (unitNominalSize says
  // why the catalog is last). unitWidthIn also decides whether a wide opening
  // needs the extra mid-span height point(s) (owner rule, 2026-08-21) - it's
  // knowable before a single measurement is taken, which is the point.
  const nominalSize = useMemo(
    () => unitNominalSize(opening.data, openingSpec),
    [opening.data, openingSpec],
  );
  const nominalWidthIn = nominalSize.widthIn;
  const nominalHeightIn = nominalSize.heightIn;
  const requiredMids = requiredMidHeightCount(nominalWidthIn);

  // Grow the height row to match as soon as the nominal width is known.
  // Never shrinks and never touches an existing value - a narrower
  // reassignment keeps whatever was already typed rather than discarding it.
  useEffect(() => {
    const need = 2 + requiredMids;
    setRoH((cur) => {
      if (cur.length >= need) return cur;
      const left = cur[0] ?? "";
      const right = cur[cur.length - 1] ?? "";
      const mids = cur.slice(1, -1);
      while (mids.length < need - 2) mids.push("");
      return [left, ...mids, right];
    });
  }, [requiredMids]);

  // The checklist's referee: numbers judged live against the unit's size
  // (the same nominal size as above).
  const roChecklist = useMemo(() => {
    const num = (v: string) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    return roVerdicts({
      diagonals: roDiag.map(num),
      widths: roW.map(num),
      heights: roH.map(num),
      unitWidthIn: nominalWidthIn,
      unitHeightIn: nominalHeightIn,
    });
  }, [roDiag, roW, roH, nominalWidthIn, nominalHeightIn]);

  const searchResults = useQuery({
    queryKey: ["unitSearch", search],
    queryFn: () => searchUnits(search),
    enabled: search.trim().length >= 2,
  });

  const rankedSearch = useMemo(() => {
    const o = opening.data;
    return rankAssignCandidates(searchResults.data ?? [], {
      preferredTypeId: o?.window_type_id,
      projectId,
    }).slice(0, 8);
  }, [searchResults.data, opening.data, projectId]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["opening", openingId] });
    queryClient.invalidateQueries({ queryKey: ["openings", projectId] });
    queryClient.invalidateQueries({ queryKey: ["projectUnits", projectId] });
    queryClient.invalidateQueries({ queryKey: ["projectWindows", projectId] });
  };

  // Starting is a deliberate act — a tap that says "I am installing this now" —
  // and never a side effect of the sheet opening. Reading a door's specs cost
  // installers recorded minutes until this was a button.
  const beginInstall = useMutation({
    mutationFn: async () => {
      const startedNow = new Date().toISOString();
      try {
        await startUnitSession(openingId);
      } catch (e) {
        // A refusal from the gate is a real answer and stops us. No signal is
        // not: they are clocked in as far as this device knows, so let them
        // work and time it here until the outbox catches up.
        if (isClockGateError(e) || !canStartInstall(eligibility.status)) throw e;
      }
      rememberLocalStart(openingId, startedNow);
      return startedNow;
    },
    onSuccess: (startedNow) => {
      setLocalStartedAt(startedNow);
      setStartGateError(null);
      setStartGateTalk(false);
      setStage("install");
      refresh();
    },
    onError: (e) => {
      // Only a real refusal from the gate earns the banner. A dead zone is a
      // different problem and must not be dressed up as one. The signature
      // refusal gets its own words: they may well be on the clock already.
      if (isToolboxGateError(e)) {
        setStartGateTalk(true);
        setStartGateError(t("opening.action.signTalkFirst"));
      } else if (isClockGateError(e)) {
        setStartGateTalk(false);
        setStartGateError("Clock in and sign today's toolbox talk to start this task.");
      } else {
        setMessage({ text: formatApiError(e), tone: "error" });
      }
    },
  });

  // A start carried in from the previous window's "Next one" tap - that tap
  // was the deliberate act, so this sheet begins the clock itself instead of
  // asking for a second tap that, skipped, files the install untimed. It runs
  // through beginInstall: same clock-in gate, same offline manners, same
  // error banner as the Start button. Consumed exactly once, and the history
  // state is cleared as it is consumed, so a reload or a back-swipe never
  // restarts a clock by accident.
  const carriedStart = useRef(false);
  const beginCarried = beginInstall.mutate;
  useEffect(() => {
    const carried = (location.state as { carryStart?: boolean } | null)?.carryStart;
    if (!carried || carriedStart.current) return;
    if (!opening.data || opening.data.status === "installed") return;
    if (startedAt) return; // already running or resumed - nothing to start
    carriedStart.current = true;
    navigate(location.pathname, { replace: true, state: {} });
    beginCarried();
  }, [location.state, location.pathname, opening.data, startedAt, navigate, beginCarried]);

  // The CHAIN banner: finish_unit started this unit's session server-side;
  // for 5 minutes the hand-off stays redirectable (spec .scratch/sessions).
  const [chainedAt, setChainedAt] = useState<string | null>(null);
  const [chainPickerOpen, setChainPickerOpen] = useState(false);
  useEffect(() => {
    const st = (location.state as { chainedAt?: string } | null)?.chainedAt;
    if (!st) return;
    navigate(location.pathname, { replace: true, state: {} });
    setChainedAt(st);
    // The chained session stamped work_started_at — pull it in.
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, location.pathname, navigate]);
  const chainGraceLeft = chainedAt ? chainGraceRemainingMs(chainedAt, now) : 0;

  // The camera that opens itself on a chained arrival — see
  // lib/install/beforePhotoGate.ts. It opens ONCE per visit, and the memory of
  // that has to live out here rather than inside the card: the card is part of
  // step 1, so tapping to "2. Install" and back would remount it and hand it a
  // fresh guard, and the camera would take over the screen again every time.
  // Nothing here touches the clock: the chain's grace, and the rule that Finish
  // never stops the clock, are exactly as they were.
  const beforeAutoOpenSpent = useRef(false);
  const beforeCardAutoOpen = autoOpenBeforeSlot({
    chainedAt,
    hasBeforePhoto: photos.before !== null,
    autoOpenSpent: beforeAutoOpenSpent.current,
  });
  const redirectChain = useMutation({
    mutationFn: (targetId: string) => reattributeSession(targetId),
    onSuccess: (_s, targetId) => {
      const target = (myOpenings.data ?? []).find((o) => o.id === targetId);
      setChainPickerOpen(false);
      setChainedAt(null);
      if (target) {
        navigate(`/projects/${target.project_id}/opening/${target.id}`, {
          state: { chainedAt: new Date().toISOString() },
        });
      }
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // BLOCK: the first-class exit (spec .scratch/sessions) — reason sheet,
  // issue link/auto-create server-side, then the same hand-off as finish.
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockOther, setBlockOther] = useState("");
  const doBlock = useMutation({
    mutationFn: (reason: string) =>
      blockUnit({
        openingId,
        reason,
        nextOpeningId: nextOpening?.id ?? null,
      }),
    onSuccess: () => {
      setBlockOpen(false);
      pushToast("Blocked — the reason is on the board.");
      refresh();
      goToNext(nextOpening ? new Date().toISOString() : null);
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  const assign = useMutation({
    mutationFn: async (windowUuid: string) =>
      assignWindowToOpening(openingId, windowUuid),
    onSuccess: () => {
      setMessage({ text: "Unit assigned.", tone: "ok" });
      setScanOpen(false);
      setSearch("");
      refresh();
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // Any scanned label (window id / short code / serial) resolves to one unit,
  // which we then assign to this opening. A slot label is nudged back.
  const assignFromScan = async (payload: QrPayload) => {
    try {
      const res = await resolveWindowFromScan(payload, windowLookups);
      if (res.status === "ok") {
        assign.mutate(res.unit.id);
      } else if (res.status === "not-found") {
        setMessage({ text: `No unit found for "${res.query}".`, tone: "error" });
      } else {
        setMessage({ text: "That's a slot label — scan a unit label.", tone: "error" });
      }
    } catch (e) {
      setMessage({ text: formatApiError(e), tone: "error" });
    }
  };

  // Typed entry accepts a 6-char code or a serial (the RPC handles both).
  const assignByCode = async (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    await assignFromScan({ kind: "windowCode", code: value });
  };

  const saveRo = useMutation({
    mutationFn: async () => {
      const w = smallest(roW.map((v) => Number(v)));
      const h = smallest(roH.map((v) => Number(v)));
      if (w == null || h == null) {
        throw new Error("Enter at least one width and one height measurement.");
      }
      await setRoughOpening(openingId, w, h, {
        judgments: roJudge,
        diagonals: roDiag,
        widths: roW,
        heights: roH,
      });

      // The checklist's teeth: a Bad tap - or numbers that prove a problem
      // even under a Good tap - files ONE framing issue, labeled with the
      // window, deduped against an open one so re-saving never spams the
      // framer's list.
      const failures = roFailures(roChecklist, roJudge);
      const existing = await listProjectIssues(projectId);
      const openFraming = existing.filter(
        (i) => i.opening_id === openingId && i.kind === "framing" && i.status === "open",
      );
      if (failures.length === 0) {
        // The full circle: framing fixed, checklist re-run all good - the
        // issue closes itself instead of waiting for someone to remember.
        for (const i of openFraming) await resolveIssue(i.id);
        return { filed: false, resolved: openFraming.length > 0 };
      }
      if (openFraming.length === 0) {
        await createIssue({
          projectId,
          openingId,
          kind: "framing",
          urgency: "urgent",
          note: framingIssueNote(opening.data?.opening_code ?? "?", failures, roJudge),
        });
      }
      return { filed: openFraming.length === 0, resolved: false };
    },
    onSuccess: (r) => {
      setMessage({
        text: r.filed
          ? "Rough opening saved — framing issue filed for this unit."
          : r.resolved
            ? "Rough opening saved — all good, framing issue resolved."
            : "Rough opening saved.",
        tone: "ok",
      });
      refresh();
      void queryClient.invalidateQueries({ queryKey: ["projectIssues", projectId] });
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // The fast path beside the thorough one (owner, 2026-09-02). It files no
  // framing issue and resolves none: there is nothing measured to judge, and a
  // thumbs-up must never close an issue a tape measure opened. Real numbers
  // saved afterward clear the flag server-side, so this can only ever be the
  // answer for an opening nobody has measured.
  const quickCheckRo = useMutation({
    mutationFn: () => quickCheckRoughOpening(openingId),
    onSuccess: () => {
      setMessage({ text: "Quick check saved — rough opening marked good.", tone: "ok" });
      refresh();
    },
    // The server refuses a quick check on an opening that already carries
    // numbers, and the only way this phone offered the button is that it is
    // holding a row from before somebody measured (bad signal, PWA cache). Read
    // the opening again on the way out, so the sheet shows those numbers rather
    // than leaving a tap that can only fail again.
    onError: (e) => {
      setMessage({ text: formatApiError(e), tone: "error" });
      refresh();
    },
  });

  // Pick 12: setOpeningCondition is its own inverse — a real setter, so
  // "undo" is simply calling it again with whatever condition and note it
  // carried before this tap (captured here, before the write). The toast
  // replaces the inline confirmation line (one voice).
  const saveCondition = useMutation({
    mutationFn: (args: {
      condition: "ok" | "damaged";
      priorCondition: "unknown" | "ok" | "damaged";
      priorNote: string | null;
    }) => setOpeningCondition(openingId, args.condition, conditionNote || null),
    onSuccess: (_data, args) => {
      refresh();
      showUndoToast({
        message:
          args.condition === "damaged" ? "Marked damaged — office flagged." : "Condition OK.",
        undo: async () => {
          await setOpeningCondition(openingId, args.priorCondition, args.priorNote);
          refresh();
        },
      });
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // "Data off" (wave E): a reason and, when there is one, a note. The reason is
  // the part that can be counted, which is the whole point — a free-text flag
  // could never tell "wrong size" from "came mirrored".
  const flag = useMutation({
    mutationFn: (args: { kind: DataOffKind; note: string }) =>
      flagOpening(openingId, args.note || null, args.kind),
    onSuccess: () => {
      setMessage({ text: t("dataoff.saved"), tone: "ok" });
      refresh();
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  const clearFlag = useMutation({
    mutationFn: () => clearOpeningFlag(openingId),
    onSuccess: () => {
      setMessage({ text: t("dataoff.cleared"), tone: "ok" });
      refresh();
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  const postJobNote = useMutation({
    mutationFn: (note: string) => addJobNote(projectId, note),
    onSuccess: () => {
      setMessage({ text: "Site note sent to the lead.", tone: "ok" });
      setJobNoteText("");
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  const addNote = useMutation({
    mutationFn: (body: string) => addOpeningNote(openingId, body),
    onSuccess: () => {
      setNoteText("");
      void queryClient.invalidateQueries({ queryKey: ["openingNotes", openingId] });
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // Escalate a complication straight to the foreman as an urgent issue.
  const complication = useMutation({
    mutationFn: (note: string) =>
      createIssue({
        projectId,
        openingId,
        kind: "complication",
        urgency: "urgent",
        note: note || null,
      }),
    onSuccess: () => {
      setMessage({ text: "Complication sent to your foreman.", tone: "ok" });
      setComplicationText("");
      queryClient.invalidateQueries({ queryKey: ["projectIssues", projectId] });
      queryClient.invalidateQueries({ queryKey: ["issues"] });
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // Damaged unit blocks install: ensure the foreman has an issue, then let the
  // installer move on to their next opening instead of being stuck.
  const skip = useMutation({
    mutationFn: async () => {
      // A damaged unit already opened a damage issue via set_opening_condition;
      // otherwise open a complication so nothing is silently skipped.
      if (opening.data?.condition !== "damaged") {
        await createIssue({
          projectId,
          openingId,
          kind: "complication",
          urgency: "urgent",
          note: `Skipped: ${conditionNote || "blocked at opening"}`,
        });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projectIssues", projectId] });
      queryClient.invalidateQueries({ queryKey: ["issues"] });
      queryClient.invalidateQueries({ queryKey: ["myOpenings"] });
      // Don't strand the installer on a blocked unit — send them to the next
      // ready window (same wiring as the post-install "Next one" button).
      goToNext();
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  const startRecording = async () => {
    if (recording || recordingStarting) return;
    setRecordingStarting(true); setRecordingSeconds(0);
    micRequest.current = new AbortController();
    const signal = micRequest.current.signal;
    try {
      recorderRef.current = await startVoiceRecording({
        signal,
        onSeconds: setRecordingSeconds,
        onComplete: blob => { setAudioBlob(blob); setRecording(false); },
        onError: () => { setRecording(false); setMessage({ text: t("dictation.recordingFailed"), tone: "error" }); },
      });
      if (!signal.aborted) setRecording(true);
    } catch {
      if (!signal.aborted) setMessage({ text: t("dictation.permission"), tone: "error" });
    } finally { if (!signal.aborted) setRecordingStarting(false); }
  };

  const stopRecording = () => {
    recorderRef.current?.stop();
    // Keep Submit disabled until the final audio chunk arrives.
  };

  const submit = useMutation({
    mutationFn: async () => {
      // Who is submitting, taken ONCE, right at the tap and before anything is
      // awaited: the id and email from the session App keeps, and the sign-in
      // mark from that same moment. The install and its photos are saved as
      // this person, and the save is refused if the sign-in changes before it
      // lands (Codex re-check of #660: the photographer used to come from its
      // own getUser() read, separately from the owner).
      const mark = signInMark();
      const submitter = mark.userId ? { userId: mark.userId, email: signedInEmail(), mark } : null;
      const o = opening.data;
      if (!o) throw new Error("Opening not loaded.");

      // Persist the FULL install (RPC args + media + points) locally first so a
      // dead zone cannot wipe the capture. Flush then attempts the network.
      const uid = submitter?.userId ?? null;
      const createdBy = submitter?.email ?? null;
      const stamp = Date.now();

      const media: Array<{
        bucket: "install-media";
        path: string;
        contentType: string;
        kind: "photo" | "voice_memo" | "video";
        blob: Blob;
        lat?: number | null;
        lng?: number | null;
        accuracyM?: number | null;
        takenAt?: string | null;
      }> = [];
      if (photos.before) {
        media.push({
          bucket: "install-media",
          path: `${projectId}/${o.opening_code}/${stamp}-before-1.jpg`,
          contentType: photos.before.type || "image/jpeg",
          kind: "photo",
          blob: photos.before,
          lat: photos.beforeMeta?.lat ?? null,
          lng: photos.beforeMeta?.lng ?? null,
          accuracyM: photos.beforeMeta?.accuracyM ?? null,
          takenAt: photos.beforeMeta?.takenAt?.toISOString() ?? null,
        });
      }
      if (photos.after) {
        media.push({
          bucket: "install-media",
          path: `${projectId}/${o.opening_code}/${stamp}-after-1.jpg`,
          contentType: photos.after.type || "image/jpeg",
          kind: "photo",
          blob: photos.after,
          lat: photos.afterMeta?.lat ?? null,
          lng: photos.afterMeta?.lng ?? null,
          accuracyM: photos.afterMeta?.accuracyM ?? null,
          takenAt: photos.afterMeta?.takenAt?.toISOString() ?? null,
        });
      }
      if (video) {
        const vext = video.name.split(".").pop() || "mp4";
        media.push({
          bucket: "install-media",
          path: `${projectId}/${o.opening_code}/${stamp}-walkthrough.${vext}`,
          contentType: video.type || "video/mp4",
          kind: "video",
          blob: video,
        });
      }
      if (audioBlob) {
        const filename = voiceFilename(audioBlob, `${stamp}-memo`);
        media.push({
          bucket: "install-media",
          path: `${projectId}/${o.opening_code}/${filename}`,
          contentType: audioBlob.type || "audio/webm",
          kind: "voice_memo",
          blob: audioBlob,
        });
      }

      // Wave Y: the install is filed under whoever actually did it, and the
      // points go the same way. Null on the ordinary finish, which keeps the
      // call on the narrow shape a phone behind the migration can still make.
      const credited = creditToSend({ meId: uid, creditedTo });
      const pointsTo = credited ?? uid;
      const entries = uid
        ? computeInstallPoints({
            minutes: submittedMinutes,
            parMinutes: brain.data?.medianMinutes != null
              ? Math.round(brain.data.medianMinutes)
              : null,
            grade,
            hasPhotos: Boolean(photos.before || photos.after),
            hasMemo: Boolean(audioBlob),
          })
        : [];

      const result = await submitInstallViaOutbox({
        openingId,
        projectId,
        openingCode: o.opening_code,
        assignedWindowId: o.assigned_window_id,
        createdBy,
        submitter,
        submitParams: {
          openingId,
          // The chain target rides in the finish itself (server-side
          // hand-off, spec .scratch/sessions).
          nextOpeningId: nextOpening?.id ?? null,
          minutes: submittedMinutes,
          estimateMinutes: brain.data?.medianMinutes
            ? Math.round(brain.data.medianMinutes)
            : null,
          qualityGrade: grade,
          startedAt,
          creditedTo: credited,
          ...topics,
        },
        points: pointsTo
          ? {
              profileId: pointsTo,
              entries,
              ref: openingId,
              status: "pending",
            }
          : null,
        media,
      });

      // The server refused this install on the merits — a rule said no, and
      // asking again in thirty seconds will not change the answer. Throw so
      // the error banner shows what actually happened, instead of the "saved
      // on this device" toast the outbox used to give every failure alike.
      // The record is still in Stuck writes: fix the cause, then retry it
      // from there.
      if (result.refused) throw result.refused.error;
      return result;
    },
    onSuccess: (result) => {
      // This opening is finished; its start must not be waiting on the device
      // to be picked up again if they ever revisit it.
      forgetLocalStart(openingId);
      refresh();
      queryClient.invalidateQueries({ queryKey: ["projectUnits", projectId] });
      queryClient.invalidateQueries({ queryKey: ["myOpenings"] });
      // Auto-refresh the type's tips once it crosses the synthesis threshold —
      // no manual button needed. Fire-and-forget; the brain updates in the bg.
      const typeId = opening.data?.window_type_id;
      if (typeId && (brain.data?.installCount ?? 0) + 1 >= 3) {
        void synthesizeTypeTips(typeId)
          .then(() => generateHowto(typeId).catch(() => {}))
          .then(() => {
            queryClient.invalidateQueries({ queryKey: ["typeBrain", typeId] });
          })
          .catch(() => {});
      }
      // Keep the open-shift/next-window data fresh for the modal actions.
      queryClient.invalidateQueries({ queryKey: ["openShift"] });
      const pending =
        result.remainingInstalls + result.remainingUploads;
      setPending(pending);
      if (result.queued || result.remainingUploads > 0) {
        setMessage({
          text: result.queued
            ? "Install saved on this device — will sync when you're back in signal."
            : `Install recorded. ${result.remainingUploads} file(s) queued — they'll upload when you're back in signal.`,
          tone: "ok",
        });
      }
      // Installers get the fast spam-through modal (Next / Lunch / Break);
      // leads return to the job map.
      if (isInstaller) {
        setDoneModal(true);
      } else if (!result.queued && result.remainingUploads === 0) {
        navigate(`/projects/${projectId}?tab=map`);
      }
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  // Lunch/Break: start a shift break (so shift-time and task-time reconcile),
  // then head to the clock. If not clocked in, just route to the clock.
  // Both buttons used to call this with no type, so "Lunch" and "Break"
  // recorded identically as "other" — the two buttons were the same button,
  // and the break records from this screen could not tell lunch from a rest.
  // See the ready banner for why this is open to every role.
  const confirmSpecs = useMutation({
    mutationFn: () => confirmOpening(openingId),
    onSuccess: () => {
      setMessage({ text: "Unit checked — thanks, that clears it for everyone.", tone: "ok" });
      void queryClient.invalidateQueries({ queryKey: ["opening", openingId] });
      void queryClient.invalidateQueries({ queryKey: ["myOpenings"] });
    },
    onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
  });

  const takeBreak = useMutation({
    mutationFn: async (kind: BreakType) => {
      const shift = clock.shift ?? (myProfile.data?.id
        ? await getOpenShift(myProfile.data.id)
        : null);
      if (shift) await startBreak(shift.id, kind);
    },
    onSettled: () => navigate("/clock"),
  });

  const o = opening.data;
  if (opening.isLoading) return <div className="page"><p className="muted">Loading…</p></div>;
  // Not "Opening not found." — a re-extract replaces every opening row, and the
  // person hitting this is usually standing at the window it used to name.
  if (!o) return <OpeningMoved projectId={projectId} openingId={openingId} />;

  const installed = o.status === "installed";
  const unitType = o.windows?.window_type_id ?? null;
  const typeMatches = !o.assigned_window_id || !o.window_type_id || unitType === o.window_type_id;
  const unitStatus = o.windows?.status ?? null;
  const atLocationOrLoaded = isInstallReadyStatus(unitStatus);

  // Whether it can go in is judged like the lists judge it (openingReadiness):
  // the unit's own size, then the catalog, never a spec read off a PDF.
  const fitSize = unitNominalSize(o);
  const fit = checkFit({
    unitWidthIn: fitSize.widthIn,
    unitHeightIn: fitSize.heightIn,
    roWidthIn: o.ro_width_in,
    roHeightIn: o.ro_height_in,
    roQuickOk: Boolean(o.ro_quick_ok),
  });

  // Numbers on file settle the rough opening, so the quick-check button is not
  // offered and the verdict line reads the measurement instead.
  const hasRoNumbers = o.ro_width_in != null && o.ro_height_in != null;
  const roHasBadTap = Object.values(roJudge).includes("bad");

  // Who said it was good, and when — the same short date the sent-back list
  // uses. An installer signs in with an email, which is what the server stored.
  const quickCheckWho = [
    o.ro_measured_by?.trim(),
    o.ro_measured_at &&
      new Date(o.ro_measured_at).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
  ]
    .filter(Boolean)
    .join(", ");

  const ready = readyToInstall({
    hasUnit: Boolean(o.assigned_window_id),
    typeMatches,
    fit: fit.verdict,
    condition: o.condition,
    atLocationOrLoaded,
  });

  const tips = brain.data?.tips ?? [];
  const watchOuts = brain.data?.watchOuts ?? [];

  // --- The stage's one pinned button (installer-os-spec.md S7, item 3) -----
  // Same enable/disable rules and reasons the inline buttons always used —
  // only relocated, and consolidated into one fixed label + a reason line
  // above it when disabled, instead of the label itself changing meaning.
  const beforePhotoMissing = !startedAt && photos.before === null;
  const clockNotEligible = !startedAt && eligibility.status === "blocked";
  const checkStartReason = startedAt
    ? null
    : ready.status === "blocked"
      ? t("opening.action.resolveBlockers")
      : beforePhotoMissing
        ? t("opening.action.beforePhotoToStart")
        : clockNotEligible
          ? t("opening.action.clockInFirst")
          : flashingBlocked
            ? t("opening.action.flashingOwed")
            : null;
  const checkStartDisabled =
    ready.status === "blocked" ||
    beginInstall.isPending ||
    beforePhotoMissing ||
    (!startedAt && !canStartInstall(eligibility.status)) ||
    (!startedAt && flashingBlocked);
  const checkStartLabel = startedAt
    ? t("opening.action.backToInstall")
    : beginInstall.isPending
      ? t("opening.action.starting")
      : t("opening.action.startInstall");

  const submitDisabled =
    submit.isPending || recording || recordingStarting || ready.status === "blocked" || submitBlockedBy !== null;

  // --- Shared "More" fold content (installer-os-spec.md S7, item 4) --------
  // One object, reused by every stage's own SheetMore mount and by the
  // installed-state mount — the content and its gates are identical either
  // way; only which stage's extras show (SummonPanel/CallForHands, Block,
  // site note) depends on which fold this is (SheetMore's own `stage` prop).
  const moreProps: Omit<SheetMoreProps, "stage" | "installed"> = {
    now,
    notes: openingNotes.data ?? [],
    noteText,
    onNoteTextChange: setNoteText,
    onAddNote: () => addNote.mutate(noteText.trim()),
    addingNote: addNote.isPending,
    dataOff: {
      opening: o,
      flaggedByName: o.flagged_by
        ? (crew.data ?? []).find((p) => p.id === o.flagged_by)?.display_name ?? null
        : null,
      canClear: isForemanPlus(effectiveRole),
      busy: flag.isPending || clearFlag.isPending,
      onFlag: (kind, note) => flag.mutate({ kind, note }),
      onClear: () => clearFlag.mutate(),
    },
    missedUnit: o.field_added && !o.unit_details?.placeholder
      ? {
          opening: o,
          canAct: isSupervisorPlus(effectiveRole),
          onDone: (msg) => {
            setMessage({ text: msg, tone: "ok" });
            refresh();
          },
          onError: (e) => setMessage({ text: formatApiError(e), tone: "error" }),
        }
      : null,
    openingId,
    flashing,
    undoHistory: undoHistory.data ?? [],
    redo: {
      open: redoSheetOpen,
      onOpen: () => setRedoSheetOpen(true),
      reason: redoReason,
      onReasonChange: setRedoReason,
      onSubmit: () => doRedo.mutate(),
      onCancel: () => {
        setRedoSheetOpen(false);
        setRedoReason("");
      },
      pending: doRedo.isPending,
    },
    siteNote: {
      jobNoteText,
      onJobNoteChange: setJobNoteText,
      onSendJobNote: () => postJobNote.mutate(jobNoteText.trim()),
      sendingJobNote: postJobNote.isPending,
      complicationText,
      onComplicationChange: setComplicationText,
      onSendComplication: () => complication.mutate(complicationText.trim()),
      sendingComplication: complication.isPending,
    },
    summon: {
      projectId,
      openingId,
      openingCode: o.opening_code,
      widthIn: nominalWidthIn,
      heightIn: nominalHeightIn,
      myProfileId: myProfile.data?.id ?? null,
      myName: myProfile.data?.display_name ?? null,
      effectiveRole: effectiveRole ?? "installer",
    },
    block: {
      open: blockOpen,
      onToggle: () => setBlockOpen((v) => !v),
      other: blockOther,
      onOtherChange: setBlockOther,
      onReason: (reason) => doBlock.mutate(reason),
      pending: doBlock.isPending,
      nextOpeningCode: nextOpening?.opening_code ?? null,
    },
  };

  return (
    <div className="page">
      {/* The chain banner: the clock is already on this window; for five
          minutes the hand-off stays redirectable (spec .scratch/sessions). */}
      {chainGraceLeft > 0 && (
        <div
          className="detail-card"
          role="status"
          style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 10 }}
        >
          <Link2 size={15} aria-hidden />
          <span style={{ flex: 1 }}>
            Clock's on <strong>{opening.data?.opening_code ?? "this unit"}</strong>
            <span className="wh-row-sub">
              {" "}· redirectable {Math.ceil(chainGraceLeft / 60000)}m
            </span>
          </span>
          <button className="button-like" onClick={() => setChainPickerOpen((v) => !v)}>
            Change unit
          </button>
        </div>
      )}
      {chainPickerOpen && chainGraceLeft > 0 && (
        <div className="detail-card" style={{ marginBottom: 8 }}>
          <span className="field-label">Where are you actually headed?</span>
          <div className="row-gap" style={{ flexWrap: "wrap", marginTop: 6 }}>
            {/* Same filter the automatic pick uses: the chain must never put
                a running clock onto a window that is sitting blocked. The
                picker beside it was skipping this, so a manual redirect could
                start the clock on work that cannot proceed. */}
            {(myOpenings.data ?? [])
              .filter(
                (o) =>
                  o.id !== openingId &&
                  o.status !== "installed" &&
                  !queueBlockedIds.has(o.id),
              )
              .slice(0, 12)
              .map((o) => (
                <button
                  key={o.id}
                  className="button-like studio-mini"
                  disabled={redirectChain.isPending}
                  onClick={() => redirectChain.mutate(o.id)}
                >
                  {o.opening_code}
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Sticky stage header (installer-os-spec.md S7, item 2): back chip,
          unit code, the type label, and — while working — the stepper.
          Sticky under the safe-area inset only; no hover state anywhere in
          here, so it can never change height on hover. */}
      <div className="sheet-head">
        <div className="sheet-head-top">
          <BackChip fallback={`/projects/${projectId}?tab=map`} label="Back to map" />
          <h1 className="opening-code-title sheet-head-code">{o.opening_code}</h1>
          <button type="button" className="button-like" aria-haspopup="dialog" onClick={() => setShowUnitDetails(true)}>
            {t("unitDetails.title")}
          </button>
          {showUnitDetails && <Suspense fallback={null}><AgendaUnitDetails unit={{ id: o.id, label: o.opening_code, projectId, crewIds: [] }}
            profileId={myId ?? ""} openingRow={o} localSessions={[]} onClose={() => setShowUnitDetails(false)} /></Suspense>}
          {o.window_types?.type_code && (
            <span className="ui-status-chip" data-tone="mute">{typeCodeLabel(o.window_types)}</span>
          )}
          <Link to={`/projects/${projectId}?tab=map`} className="button-like">
            Map
          </Link>
          {import.meta.env.DEV && effectiveRole === "owner" && <Link to={`/projects/${projectId}?tab=planner&opening=${encodeURIComponent(o.id)}`} className="button-like">
            Plan this opening
          </Link>}
          {/* K2.3: Ask opens tagged with this job and map unit, so the person
              can say "set it up" or "I'm finished" without naming either. */}
          <Link to="/ask" className="button-like"
            state={{ askContext: { project_id: projectId, project_label: null, unit_id: null, opening_id: o.id, unit_label: o.opening_code } }}>
            {t("ask.aboutUnit")}
          </Link>
        </div>
        {!installed && (
          <nav className="hub-tabs" aria-label="Install steps">
            {SHEET_STAGES.map((s) => (
              <button
                key={s}
                type="button"
                className={stage === s ? "hub-tab active" : "hub-tab"}
                onClick={() => setStage(s)}
              >
                {sheetStageLabel(s)}
              </button>
            ))}
          </nav>
        )}
      </div>

      <SavedCopyNotice reason={savedCopy} />

      {movedFrom && (
        <p className="muted">
          The office reloaded the plans, so {movedFrom} has a new entry. This is
          it — nothing you recorded is lost.
        </p>
      )}

      <div className="detail-card">
        <p>
          <strong>{typeCodeLabel(o.window_types) ?? "Type not set"}</strong>{" "}
          <span className="muted">{o.window_types?.name}</span>
          {nominalWidthIn != null && nominalHeightIn != null && (
            <span className="muted">
              {" "}· {formatInches(nominalWidthIn)} × {formatInches(nominalHeightIn)}
            </span>
          )}
        </p>
        {o.label && <p className="muted">{o.label}</p>}
        <p>
          Status:{" "}
          <span className={installed ? "ok" : "warn-text"}>
            {openingStatusLabel(o.status)}
          </span>
        </p>
        {pending > 0 && (
          <p className="warn-text">{pending} upload(s) waiting for signal.</p>
        )}
        {transcribing > 0 && (
          <p className="muted">
            {transcribing} memo(s) awaiting AI transcription.{" "}
            <button
              className="link"
              onClick={() => {
                void retryTranscriptions().then(() => {
                  refreshStatus();
                  queryClient.invalidateQueries({ queryKey: ["opening", openingId] });
                });
              }}
            >
              Retry now
            </button>
          </p>
        )}
      </div>

      {openingSpec ? (
        <SpecCard
          spec={openingSpec}
          projectId={projectId}
          fallback={
            (markSpecs.data?.length ?? 0) > 0 ? (
              <MissingSpecNotice
                projectId={projectId}
                openingCode={opening.data?.opening_code}
              />
            ) : null
          }
        />
      ) : (
        // Only once the sheet HAS been read and this mark still isn't in it —
        // a project with no specs at all simply hasn't had them uploaded yet,
        // and saying "no spec sheet for this mark" there would be a lie.
        (markSpecs.data?.length ?? 0) > 0 && (
          <MissingSpecNotice
            projectId={projectId}
            openingCode={opening.data?.opening_code}
          />
        )
      )}

      {/* Job facts (S5, ADR-0011): the job's own default answers — exterior
          finish, set depth, flashing, fasteners, sill pan, this unit's
          elevation note, site rules, GC contact — read-only here for every
          role. The unit's own spec still wins its own disagreement; nothing
          here can be edited from the sheet. */}
      <UnitFactsCard
        projectId={projectId}
        specExtra={openingSpec?.extra ?? null}
      />

      {/* Parts: every package tagged for this window and where it sits — the
          "do I have everything?" answer, read off the manufacturer's labels
          (warehouse ticket 03). */}
      <PartsPanel projectId={projectId} openingCode={opening.data?.opening_code} />

      {/* The tone travels WITH the message now (SheetMessage, above) instead
          of being guessed from its first word — that guess broke every time
          somebody added a message: "Redo filed" and "Marked damaged" both
          rendered RED like failures, and an installer who reads a red
          confirmation taps again, filing a second redo. */}
      {message && <p className={message.tone === "ok" ? "ok" : "error"}>{message.text}</p>}

      {/* Start-of-task gate: you can't be "on a task" unless you're clocked in
          and have signed today's toolbox talk. Shown up front rather than after
          a failed call, and read from the same `eligibility` the timer obeys —
          this banner used to sit above a running clock. */}
      {!installed && (eligibility.status === "blocked" || startGateError) && (
        <div className="ready-banner ready-blocked">
          <strong>{startGateTalk ? t("opening.action.signTalkHeading") : "Not on the clock yet"}</strong>
          <ul>
            {eligibility.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <p style={{ margin: "6px 0 10px" }}>
            {startGateError ??
              "Clock in and sign today's toolbox talk, then start this unit."}
          </p>
          <div style={{ display: "flex", gap: 10 }}>
            {/* The clock is a sheet over this screen, so they punch in and
                start the window without losing their place. When the talk is
                what's owed, the clock is not the fix and is not offered. */}
            {!startGateTalk && (
              <button className="primary" onClick={clock.openClock}>
                {t("opening.action.clockIn")}
              </button>
            )}
            {/* SAFETY / toolbox — Spanish flagged for bilingual review. */}
            <button className={startGateTalk ? "primary" : "action-btn"} onClick={() => navigate("/safety")}>
              {t("opening.action.signToolbox")}
            </button>
          </div>
        </div>
      )}

      {/* --- INSTALLED: the done card, and the honest way back --- */}
      {installed && (
        <div className="detail-card">
          <p className="ok" style={{ margin: 0, fontWeight: 700 }}>Installed ✓</p>
          {crewTime && crewTime.totalMin > 0 && (
            <p className="wh-row-sub" style={{ margin: "4px 0 0" }}>
              Crew time: {crewTime.installMin}m install
              {crewTime.helperMin > 0 ? ` · ${crewTime.helperMin}m helpers` : ""}
              {crewTime.flashMin > 0 ? ` · ${crewTime.flashMin}m flashing` : ""}
              {crewTime.reworkMin > 0 ? ` · ${crewTime.reworkMin}m rework` : ""}
              {" — "}{crewTime.totalMin}m total
            </p>
          )}
          <p className="wh-row-sub" style={{ margin: "4px 0 0" }}>
            Forgot something, or need a fix? Undoing keeps every record — the
            memo, photos, grade and minutes stay on file — and puts this unit
            back on the install list with a required note saying why.
          </p>
          {isForemanPlus(effectiveRole) ? (
            !undoOpen ? (
              <button
                className="button-like"
                style={{ marginTop: 8 }}
                onClick={() => setUndoOpen(true)}
              >
                Send it back — undo this install
              </button>
            ) : (
              <>
                <label className="field-label" style={{ marginTop: 8 }}>
                  Why is it coming back off the wall? (required — goes on the
                  record and opens a fix-it issue)
                </label>
                <VoiceTextarea
                  rows={2}
                  maxLength={500}
                  value={undoReason}
                  placeholder="e.g. forgot the sill shims / scratched pane, needs a swap"
                  onChange={(e) => setUndoReason(e.target.value)}
                />
                <div className="row-gap" style={{ marginTop: 8 }}>
                  <button
                    className="button-like active-pill"
                    disabled={undo.isPending || undoReason.trim() === ""}
                    onClick={() => undo.mutate()}
                  >
                    {undo.isPending ? "Undoing…" : "Undo install — keep all records"}
                  </button>
                  <button
                    className="button-like"
                    disabled={undo.isPending}
                    onClick={() => {
                      setUndoOpen(false);
                      setUndoReason("");
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </>
            )
          ) : (
            <p className="wh-row-sub" style={{ margin: "6px 0 0" }}>
              Ask your foreman to send it back — undoing an install is their call.
            </p>
          )}
        </div>
      )}

      {installed ? (
        // Everything exceptional — Redo, Record, History, Notes, Data off,
        // Missed unit — lives in the same fold the stages use; there is no
        // active stage once a unit is installed, so this is the one place it
        // has to be reachable from directly (installer-os-spec.md S7, item 4).
        <SheetMore stage={null} installed {...moreProps} />
      ) : (
        <>
          {/* --- READY-TO-INSTALL GATE (always visible while working) --- */}
          <div className={`ready-banner ready-${ready.status}`}>
            <span className="ui-status-chip" data-tone={ready.status === "ready" ? "ok" : ready.status === "blocked" ? "danger" : "warn"}>
              {READY_LABEL[ready.status]}
            </span>
            <ul>
              {ready.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            {/* Any crew can clear this one, on purpose. Readiness now requires a
                checked opening, and the bulk review screen is foreman+ — without
                a path here, an installer at an unreviewed window would have to go
                find a foreman before starting, which is exactly the friction that
                gets a safety check switched back off. The person standing at the
                window is the one who can compare it to the drawing. */}
            {o.confirmed === false && (
              <button
                className="button-like"
                disabled={confirmSpecs.isPending}
                onClick={() => confirmSpecs.mutate()}
              >
                {confirmSpecs.isPending
                  ? "Saving…"
                  : "I checked this against the plans"}
              </button>
            )}
          </div>

          {stage === "check" && (
            <CheckStage
              projectId={projectId}
              opening={o}
              typeMatches={typeMatches}
              fit={fit}
              hasRoNumbers={hasRoNumbers}
              roHasBadTap={roHasBadTap}
              quickCheckWho={quickCheckWho}
              brain={brain.data}
              tips={tips}
              watchOuts={watchOuts}
              scanOpen={scanOpen}
              onToggleScan={() => setScanOpen((v) => !v)}
              codeInput={codeInput}
              onCodeInputChange={setCodeInput}
              onAssignByCode={(v) => void assignByCode(v)}
              onAssignFromScan={(payload) => void assignFromScan(payload)}
              search={search}
              onSearchChange={setSearch}
              rankedSearch={rankedSearch}
              onAssignUnit={(id) => assign.mutate(id)}
              assignPending={assign.isPending}
              roW={roW}
              roH={roH}
              roDiag={roDiag}
              roJudge={roJudge}
              onRoWChange={setRoW}
              onRoHChange={setRoH}
              onRoDiagChange={setRoDiag}
              onRoJudgeToggle={(id, value) =>
                setRoJudge((j) => ({ ...j, [id]: j[id] === value ? null : value }))
              }
              requiredMids={requiredMids}
              roChecklist={roChecklist}
              saveRoPending={saveRo.isPending}
              onSaveRo={() => saveRo.mutate()}
              quickCheckRoPending={quickCheckRo.isPending}
              onQuickCheckRo={() => quickCheckRo.mutate()}
              conditionNote={conditionNote}
              onConditionNoteChange={setConditionNote}
              onSaveCondition={(condition) =>
                saveCondition.mutate({
                  condition,
                  priorCondition: o.condition,
                  priorNote: o.condition_note,
                })
              }
              saveConditionPending={saveCondition.isPending}
              onSkip={() => skip.mutate()}
              skipPending={skip.isPending}
              photos={photos}
              onPhotosChange={setPhotos}
              beforeCardAutoOpen={beforeCardAutoOpen}
              onBeforeAutoOpened={() => {
                beforeAutoOpenSpent.current = true;
              }}
              flashing={flashing}
              now={now}
              canManageFlashing={isForemanPlus(effectiveRole)}
              toggleFlashingPending={toggleNeedsFlashing.isPending}
              onToggleFlashing={(needs) => toggleNeedsFlashing.mutate(needs)}
              flashingBlocked={flashingBlocked}
              startedAt={startedAt}
              onBackToInstall={() => setStage("install")}
              more={moreProps}
            />
          )}

          {stage === "install" && (
            <InstallStage
              timer={timer}
              startedAt={startedAt}
              tips={tips}
              onOpenClock={clock.openClock}
              onReviewChecks={() => setStage("check")}
              summon={moreProps.summon}
              more={moreProps}
            />
          )}

          {stage === "capture" && (
            <CaptureStage
              projectId={projectId}
              openingCode={o.opening_code}
              hasAssignedUnit={Boolean(o.assigned_window_id)}
              photos={photos}
              onPhotosChange={setPhotos}
              video={video}
              onVideoChange={setVideo}
              recording={recording}
              recordingStarting={recordingStarting}
              recordingSeconds={recordingSeconds}
              onStartRecording={() => void startRecording()}
              onStopRecording={stopRecording}
              audioBlob={audioBlob}
              audioUrl={audioUrl}
              topics={topics}
              onTopicsChange={setTopics}
              timerMinutes={timer.minutes}
              showCreditPicker={showCreditPicker}
              creditPeople={creditPeople}
              creditedTo={creditedTo}
              myId={myId}
              onCreditedToChange={setCreditedTo}
              grade={grade}
              onGradeChange={setGrade}
              ready={ready}
              onReviewChecks={() => setStage("check")}
              submitBlockedBy={submitBlockedBy}
              flashingBlocked={flashingBlocked}
              canManageFlashing={isForemanPlus(effectiveRole)}
              toggleFlashingPending={toggleNeedsFlashing.isPending}
              onToggleFlashing={(needs) => toggleNeedsFlashing.mutate(needs)}
              more={moreProps}
            />
          )}

          {/* The stage's one pinned primary button (installer-os-spec.md S7,
              item 3), above the tab bar. Check's flashing-blocked FlashingWayOut
              stays inline in CheckStage; this button additionally disables and
              names the reason so a thumb never finds a dead Submit. */}
          <div className="sheet-pinned">
            {stage === "check" && (
              <>
                {checkStartReason && <p className="sheet-pinned-reason">{checkStartReason}</p>}
                <button
                  className="primary big"
                  disabled={checkStartDisabled}
                  onClick={() => (startedAt ? setStage("install") : beginInstall.mutate())}
                >
                  {checkStartLabel}
                </button>
              </>
            )}
            {stage === "install" && (timer.status === "running" || timer.status === "stale") && (
              <button className="primary big" onClick={() => setStage("capture")}>
                {t("opening.action.doneCapture")}
              </button>
            )}
            {stage === "capture" && (
              <button
                className="primary big"
                disabled={submitDisabled}
                onClick={() => submit.mutate()}
              >
                {submit.isPending ? t("opening.action.saving") : t("opening.action.submitInstall")}
              </button>
            )}
          </div>
        </>
      )}

      {/* ===== POST-INSTALL SPAM-THROUGH MODAL (installers) ===== */}
      <Sheet open={doneModal} onClose={() => setDoneModal(false)} label="Nice — window done.">
        <p className="done-check" aria-hidden>✓</p>
        <h2 style={{ margin: 0 }}>Nice — window done.</h2>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          {nextOpening
            ? "Straight to the next one, or take a break."
            : "That's your last assigned window — nice work."}
        </p>
        {pending > 0 && (
          <p className="wh-row-sub" style={{ margin: "8px 0 0" }}>
            {pending} file(s) uploading in the background.
          </p>
        )}

        <button
          className="primary big"
          onClick={() => {
            setDoneModal(false);
            goToNext(nextOpening ? new Date().toISOString() : null);
          }}
        >
          {nextOpening ? (
            <>
              Next one →{" "}
              <span style={{ opacity: 0.85 }}>
                {nextOpening.opening_code} — clock's already on it
              </span>
            </>
          ) : (
            "All caught up — my work"
          )}
        </button>

        <div className="modal-actions">
          <button
            className="big"
            disabled={takeBreak.isPending}
            onClick={() => takeBreak.mutate("lunch")}
          >
            {t("opening.action.lunch")}
          </button>
          <button
            className="big"
            disabled={takeBreak.isPending}
            onClick={() => takeBreak.mutate("rest")}
          >
            {t("opening.action.break")}
          </button>
        </div>
      </Sheet>
    </div>
  );
}

/**
 * Route wrapper: key the sheet on the opening id so tapping "Next one" (which
 * navigates within the same route) fully remounts the component — the stage and
 * all per-opening state reset for a clean sub-5s transition.
 *
 * The timer is no longer among the things a remount resets, and must not be.
 * It reads `work_started_at` for THIS opening (server-stamped, falling back to
 * this device's own note of the start), so the next window opens un-started
 * while a refresh part-way through an install keeps every minute already
 * earned. Mount time is not a start time — treating it as one is what made
 * reading a door's specs bill an installer for an install.
 */
export function OpeningSheetRoute() {
  const { openingId = "" } = useParams();
  return <OpeningSheet key={openingId} />;
}
