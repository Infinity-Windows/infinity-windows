import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useClock } from "../clockContext";
import { listWorkSessions, listWorkUnits } from "../customWork/api";
import type { WorkSession, WorkUnit } from "../customWork/model";
import { readActivityDone } from "../installerWorkflow/sharedPlan";
import type { ActivityDoneMark } from "../installerWorkflow/unitProgress";
import { readUnitState } from "../installerWorkflow/unitState";
import { isInstallInProgress } from "./installTimer";
import type { ProjectOpening } from "./types";

/** Where the whole unit stands, for the map's colors and the job's counts. */
export type UnitStage = "waiting" | "started" | "done";
export type UnitStages = ReadonlyMap<string, UnitStage>;

/** Done is the whole unit marked complete. Any recorded work before that is started. */
export function unitStages(openings: readonly ProjectOpening[], sessions: readonly WorkSession[], units: readonly WorkUnit[],
  marks: readonly ActivityDoneMark[]): UnitStages {
  const state = readUnitState({ sessions, units, marks });
  const touched = new Set(sessions.map(session => state.openingOf(session)));
  return new Map(openings.map(opening => [opening.id,
    opening.status === "installed" || state.complete(opening.id) ? "done"
      : touched.has(opening.id) || state.lastDone(opening.id) || isInstallInProgress(opening) ? "started" : "waiting"]));
}

export const countStages = (ids: readonly string[], stages: UnitStages) => {
  const count = { done: 0, started: 0, waiting: 0 };
  for (const id of ids) count[stages.get(id) ?? "waiting"]++;
  return count;
};

/** Undefined until the job's work is read, so nothing reads "not started" by mistake. */
export function useUnitStages(projectId: string, openings: readonly ProjectOpening[]): UnitStages | undefined {
  const account = useClock().profileId ?? "";
  const units = useQuery({ queryKey: ["customWorkUnits", account, projectId], queryFn: () => listWorkUnits(projectId), enabled: !!account, refetchInterval: 30000 }).data;
  const sessions = useQuery({ queryKey: ["customWorkSessions", account, projectId], queryFn: () => listWorkSessions(projectId), enabled: !!account, refetchInterval: 30000 }).data;
  const marks = useQuery({ queryKey: ["planActivityDone", projectId, account], queryFn: () => readActivityDone(projectId), enabled: !!account, refetchInterval: 15000 }).data;
  return useMemo(() => units && sessions && marks ? unitStages(openings, sessions, units, marks) : undefined, [openings, sessions, units, marks]);
}
