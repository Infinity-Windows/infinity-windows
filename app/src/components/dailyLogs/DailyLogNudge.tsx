// "Log today for <job>?" — offered to the crew when the day ends.
//
// Mounted once in Layout, beside the other app-shell overlays, and listens for
// the clock-out event ClockSheet fires. Everything about when it may appear
// lives in lib/dailyLogNudge.ts; this is the surface.
//
// It renders nothing until it has something to offer, and it is never in the
// way: the punch has already happened by the time this hears about it, so
// dismissing it, ignoring it, or the whole component throwing would all leave
// the clock-out exactly as done as it already was.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { canUseDailyLogs } from "../../lib/dailyLogAccess";
import type { CrewRole } from "../../lib/install/types";
import { jobsNeedingLogToday, type JobNeedingLog } from "../../lib/dailyLogs";
import { localDateISO } from "../../lib/dailyLogDay";
import {
  CLOCKED_OUT_EVENT,
  WRITE_LOG_EVENT,
  alreadyAskedToday,
  rememberAskedToday,
  type ClockedOutDetail,
} from "../../lib/dailyLogNudge";
import { useT } from "../../lib/i18n";
import { DailyLogDialog } from "./DailyLogDialog";

export function DailyLogNudge({ role }: { role: CrewRole | string | null | undefined }) {
  const t = useT();
  const queryClient = useQueryClient();
  const canLog = canUseDailyLogs(role);
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const [fallback, setFallback] = useState<JobNeedingLog | null>(null);
  // The whole job, not its id. The dialog below is mounted from THIS and never
  // from the live query: `jobsNeedingLog` refetches on window focus and on
  // every invalidation, and it stops listing a job the moment anybody files
  // that job-day's log — which a second foreman on the same job may do at any
  // time (Q6). Mounting off the query meant a background refetch could unmount
  // the dialog mid-sentence and take the typing with it, with no message.
  const [openFor, setOpenFor] = useState<JobNeedingLog | null>(null);

  // Which jobs were worked today with no log filed yet — the SAME query the
  // "Log today · N" chip reads, so the two can never disagree about whether a
  // job still needs one. Only fetched once a clock-out has actually happened.
  const needing = useQuery({
    queryKey: ["jobsNeedingLog"],
    queryFn: jobsNeedingLogToday,
    enabled: canLog && askedFor != null,
  });

  useEffect(() => {
    if (!canLog) return;
    const onClockedOut = (e: Event) => {
      const detail = (e as CustomEvent<ClockedOutDetail>).detail;
      const projectId = detail?.projectId ?? null;
      // A shift with no job on it (an overarching clock-in) has no log to
      // file, and a job already offered today has had its answer.
      if (!projectId || alreadyAskedToday(projectId, localDateISO())) return;
      setAskedFor(projectId);
      setFallback({ projectId, jobCode: detail.job?.job_code ?? "", name: detail.job?.name ?? t("dailyLog.whichJob") });
      // Whether the job still needs a log is a question for the server, and
      // the answer may have changed while this phone was clocked in.
      void queryClient.invalidateQueries({ queryKey: ["jobsNeedingLog"] });
    };
    // A Clock out button held for the log opens the dialog directly.
    const onWrite = (e: Event) => {
      const detail = (e as CustomEvent<ClockedOutDetail>).detail;
      if (detail?.projectId) setOpenFor({ projectId: detail.projectId, jobCode: detail.job?.job_code ?? "", name: detail.job?.name ?? t("dailyLog.whichJob") });
    };
    window.addEventListener(CLOCKED_OUT_EVENT, onClockedOut);
    window.addEventListener(WRITE_LOG_EVENT, onWrite);
    return () => { window.removeEventListener(CLOCKED_OUT_EVENT, onClockedOut); window.removeEventListener(WRITE_LOG_EVENT, onWrite); };
  }, [canLog, queryClient, t]);

  const job = askedFor ? (needing.data ?? []).find((j) => j.projectId === askedFor)
    ?? ((!navigator.onLine || needing.isError) ? fallback : undefined) : undefined;

  const close = () => {
    if (askedFor) rememberAskedToday(askedFor, localDateISO());
    setAskedFor(null);
  };

  if (openFor) {
    return (
      <DailyLogDialog
        projectId={openFor.projectId}
        clockOut
        logDate={localDateISO()}
        jobLabel={!openFor.jobCode ? openFor.name : `${openFor.jobCode} — ${openFor.name}`}
        onClose={() => {
          setOpenFor(null);
          close();
        }}
      />
    );
  }

  // Nothing to say: not crew, no clock-out yet, the answer has not come
  // back, or that job's log is already filed.
  if (!canLog || !job) return null;

  return (
    <div className="log-nudge" role="status" aria-live="polite">
      <span className="log-nudge-message">
        {t("dailyLog.nudge.ask", { job: job.jobCode || job.name })}
      </span>
      <button
        type="button"
        className="log-nudge-btn"
        onClick={() => {
          rememberAskedToday(job.projectId, localDateISO());
          setOpenFor(job);
        }}
      >
        {t("dailyLog.nudge.write")}
      </button>
      <button
        type="button"
        className="log-nudge-close"
        aria-label={t("dailyLog.nudge.dismiss")}
        onClick={close}
      >
        <X size={18} />
      </button>
    </div>
  );
}
