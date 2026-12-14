// Company work, as cards on the Workday.
//
// These used to be a third group at the bottom of a job's activity dropdown,
// so a day at the warehouse began by choosing a job it had nothing to do with
// (Ammon, 2026-12-01). Company work belongs to no job: it is here whether or
// not one is chosen, and starting one leaves the job.
//
// While one runs and no job is chosen, the Workday's own timer card stands
// where the job's would: the clock, Break and Clock out, the activity and its
// time, the machine switch. No units, and the job reads "Select job"
// (Matt, 2026-12-01).
import { serverNowMs } from "../../lib/clockSkew";
import { useEffect, useState, type ReactNode } from "react";
import { Check, Clock, Coffee, Play, Square, Tractor } from "lucide-react";
import { ToolboxSignCard } from "../clock/ToolboxSignCard";
import { openClockGlobally, useClock } from "../../lib/clockContext";
import { clockText, localWorkDate, seconds, type WorkSession } from "../../lib/customWork/model";
import type { useWork } from "../../lib/customWork/useWork";
import { formatApiError } from "../../lib/errors";
import { useLanguage } from "../../lib/i18n";
import { nativeStartPayload } from "../../lib/installerWorkflow/nativeDay";
import { workStartTime } from "../../lib/installerWorkflow/startTime";
import { useStoredState } from "../../lib/useStoredState";
import { useTodayTalk, useToolboxToday } from "../../lib/useToolboxGate";
import { unitWorkLocked } from "../../lib/work/startDay";
import { useWorkdayShiftControls } from "../../pages/installerPilot/WorkdayShiftControls";
import { ActivityIcon, activityLabel } from "../../pages/installerPilot/workdayActivities";
import { closePreviewSession, type useWorkdayPreview } from "../../pages/installerPilot/workdayPreview";
import "../../pages/installerPilot/workdaySimple.css";

const COMPANY_ACTIVITIES = ["Company delivery", "Container unloading", "Warehouse work", "Equipment / yard", "Training", "Other company work"] as const;
/** The activity a session is, when it is company work: no job and no unit. */
const companyActivity = (session: WorkSession | null | undefined) =>
  session && session.project_id === null && !session.unit_id ? session.description.split(" — ", 1)[0] : null;

