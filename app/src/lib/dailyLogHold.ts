// A foreman files their part of the day's log before clocking out (Ammon's
// capability map, 2026-12-02: "they have to fill it out in order to clock
// out"; Matthew, 2026-12-06: per foreman, in the app as well as the assistant).
//
// There is still ONE shared log per job per day. What is checked is whether
// THIS foreman has written in it: they filed it, they were the last to edit
// it, or they added to it through the assistant. Somebody else's log does not
// release them.
//
// It is a hold on the phone, never a trap: no job on the shift, no signal, or
// a read that fails all let the clock-out through. The assistant applies the
// same rule (clockAction in supabase/functions/ask/core.ts).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { stopWorkForClock, syncWork } from "./customWork/queue";
import type { WorkSession } from "./customWork/model";
import { requestDailyLog, type ClockedOutDetail } from "./dailyLogNudge";
import { localDateISO } from "./dailyLogDay";
import { getMyProfile } from "./install/api";
import { supabase } from "./supabase";

/** Does this person still owe today's log on this job? False when unsure. */
export async function owesDailyLog(projectId: string, profileId: string, logDate: string): Promise<boolean> {
  const log = await supabase.from("daily_logs").select("id, filed_by, updated_by").eq("project_id", projectId).eq("log_date", logDate).maybeSingle();
  if (log.error) return false;
  if (!log.data) return true;
  if (log.data.filed_by === profileId || log.data.updated_by === profileId) return false;
  const mine = await supabase.from("daily_log_contributions").select("id").eq("log_id", log.data.id).eq("actor_id", profileId).limit(1);
  return !mine.error && !mine.data?.length;
}

/** For a Clock out button: `owed` holds it until this foreman's log is in. */
export function useDailyLogHold(projectId: string | null | undefined): { owed: boolean; logDate: string; writeLog: (job?: ClockedOutDetail["job"]) => void } {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ["myProfile"], queryFn: getMyProfile });
  const logDate = localDateISO();
  const foreman = me.data?.role === "foreman";
  const owed = useQuery({
    // Under ["dailyLog", job, day], which the log dialog refreshes on save.
    queryKey: ["dailyLog", projectId, logDate, "hold", me.data?.id],
    queryFn: () => owesDailyLog(projectId!, me.data!.id, logDate),
    enabled: foreman && !!projectId && !!me.data?.id,
    retry: false,
  });
  // Writing the log is not Setup or a unit: the activity timer stops here,
  // exactly as clocking out would stop it, and the job clock keeps paying
  // (Matthew, 2026-12-07). A stop that cannot be queued is left to the clock-out.
  const writeLog = (job?: ClockedOutDetail["job"]) => {
    if (!projectId) return;
    const profileId = me.data?.id;
    if (profileId) {
      const sessions = queryClient.getQueryData<WorkSession[]>(["customWorkSessions", profileId, "mine"]) ?? [];
      void stopWorkForClock(profileId, sessions, new Date().toISOString()).then(() => syncWork(profileId)).catch(() => undefined);
    }
    requestDailyLog(projectId, job);
  };
  return { owed: foreman && owed.data === true && (typeof navigator === "undefined" || navigator.onLine), logDate, writeLog };
}
