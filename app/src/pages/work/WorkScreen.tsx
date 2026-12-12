import { ClockReadNotice } from "../../components/clock/ClockReadNotice";
import { useWorkdayPreview } from "../installerPilot/workdayPreview";
// Work — the new front door (crew redesign Release 1, owner-approved
// 2026-09-23), which since the Workday release is the Workday for every role.
//
// Installers, foremen, supervisors and owners all get the same body: the job
// for today, its scopes and plans, company work, and heads-ups when there are
// any. Leads also get the Jobs row. Everyone picks a job from the project
// dropdown, so there is no separate Browse jobs link (Matt, 2026-12-04). The older
// lead layout (clock strip, Today card, Your unit, quick buttons) was retired
// 2026-12-04 at the owner's call, so the office sees what the crew sees.
// Every write goes through the same paths the classic screens use.
//
// Lazy, like every other screen that is not the classic shell: the entry
// chunk has a budget and this file's strings register themselves from its
// own chunk (lib/i18n/workCatalog.ts).

import { ArrowRight, CalendarDays } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useIsRestoring, useQuery, useQueryClient } from "@tanstack/react-query";
import { HeadsUps } from "../../components/work/HeadsUps";
import { LeadRow } from "../../components/work/LeadRow";
import { formatApiError } from "../../lib/errors";
import { prepareWorkdayDestination, workdayProjectQuery } from "../../lib/installerWorkflow/workdayProject";
import { openClockGlobally, useClock } from "../../lib/clockContext";
import { useWork } from "../../lib/customWork/useWork";
import { CompanyWork } from "../../components/work/CompanyWork";
import { JobPlansButton } from "../../components/work/JobPlansButton";
import { JobScopes } from "../../components/work/JobScopes";
import { useT } from "../../lib/i18n";
import { useLanguage } from "../../lib/i18n";
import "../../lib/i18n/workCatalog";
import { getMyProfile, listOpenings } from "../../lib/install/api";
import { subscribeSyncListeners } from "../../lib/install/installOutbox";
import { isForemanPlus } from "../../lib/install/types";
import { subscribe as subscribeOutbox } from "../../lib/offline/outbox";
import { listQcQueue } from "../../lib/ops";
import { useSafeSurface } from "../../lib/pwa/useSafeSurface";
import { listMyPublished } from "../../lib/schedule/api";
import { addDaysISO } from "../../lib/schedule/dates";
import { isOnTheClock } from "../../lib/timeclock";
import { useTodayTalk, useToolboxToday } from "../../lib/useToolboxGate";
import { useViewAsRole } from "../../lib/viewAsRoleContext";
import { useEffectiveRole } from "../../lib/useEffectiveRole";
import { headsUps } from "../../lib/work/headsUps";
import { pendingWorkPhotos } from "../../lib/work/pendingWorkPhotos";
import type { StartDayInput } from "../../lib/work/startDay";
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
  // The Work landing holds nothing unsaved of its own — every sheet on it
  // claims itself — so the automatic update may apply here (safeSurface.ts).
  useSafeSurface();
  const queryClient = useQueryClient();
  const { effectiveRole } = useEffectiveRole();
  const { previewPerson, previewRole } = useViewAsRole();
  // Every role gets the same Workday: its timer, break and clock out, and
  // their own planned units. Foremen joined installers on 2026-11-21, and
  // supervisors and owners on 2026-12-04, so they see and work with what the
  // crew does (Ammon, 2026-12-02). The older lead screen, with its saved units
  // and Add contributors, went with that. Leads keep LeadRow.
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
    enabled: Boolean(upcomingFor),
    refetchInterval: 60_000,
  });
  const installerPlan = useQuery({
    queryKey: ["myInstallerPlan", profileId, today, planThrough, undefined],
    queryFn: () => readMyPlanWindow(today, planThrough),
    enabled: !preview && Boolean(profileId),
    refetchInterval: 15000,
    retry: false,
  });
  const previewPlan = useQuery({
    queryKey: ["previewInstallerJobs", previewPerson?.id, today, planThrough],
    enabled: Boolean(previewPerson),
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
    if (preview || !profileId || !navigator.onLine || !scheduledDestinationIds) return;
    for (const project of scheduledDestinationIds.split(","))
      void queryClient.prefetchQuery(workdayProjectQuery(profileId, project));
  }, [preview, profileId, queryClient, scheduledDestinationIds]);
  // The morning gate: today's talk and whether it is signed.
  const todayTalk = useTodayTalk();
  const toolboxDone = useToolboxToday(profileId);
  const gate: StartDayInput = {
    talkExists: todayTalk.isSuccess ? todayTalk.data !== null : null,
    // A signature saved on this phone counts while it waits for Forge, even
    // when sending needs attention. The refusal stays visible on the status
    // line; server-side work gates remain authoritative once online.
    signedToday: toolboxDone.isSuccess ? Boolean(toolboxDone.data) : null,
  };

  const work = useWork();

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
  return (
    <div id="installer-workday-top" className="page work-screen ws-installer" data-testid="work-screen">
      <header className="ws-installer-heading">
        <div>
          {/* No "Choose a job" link back: the job's name is the switch (Matt, 2026-12-01). */}
          <h1>{es ? "Mi jornada" : "My workday"}</h1>
        </div>
        {/* The chosen job's plans and scopes sit up here with Upcoming work,
            not inside the timer card (Matt, 2026-12-01). */}
        <span className="ws-job-tools">
          {selectedJob && <JobPlansButton projectId={selectedJob} es={es} />}
          {selectedJob && <JobScopes projectId={selectedJob} profileId={work.user ?? profileId} es={es} />}
          <a href="#work-upcoming" className="ws-work-upcoming"><CalendarDays size={17} aria-hidden="true" />{es ? "Próximos trabajos" : "Upcoming work"}</a>
        </span>
      </header>
      {/* No Take supplies / Daily log / Report a problem row on the Workday.
          Before a job was picked a tap could only answer "Start your day
          first", in a preview they were switched off, and either way they
          filled the top of the screen (Ammon, 2026-11-22: "I don't even want
          them there, they should all just be inside that capture button").
          Daily log and Report a problem are tiles on the Capture sheet;
          Supplies is a row in the menu. */}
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
              <span className="ws-today-job-action">{es ? "Elegir obra" : "Choose job"}<ArrowRight size={18} aria-hidden="true" /></span>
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
    </div>
  );
}