export function CompanyWork({ profileId, work, es, simulator, hasJob, jobPicker, onStart, children }: {
  profileId: string;
  work: ReturnType<typeof useWork>;
  es: boolean;
  /** Set while viewing the app as someone else: taps run the practice clock and write nothing. */
  simulator?: ReturnType<typeof useWorkdayPreview>;
  /** A job is chosen: `children` is its Workday and stays. */
  hasJob: boolean;
  /** The "Select job" switch for the timer card's heading. */
  jobPicker: ReactNode;
  /** A card was tapped: the Workday leaves whichever job it was showing. */
  onStart: () => void;
  /** The job's Workday, or the start card. The company timer card replaces the start card. */
  children: ReactNode;
}) {
  const clock = useClock(), shift = clock.shift;
  const { setLang } = useLanguage();
  const text = (en: string, spanish: string) => es ? spanish : en;
  const talk = useTodayTalk(), signed = useToolboxToday(profileId);
  const talkLocked = unitWorkLocked({
    talkExists: talk.isSuccess ? talk.data !== null : null,
    signedToday: signed.isSuccess ? Boolean(signed.data) : null,
  });
  // What was tapped while the clock-in or the Toolbox Talk stood in the way.
  const [pending, setPending] = useState<{ activity: string; tapMs: number }>();
  // What a break stopped, so Resume starts it again. Kept through a reload
  // and a long lunch, as the job's Workday keeps its own.
  const [beforeBreak, setBeforeBreak] = useStoredState<string | undefined>(
    `forge:workday-before-break:company:${profileId}`, undefined, { maxAgeMs: 16 * 60 * 60_000 });
  const [machineryConfirmed, setMachineryConfirmed] = useStoredState<boolean>(
    `forge:workday-machinery-confirmed:${profileId}`, false, { maxAgeMs: 24 * 60 * 60_000 });
  const [askMachinery, setAskMachinery] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => serverNowMs());
  useEffect(() => { const timer = setInterval(() => setNow(serverNowMs()), 1000); return () => clearInterval(timer); }, []);

  const sessions = simulator ? simulator.sessions : work.sessions;
  const active = simulator ? simulator.sessions.find(session => !session.ended_at) ?? null : work.active;
  const running = companyActivity(active);
  const today = localWorkDate();
  const tracked = (activity: string) => sessions.reduce((total, session) =>
    companyActivity(session) === activity && (session === active || localWorkDate(new Date(session.started_at)) === today)
      ? total + seconds(session, now) : total, 0);

  const clockState = simulator ? simulator.clockState
    : shift?.status !== "open" ? "off" : shift.break_started_at ? "break" : "working";
  const onCompanyShift = shift?.status === "open" && shift.project_id === null && !shift.break_started_at;
  const fail = (e: unknown) => setError(formatApiError(e));
  const record = (activity: string, tapMs: number) => {
    const payload = nativeStartPayload({ projectId: null, shiftId: shift!.id, actorId: profileId, active: work.active,
      general: activity, id: crypto.randomUUID(), at: workStartTime(tapMs, shift!.clock_in_at) });
    work.commandMany([{ action: "start", data: { ...payload, preserve_unit_completion: true } }], { background: true }).catch(fail);
  };
  // Once the shift is a company one and today's talk is signed, start what was tapped.
  useEffect(() => {
    if (!pending || simulator || !onCompanyShift || talkLocked || signed.refused || clock.isOpen) return;
    setPending(undefined);
    if (companyActivity(work.active) !== pending.activity) record(pending.activity, pending.tapMs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, onCompanyShift, talkLocked, signed.refused, clock.isOpen]);

  const practice = (activity: string, tapMs: number) => {
    const session: WorkSession = {
      id: crypto.randomUUID(), profile_id: profileId, project_id: null, unit_id: null, shift_id: "preview",
      stage: "Idle time", description: activity, started_at: new Date(tapMs).toISOString(), ended_at: null,
      end_reason: null, delay_reason: "", outcome: null, participation: "install", kind: "idle", revision: 0,
      workday_machinery_started_at: null,
    };
    simulator!.setSessions(old => [...old.map(item => closePreviewSession(item, tapMs)), session]);
  };
  const start = (activity: string) => {
    if (clock.isOpen || running === activity) return;
    setError("");
    setBeforeBreak(undefined);
    onStart();
    const tapMs = Date.now();
    if (simulator) {
      simulator.setClock("working");
      return practice(activity, tapMs);
    }
    setPending({ activity, tapMs });
    // Off the clock, on a job's shift or on a break: the clock sheet asks for
    // today's Toolbox Talk and the clock-in, or moves the shift off the job,
    // as it does when a job is chosen. The start waits above until it has.
    if (!onCompanyShift) openClockGlobally({
      projectId: null, costCodeId: null, note: null, mode: null, switchToProject: true, companyWork: true, stayOnPage: true,
      workdayStart: { autoClockIn: false, label: activityLabel(activity, es), onReady: () => undefined },
    });
  };

  // Break, resume and clock out, as in a job's Workday.
  const live = useWorkdayShiftControls(es, {
    capture: () => companyActivity(work.active) ?? undefined,
    onBreak: captured => setBeforeBreak(captured as string | undefined),
    onResume: () => { if (beforeBreak) setPending({ activity: beforeBreak, tapMs: Date.now() }); setBeforeBreak(undefined); },
  });
  const practiceBreak = () => {
    if (clockState !== "break") { setBeforeBreak(running ?? undefined); return simulator!.setClock("break"); }
    simulator!.setClock("working");
    if (beforeBreak) practice(beforeBreak, Date.now());
    setBeforeBreak(undefined);
  };
  const controls = !simulator ? live.buttons : clockState !== "off" && (
    <section className="wd-preview-clock-actions" aria-label={text("Preview clock", "Reloj de prueba")}>
      <button type="button" className="wd-break" onClick={practiceBreak}>
        {clockState === "break" ? <Play size={15} aria-hidden="true" /> : <Coffee size={15} aria-hidden="true" />}
        {clockState === "break" ? text("Resume", "Continuar") : text("Break", "Descanso")}
      </button>
      <button type="button" className="wd-clock-out" onClick={() => simulator.setClock("off")}>
        <Square size={15} fill="currentColor" aria-hidden="true" />{text("Clock out", "Marcar salida")}</button>
    </section>
  );

  // The machine switch: same record as a job's, on the running activity.
  const machine = running ? active! : null;
  const machineryRunning = !!machine?.workday_machinery_started_at;
  const toggleMachinery = () => {
    if (!machine) return;
    const at = Date.now(), started = machine.workday_machinery_started_at;
    const ms = (machine.workday_machinery_ms ?? 0) + (started ? Math.max(0, at - Date.parse(started)) : 0);
    if (simulator) return simulator.setSessions(old => old.map(session => session.id !== machine.id ? session
      : { ...session, workday_machinery_ms: ms, workday_machinery_started_at: machineryRunning ? null : new Date(at).toISOString() }));
    work.command("workday_activity", { id: machine.id, at: new Date(at).toISOString(), machinery_ms: ms, machinery_running: !machineryRunning },
      { background: true }).catch(fail);
  };

  // The activity the timer card is for: running, on its way, or paused by a break.
  const shown = running ?? pending?.activity ?? (clockState === "break" ? beforeBreak : undefined);
  const unavailable = !simulator && (work.actionsLoading || clock.loading || clock.verification.recoveryRequired || !!work.queueError);
  const waitingOnTalk = !simulator && pending && onCompanyShift && (talkLocked || signed.refused);
  return <>
    {hasJob || !shown ? children : <div className="pilot-shell native-installer-day ws-company-day" data-testid="ws-company-day">
      <div className="installer-task-board workday-simple">
        <p className="wd-clock-status" data-testid="wd-clock-status" data-state={clockState} role="status"><span aria-hidden="true" />
          {clockState === "working" ? text("On the clock", "En turno") : clockState === "break" ? text("On break", "En descanso") : text("Off the clock", "Fuera de turno")}</p>
        <header className="wd-heading"><div>{jobPicker}</div><div className="wd-heading-right">{controls}
          <button className="wd-language" onClick={() => setLang(es ? "en" : "es")} aria-label={es ? "Change language to English" : "Cambiar idioma a español"}>{es ? "English" : "Español"}</button>
        </div></header>
        {!simulator && live.panel}
        {waitingOnTalk && talk.data && <section id="work-toolbox-signature"><ToolboxSignCard profileId={profileId} talk={talk.data} /></section>}
        <section className="wd-current" data-running={!!running} aria-label={text("Current activity", "Actividad actual")}>
          <div className="wd-activity-symbol"><ActivityIcon activity={shown} /></div>
          <div className="wd-activity-choice">
            {/* Not a dropdown here: company work is changed with the cards below. */}
            <button type="button" className="wd-activity-picker" disabled><span>{activityLabel(shown, es)}</span></button>
            <span className="wd-current-state" role="status">{running ? <span className="wd-sr-only">{text("Running", "En curso")}</span>
              : clockState === "break" ? text("Paused for your break", "En pausa por tu descanso") : text("Starting…", "Iniciando…")}</span>
          </div>
          <button type="button" className="wd-machinery" disabled={!machine} role="switch" aria-checked={machineryRunning}
            aria-label={text("Operating machinery", "Operando maquinaria")}
            onClick={() => machineryRunning || machineryConfirmed ? toggleMachinery() : setAskMachinery(true)}>
            <Tractor size={22} aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" />
          </button>
          <div className="wd-timer"><Clock size={18} aria-hidden="true" /><strong>{clockText(tracked(shown))}</strong></div>
        </section>
        {askMachinery && machine && <section className="wd-shift-panel" role="alertdialog" aria-label={text("Operating machinery", "Operando maquinaria")}>
          <h3>{text("Are you operating machinery?", "¿Estás operando maquinaria?")}</h3>
          <p>{text("Turn this on only while you are running a machine. It is tracked with your time.", "Actívalo solo mientras operas una máquina. Se registra con tu tiempo.")}</p>
          <div className="wd-shift-choices">
            <button type="button" className="wd-shift-confirm" onClick={() => { setMachineryConfirmed(true); setAskMachinery(false); toggleMachinery(); }}>
              <Check size={18} aria-hidden="true" />{text("Yes, I am", "Sí")}</button>
            <button type="button" className="wd-shift-cancel" onClick={() => setAskMachinery(false)}>{text("No", "No")}</button>
          </div>
        </section>}
      </div>
    </div>}
    <section className="ws-card ws-company" aria-label={text("Company work", "Trabajo de la empresa")} data-testid="ws-company-work">
      <h2 className="ws-h2">{text("Company work", "Trabajo de la empresa")}</h2>
      <div className="ws-company-grid">
        {COMPANY_ACTIVITIES.map(activity => {
          const on = running === activity, time = tracked(activity);
          return <button type="button" key={activity} className="ws-company-card" aria-pressed={!hasJob && shown === activity}
            data-running={on} disabled={unavailable} onClick={() => start(activity)}>
            <ActivityIcon activity={activity} />
            <span>
              <strong>{activityLabel(activity, es)}</strong>
              {(on || time > 0) && <small>{on && <span className="ws-company-dot" aria-hidden="true" />}{clockText(time)}</small>}
            </span>
          </button>;
        })}
      </div>
      {waitingOnTalk && !talk.data && <p role="status" className="ws-meta">{text("Sign today's Toolbox Talk to start.", "Firma la charla de seguridad de hoy para empezar.")}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  </>;
}
