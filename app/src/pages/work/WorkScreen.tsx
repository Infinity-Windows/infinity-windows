import { ClockReadNotice } from "../../components/clock/ClockReadNotice";
import { useWorkdayPreview } from "../installerPilot/workdayPreview";
// Work — the new front door (crew redesign Release 1, K1.2, owner-approved
// 2026-09-23). One screen, one job: "clocked in? where? what's next?"
//
// Top to bottom, in the order the spec settled (Q2): the clock strip with
// its one big button (Start day, K1.3) → Today / Next up (the classic
// CrewStartBar, upgraded) → your unit (running, or Next up from plan
// openings and saved units, or a blank New unit only when nothing matches —
// K1.4) → heads-ups when there are any (K1.9) → four quick buttons → for
// leads, the Jobs row (K1.1) where Release 3's crew summary will sit. Items
// 1–3 fit a 375×667 screen above the bar without scrolling; the Playwright
// spec measures it.
//
// Every role lands here in the new design — installers, foremen, and the
// supervisors and owners who used to land on Heartbeat, which is one tap
// away as Overview and still in More (K1.1: "nothing is removed, only
// moved"). Every write goes through the same paths the classic screens use.
//
// Lazy, like every other screen that is not the classic shell: the entry
// chunk has a budget and this file's strings register themselves from its
// own chunk (lib/i18n/workCatalog.ts).

import { ArrowLeft, CalendarDays } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useIsRestoring, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClockStrip } from "../../components/work/ClockStrip";
import { HeadsUps } from "../../components/work/HeadsUps";
import { LeadRow } from "../../components/work/LeadRow";
import { QuickButtons } from "../../components/work/QuickButtons";
import { TodayCard } from "../../components/work/TodayCard";
import { UnitContributors } from "../../components/work/UnitContributors";
import { YourUnit } from "../../components/work/YourUnit";
import { LiveSummonsStrip } from "../../components/install/LiveSummonsStrip";
import { CrewGoalCard } from "../../components/projects/CrewGoalCard";
import { formatApiError } from "../../lib/errors";
import { prepareWorkdayDestination, workdayProjectQuery } from "../../lib/installerWorkflow/workdayProject";
import { openClockGlobally, useClock } from "../../lib/clockContext";
import { getCompanySettings } from "../../lib/companySettings";
import { listProjectsAnyStatus } from "../../lib/api";
import { useWork } from "../../lib/customWork/useWork";
import { CompanyWork } from "../../components/work/CompanyWork";
import { JobPlansButton } from "../../components/work/JobPlansButton";
import { JobScopes } from "../../components/work/JobScopes";
import { useT } from "../../lib/i18n";
import { useLanguage } from "../../lib/i18n";
import { useDesign } from "../../lib/design/context";
import "../../lib/i18n/workCatalog";
import { getMyProfile, listMyOpeningsAllJobs, listOpenings } from "../../lib/install/api";
import { blockedUnits, listSessionsForOpenings } from "../../lib/install/sessions";
import { subscribeSyncListeners } from "../../lib/install/installOutbox";
import { isForemanPlus } from "../../lib/install/types";
import { subscribe as subscribeOutbox } from "../../lib/offline/outbox";
import { listQcQueue } from "../../lib/ops";
import { paidTimeRuleActive } from "../../lib/paidTimeRule";
import { useSafeSurface } from "../../lib/pwa/useSafeSurface";
import { listMyPublished } from "../../lib/schedule/api";
import { addDaysISO } from "../../lib/schedule/dates";
import { isOnTheClock } from "../../lib/timeclock";
import { useTodayTalk, useToolboxToday } from "../../lib/useToolboxGate";
import { useViewAsRole } from "../../lib/viewAsRoleContext";
import { useEffectiveRole } from "../../lib/useEffectiveRole";
import { headsUps } from "../../lib/work/headsUps";
import { pendingWorkPhotos } from "../../lib/work/pendingWorkPhotos";
import { chooseNextUp } from "../../lib/work/nextUp";
import { unitWorkLocked, type StartDayInput } from "../../lib/work/startDay";
import { myPublishedInWindow, pickTodayEntries } from "../../lib/work/today";
import { WorkdayJobs } from "./WorkdayJobs";
import { WorkdayProject } from "../installerPilot/NativeInstallerDay";
import { PLAN_OPEN, planBoundary } from "../../lib/installerWorkflow/jobPlan";
import { listPlanJobsFor, readMyPlanWindow, readPublishedPlan } from "../../lib/installerWorkflow/sharedPlan";
import { AssignedPlan } from "./AssignedPlan";
import "./work.css";

function todayLocalISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The schedule window every Release 1 screen reads: today + 7 days (K1.6). */
export const SCHEDULE_WINDOW_DAYS = 7;

export function WorkScreen() {
  const t = useT();
  const es = useLanguage().lang === "es";
  const steel = useDesign().design === "new";
  // The Work landing holds nothing unsaved of its own — every sheet on it
  // claims itself — so the automatic update may apply here (safeSurface.ts).
  useSafeSurface();
  const queryClient = useQueryClient();
  const { effectiveRole } = useEffectiveRole();
  const { previewPerson, previewRole } = useViewAsRole();
  // Foremen do the same work as installers, so they get the same Workday:
  // its timer, break and clock out, and their own planned units (Matt,
  // 2026-11-21). `installer` here means "works units", not the role alone.
  const installer = effectiveRole === "installer" || effectiveRole === "foreman";
  const preview = Boolean(previewPerson || previewRole);
  const simulator = useWorkdayPreview(`work:${previewPerson?.id ?? previewRole ?? "self"}`);
  const [switchError, setSwitchError] = useState("");
  const [switchChecking, setSwitchChecking] = useState(false);
  const [selection, setSelection] = useState<{ profileId: string; project: string | null }>();
  const clock = useClock();
  const shift = clock.shift;
  // Is the clock KNOWN yet? Not while the shared clock state is still being
  // read — the open shift, and this phone's own queued punches (#644; both
  // are useClock().loading) — and not while the saved copy of the app's data
  // is still coming back off the phone: react-query reports a query that is
  // restoring as idle rather than loading, so `loading` alone reads false for
  // that moment while `shift` is still null. Until it is known, a null shift
  // means "not read yet", and the strip offers no clock-in (Codex review of
  // #642: a tap in that gap made a second clock-in over the first).
  const restoring = useIsRestoring();
  const clockKnown = !clock.loading && !restoring;
  const me = useQuery({ queryKey: ["myProfile"], queryFn: getMyProfile });
  const profileId = me.data?.id ?? null;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const today = todayLocalISO();
  const through = addDaysISO(today, SCHEDULE_WINDOW_DAYS);
  const schedule = useQuery({
    queryKey: ["workSchedule", profileId, today, through],
    queryFn: () => listMyPublished(profileId!, today, through),
    enabled: Boolean(profileId) && !preview,
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const planThrough = addDaysISO(today, 13);
  // Upcoming work covers two weeks, a week past the Today card's window, so it
  // reads its own copy of the published schedule through the Plan's last day.
  // Viewing as a person reads that person's schedule; viewing as a bare role
  // has nobody to read it for.
  const upcomingFor = preview ? previewPerson?.id ?? null : profileId;
  const upcomingSchedule = useQuery({
    queryKey: ["workSchedule", upcomingFor, today, planThrough],
    queryFn: () => listMyPublished(upcomingFor!, today, planThrough),
    enabled: installer && Boolean(upcomingFor),
    refetchInterval: 60_000,
  });
  const installerPlan = useQuery({
    queryKey: ["myInstallerPlan", profileId, today, planThrough, undefined],
    queryFn: () => readMyPlanWindow(today, planThrough),
    enabled: installer && !preview && Boolean(profileId),
    refetchInterval: 15000,
    retry: false,
  });
  const previewPlan = useQuery({
    queryKey: ["previewInstallerJobs", previewPerson?.id, today, planThrough],
    enabled: installer && Boolean(previewPerson),
    queryFn: async () => {
      // The person's real published Plan, read only: every job whose Plan
      // names them, QA login or not. It used to read the test jobs alone, so
      // a real foreman or installer always previewed as having no work (Matt,
      // 2026-11-22). Anything tapped in a preview stays in the simulator.
      const person = previewPerson!;
      const jobs = await listPlanJobsFor(person.id);
      return Promise.all(jobs.map(async job => {
        const blocks = (await readPublishedPlan(job.projectId, person.id))
          .filter(block => block.start <= planThrough && block.end >= today);
        const assignedIds = new Set(blocks.flatMap(block => block.openingIds));
        const openings = assignedIds.size ? await listOpenings(job.projectId).catch(() => []) : [];
        const unitLabels = Object.fromEntries(openings.filter(opening => assignedIds.has(opening.id))
          .map(opening => [opening.id, opening.opening_code]));
        return { ...job, blocks, unitLabels };
      }));
    },
    refetchInterval: 15000,
    retry: false,
  });
  const pick = useMemo(
    () => pickTodayEntries(schedule.data ?? [], profileId ?? "", today, through),
    [schedule.data, profileId, today, through],
  );
  const activityJobs = ((preview ? previewPlan.data : installerPlan.data) ?? []).flatMap(job => {
    const shifts = job.blocks.filter(block => block.start <= today && block.end >= today);
    if (!shifts.length) return [];
    return [{ id: job.projectId, job_code: job.jobCode, name: job.jobName,
      start: Math.min(...shifts.map(block => block.start < today ? PLAN_OPEN : planBoundary(block, "start"))) }];
  }).sort((a, b) => a.start - b.start || a.job_code.localeCompare(b.job_code));
  const assignedJobs = pick.day === today ? pick.entries.flatMap(entry => {
    if (!entry.project_id || !entry.project) return [];
    const [hour, minute] = entry.start_time?.split(":").map(Number) ?? [];
    return [{ id: entry.project_id, job_code: entry.project.job_code, name: entry.project.name,
      start: Number.isFinite(hour) ? hour * 60 + minute : Infinity }];
  }) : [];
  const jobChoices = new Map(activityJobs.map(job => [job.id, job]));
  for (const job of [...assignedJobs].reverse()) {
    const plannedStart = jobChoices.get(job.id)?.start;
    jobChoices.set(job.id, { ...job, start: Number.isFinite(job.start) ? job.start : plannedStart ?? Infinity });
  }
  const plannedJobs = [...jobChoices.values()].sort((a, b) => a.start - b.start || a.job_code.localeCompare(b.job_code));
  const scheduledDestinationIds = plannedJobs.slice(0, 4).map(job => job.id).join(",");
  useEffect(() => {
    if (!installer || preview || !profileId || !navigator.onLine || !scheduledDestinationIds) return;
    for (const project of scheduledDestinationIds.split(","))
      void queryClient.prefetchQuery(workdayProjectQuery(profileId, project));
  }, [installer, preview, profileId, queryClient, scheduledDestinationIds]);
  const plannedJob = plannedJobs[0];
  const todayJobId = installer ? plannedJob?.id ?? null : pick.day === today ? (pick.entries.find((e) => e.project_id)?.project_id ?? null) : null;
  const jobId = shift?.project_id ?? todayJobId;
  const jobEntry = pick.entries.find((e) => e.project_id === jobId) ?? null;
  const jobLabel = shift?.projects
    ? `${shift.projects.job_code} · ${shift.projects.name}`
    : plannedJob ? `${plannedJob.job_code} · ${plannedJob.name}`
    : jobEntry?.project
      ? `${jobEntry.project.job_code} · ${jobEntry.project.name}`
      : null;

  // The morning gate: today's talk, whether it is signed, and the rule.
  const todayTalk = useTodayTalk();
  const toolboxDone = useToolboxToday(profileId);
  const settings = useQuery({ queryKey: ["companySettings"], queryFn: getCompanySettings });
  const gate: StartDayInput = {
    talkExists: todayTalk.isSuccess ? todayTalk.data !== null : null,
    // A signature saved on this phone counts while it waits for Forge, even
    // when sending needs attention. The refusal stays visible on the status
    // line; server-side work gates remain authoritative once online.
    signedToday: toolboxDone.isSuccess ? Boolean(toolboxDone.data) : null,
    ruleActive: paidTimeRuleActive(settings.data, today),
  };
  const locked = unitWorkLocked(gate);

  // Units: my plan openings everywhere, the job's openings for "available",
  // session blocks so a blocked unit is never recommended, and custom work.
  const work = useWork();
  const recentUnits = useMemo(() => work.units
    .filter((unit) => unit.created_by === profileId)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, 4), [work.units, profileId]);
  const unitJobs = useQuery({
    queryKey: ["projectsAll"],
    queryFn: listProjectsAnyStatus,
    enabled: recentUnits.length > 0,
  });
  const myOpenings = useQuery({
    queryKey: ["myOpenings", profileId],
    queryFn: () => listMyOpeningsAllJobs(profileId!),
    enabled: Boolean(profileId) && !installer,
  });
  const jobOpenings = useQuery({
    queryKey: ["openings", jobId],
    queryFn: () => listOpenings(jobId!),
    enabled: Boolean(jobId),
  });
  const openIds = useMemo(
    () => (myOpenings.data ?? []).filter((o) => o.status !== "installed").map((o) => o.id),
    [myOpenings.data],
  );
  const blockSessions = useQuery({
    queryKey: ["myOpeningBlocks", openIds.join(",")],
    queryFn: () => listSessionsForOpenings(openIds),
    enabled: openIds.length > 0,
  });
  const blockedIds = useMemo(
    () => new Set(blockedUnits(blockSessions.data ?? []).map((b) => b.openingId)),
    [blockSessions.data],
  );
  const nextUp = useMemo(
    () =>
      chooseNextUp({
        userId: profileId ?? "",
        now,
        jobId,
        myOpenings: myOpenings.data ?? [],
        jobOpenings: jobOpenings.data ?? [],
        blockedIds,
        units: work.units,
        sessions: work.sessions,
        active: work.active,
      }),
    // `now` ticks every second; the choice only moves on the minute-scale
    // facts (a stale start), so recompute on the units and sessions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [profileId, jobId, myOpenings.data, jobOpenings.data, blockedIds, work.units, work.sessions, work.active],
  );

  // Heads-ups: the photo queue (re-read whenever the outbox changes) and, for
  // leads, the QC queue. Both degrade to nothing.
  const [photos, setPhotos] = useState<{ count: number; oldestAt: number | null }>({ count: 0, oldestAt: null });
  useEffect(() => {
    let live = true;
    const read = () => void pendingWorkPhotos().then((p) => live && setPhotos(p)).catch(() => {});
    read();
    const off = subscribeOutbox(read);
    const offInstalls = subscribeSyncListeners(read);
    return () => {
      live = false;
      off();
      offInstalls();
    };
  }, []);
  const lead = isForemanPlus(effectiveRole);
  const qc = useQuery({
    queryKey: ["qcQueue", "work", 50],
    queryFn: () => listQcQueue(50),
    enabled: lead,
    staleTime: 60_000,
  });
  const notices = useMemo(
    () =>
      headsUps({
        now,
        assignments: schedule.data ?? [],
        unsentPhotoCount: photos.count,
        oldestUnsentPhotoAt: photos.oldestAt,
        onClock: isOnTheClock(shift),
        talkExists: gate.talkExists,
        signedToday: gate.signedToday,
        qcDueCount: lead ? (qc.data?.rows.length ?? 0) : 0,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [Math.floor(now / 60_000), schedule.data, photos, shift, gate.talkExists, gate.signedToday, lead, qc.data],
  );

  const onShiftChanged = () => {
    void queryClient.invalidateQueries({ queryKey: ["openShift"] });
    void queryClient.invalidateQueries({ queryKey: ["myShifts"] });
    void queryClient.invalidateQueries({ queryKey: ["recentJobs"] });
    clock.refresh();
  };

  if (!profileId) {
    return (
      <div className="page work-screen">
        <p className="ws-meta">{t("crewStart.loading")}</p>
      </div>
    );
  }

  const selectedJob = selection?.profileId === profileId ? selection.project
    : preview ? simulator.sessions.find(session => !session.ended_at)?.project_id ?? null
      // Company work running means no job: its card shows it (CompanyWork).
      : (shift?.status === "open" ? shift.project_id : null) ?? work.active?.project_id ?? null;
  const chooseJob = async (project: string, label?: string) => {
    if (switchChecking || clock.isOpen) return;
    setSwitchError("");
    const enter = () => setSelection({ profileId, project });
    if (preview && selectedJob !== project) simulator.stopWork();
    if (!preview && shift?.status === "open" && shift.project_id !== project) {
      setSwitchChecking(true);
      try { await prepareWorkdayDestination(queryClient, profileId, project); }
      catch (error) { setSwitchError(formatApiError(error)); return; }
      finally { setSwitchChecking(false); }
      openClockGlobally({
        projectId: project, costCodeId: null, note: null, mode: null, stayOnPage: true,
        switchToProject: true, workdaySwitch: true,
        workdayStart: { label: label ?? (es ? "Obra seleccionada" : "Selected job"), onReady: enter },
      });
    } else {
      enter();
      // Off the clock, choosing the job is the start of the paid day: the
      // sheet asks for today's Toolbox Talk and the clock-in straight away,
      // instead of waiting for the first unit or activity to be tapped
      // (Ammon, 2026-11-22: "there's no official clock in start"). Closing the
      // sheet leaves the job open to look at, and the first tap asks again.
      if (!preview && clockKnown && !clock.verification.recoveryRequired && shift?.status !== "open") openClockGlobally({
        projectId: project, costCodeId: null, note: null, mode: null, stayOnPage: true, switchToProject: true,
        workdayStart: { label: label ?? (es ? "Obra seleccionada" : "Selected job"), onReady: () => undefined },
      });
    }
  };
  const unitForProblem =
    nextUp.kind === "running" || nextUp.kind === "next"
      ? nextUp.source === "opening"
        ? { openingId: nextUp.opening.id, label: nextUp.opening.opening_code }
        : { openingId: nextUp.unit.opening_id, label: nextUp.unit.label }
      : null;

  return (
    <div id={installer ? "installer-workday-top" : undefined} className={`page work-screen${installer ? " ws-installer" : ""}`} data-testid="work-screen">
      {steel && !installer ? <header className="steel-work-heading">
        <div><p className="steel-eyebrow">{es ? "TU JORNADA" : "YOUR WORKDAY"}</p>
          <h1>{t("work.title")}</h1></div>
        {!installer && <Link to="/projects" className="ws-btn">{es ? "Ver trabajos" : "Browse jobs"}</Link>}
      </header> : !installer && <h1 className="ws-sr-only">{t("work.title")}</h1>}
      {installer && <header className="ws-installer-heading">
        <div>
          {selectedJob && <button type="button" className="ws-work-back" onClick={() => setSelection({ profileId, project: null })}>
            <ArrowLeft size={16} aria-hidden="true" />{es ? "Elegir obra" : "Choose a job"}
          </button>}
          <h1>{es ? "Mi jornada" : "My workday"}</h1>
        </div>
        {/* The chosen job's plans and scopes sit up here with Upcoming work,
            not inside the timer card (Matt, 2026-12-01). */}
        <span className="ws-job-tools">
          {selectedJob && <JobPlansButton projectId={selectedJob} es={es} />}
          {selectedJob && <JobScopes projectId={selectedJob} profileId={work.user ?? profileId} es={es} />}
          <a href="#work-upcoming" className="ws-work-upcoming"><CalendarDays size={17} aria-hidden="true" />{es ? "Próximos trabajos" : "Upcoming work"}</a>
        </span>
      </header>}
      <LiveSummonsStrip />
      {/* No Take supplies / Daily log / Report a problem row on the Workday.
          Before a job was picked a tap could only answer "Start your day
          first", in a preview they were switched off, and either way they
          filled the top of the screen (Ammon, 2026-11-22: "I don't even want
          them there, they should all just be inside that capture button").
          Daily log and Report a problem are tiles on the Capture sheet;
          Supplies is a row in the menu. */}
      {!installer && <ClockStrip
        key={profileId}
        profileId={profileId}
        shift={shift}
        clockKnown={clockKnown}
        verification={clock.verification}
        onRecheck={clock.recheck}
        todayJobId={todayJobId}
        scheduleSettled={schedule.isSuccess || schedule.isError}
        talk={todayTalk.data ?? null}
        gate={gate}
        toolboxDone={toolboxDone}
        onShiftChanged={onShiftChanged}
      />}
      {installer ? <>
        {switchError && <p role="alert">{switchError}</p>}
        {switchChecking && <p role="status">{es ? "Comprobando la obra…" : "Checking job access…"}</p>}
        {/* The installer's Workday has no clock strip, so the "cannot check
            your clock" notice from the strip is shown here. While the clock
            is unverified nothing that starts or switches work is offered. */}
        {!preview && clock.verification.status === "saved" && <ClockReadNotice state={clock.verification} onRetry={clock.recheck}
          savedOffClock={shift?.status !== "open"} />}
        {!preview && clock.verification.recoveryRequired ? <ClockReadNotice state={clock.verification} onRetry={clock.recheck} />
          : <CompanyWork profileId={profileId} work={work} es={es} simulator={preview ? simulator : undefined}
            hasJob={!!selectedJob} onStart={() => setSelection({ profileId, project: null })}
            jobPicker={<WorkdayJobs profileId={profileId} jobName={es ? "Elegir obra" : "Select job"} plannedJobs={plannedJobs} onChoose={chooseJob} />}>
          {selectedJob ? <WorkdayProject key={selectedJob} project={selectedJob} day={today}
          planAs={preview ? profileId : null} planBlock={null} simulator={simulator} live embedded
          jobPicker={name => <WorkdayJobs key={selectedJob} profileId={profileId} currentJob={selectedJob}
            jobName={name} plannedJobs={plannedJobs} onChoose={chooseJob} />} />
          : <section className="ws-card ws-today-jobs" data-testid="ws-start-day" aria-label={es ? "Inicia tu jornada" : "Start Your Work Day"}>
            <h2 className="ws-h2">{es ? "Inicia tu jornada" : "Start Your Work Day"}</h2>
            {plannedJobs.map(job => <button type="button" key={job.id} className="ws-today-job"
              onClick={() => chooseJob(job.id, job.job_code)}>
              <span className="ws-today-job-copy">
                <strong>{job.name || job.job_code}</strong>
                <span className="ws-meta">
                  {job.name && job.name !== job.job_code && <>{job.job_code} · </>}{!Number.isFinite(job.start) ? (es ? "Asignado hoy" : "Assigned today") : new Intl.DateTimeFormat(es ? "es" : "en", {
                hour: "numeric", minute: "2-digit", timeZone: "UTC",
              }).format(new Date(job.start * 60_000))}
                </span>
              </span>
              <span className="ws-today-job-action">{es ? "Elegir obra" : "Choose Job"}</span>
            </button>)}
            <WorkdayJobs profileId={profileId} onChoose={chooseJob} />
          </section>}</CompanyWork>}
        <div id="work-upcoming"><AssignedPlan profileId={profileId} today={today} plan={preview ? previewPlan : installerPlan}
          scheduled={upcomingFor ? myPublishedInWindow(upcomingSchedule.data ?? [], upcomingFor, today, planThrough) : []}
          previewSessions={preview ? simulator.sessions : undefined}
          previewUnitCompletion={preview ? simulator.unitCompletion : undefined}
          liveWork={preview ? undefined : work} /></div>
        <HeadsUps items={notices} />
        {/* What a foreman had on the old Work screen and still needs. */}
        {lead && <LeadRow role={effectiveRole} />}
      </> : <>
      <TodayCard
        meId={profileId}
        todayISO={today}
        pick={pick}
        query={{
          data: schedule.data,
          isError: schedule.isError,
          isPending: schedule.isPending,
          fetchStatus: schedule.fetchStatus,
          dataUpdatedAt: schedule.dataUpdatedAt,
        }}
        now={now}
      />
      <YourUnit nextUp={nextUp} locked={locked} jobId={jobId} shift={shift} work={work} now={now} />
      {jobId && <CrewGoalCard projectId={jobId} />}
      {/* Heads-ups sit under the three things the screen exists for, not
          between them: a notice above Today pushed your unit under the bar
          on a 667px phone. The one that matters most — the talk not signed —
          also has its own card right under the clock. */}
      <HeadsUps items={notices} />
      <QuickButtons
        role={effectiveRole}
        jobId={jobId}
        jobLabel={jobLabel}
        shift={shift}
        work={work}
        unit={unitForProblem}
        locked={locked}
        now={now}
      />
      {recentUnits.length > 0 && (
        <section className="ws-card ws-recent-units" aria-label={t("work.unit.savedUnits")} data-testid="ws-saved-units">
          <h2 className="ws-h2">{t("work.unit.savedUnits")}</h2>
          <p className="ws-meta">{t("work.unit.savedUnitsHelp")}</p>
          {recentUnits.map((unit) => {
            const job = unitJobs.data?.find((row) => row.id === unit.project_id);
            return (
              <Link className="ws-saved-unit" key={unit.id}
                to={`/current-work?job=${unit.project_id ?? ""}&unit=${unit.id}`}>
                <span><strong>{unit.label}</strong> · {unit.type_label}</span>
                <span className="ws-meta">{job ? `${job.job_code} · ${job.name}` : t("work.unit.assignedJob")}</span>
                <span className="ws-saved-unit-open">{t("work.unit.details")} ›</span>
              </Link>
            );
          })}
          <Link className="ws-btn" to="/current-work">{t("work.unit.allUnits")}</Link>
        </section>
      )}
      {lead && <LeadRow role={effectiveRole} />}
      {lead && <Link className="ws-btn" to="/activities">{es ? "Actividades recientes" : "Recent activities"}</Link>}
      <UnitContributors key={work.user ?? "signed-out"} work={work} jobId={jobId} canRecord={lead} />
      </>}
    </div>
  );
}
