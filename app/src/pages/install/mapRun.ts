import { useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { listOpenings, listPlanOutlines } from "../../lib/install/api";
import { formatApiError } from "../../lib/install/errors";
import { buildJobMap, clearJobMap, type MapBuildReport } from "../../lib/install/jobMapBuild";
import type { RefineReport } from "./refineWithElevations";

// One map build per job, shared by the Unit Builder and the Maps tab, so a
// build started from either shows on both and cannot be started twice.
type Reports = { built?: MapBuildReport | "no-plan" | "no-marks"; refined?: RefineReport };
type Step = [label: string, work: () => Promise<void>];
/** How far the step running now has got. No total means it cannot be counted, only timed. */
export type MapProgress = { since: number; done?: number; total?: number };
/** The last run's reports and what is running now, per job, kept through the remount the run itself causes. */
const lastReports = new Map<string, Reports>();
const runningNow = new Map<string, string>();
const progressNow = new Map<string, MapProgress>();
const lastError = new Map<string, string>();
const watchers = new Set<() => void>();
export const watchRuns = (wake: () => void) => { watchers.add(wake); return () => { watchers.delete(wake); }; };
export const wakeRuns = () => { for (const wake of watchers) wake(); };
const NONE: Reports = {};

export function useMapRun(projectId: string) {
  return {
    running: useSyncExternalStore(watchRuns, () => runningNow.get(projectId) ?? ""),
    progress: useSyncExternalStore(watchRuns, () => progressNow.get(projectId)),
    reports: useSyncExternalStore(watchRuns, () => lastReports.get(projectId) ?? NONE),
    error: useSyncExternalStore(watchRuns, () => lastError.get(projectId) ?? ""),
  };
}

export async function runMapSteps(client: QueryClient, projectId: string, steps: Step[]) {
  if (runningNow.get(projectId)) return;
  lastError.delete(projectId);
  progressNow.set(projectId, { since: Date.now() });
  try {
    for (const [label, work] of steps) {
      runningNow.set(projectId, label);
      progressNow.set(projectId, { since: progressNow.get(projectId)?.since ?? Date.now() });
      wakeRuns();
      await work();
      await Promise.all([
        client.invalidateQueries({ queryKey: ["openings", projectId] }),
        client.invalidateQueries({ queryKey: ["planOutlines", projectId] }),
      ]);
    }
  } catch (problem) {
    lastError.set(projectId, formatApiError(problem));
  } finally {
    runningNow.delete(projectId);
    progressNow.delete(projectId);
    wakeRuns();
  }
}

/** The steps a build is made of. None of them creates or changes a unit's details; they only place saved units. */
export function mapSteps(projectId: string) {
  const report = (next: Reports) => { lastReports.set(projectId, next); wakeRuns(); };
  const tell = (label: string, done?: number, total?: number) => {
    runningNow.set(projectId, label);
    progressNow.set(projectId, { since: progressNow.get(projectId)?.since ?? Date.now(), done, total });
    wakeRuns();
  };
  const build = (stage?: "place" | "outline") => async () => report({ built: await buildJobMap(projectId, stage, tell) });
  const refine = async () => {
    const [{ refineWithElevations }, { floorsOf }] = await Promise.all([import("./refineWithElevations"), import("./UnitModel")]);
    // Read afresh: a build in the same run has just changed both.
    const [units, traced] = await Promise.all([listOpenings(projectId), listPlanOutlines(projectId)]);
    const plan = traced.filter(row => !(row.features as { fitview?: { model?: unknown } } | null)?.fitview?.model);
    report({ ...lastReports.get(projectId), refined: plan.length
      ? await refineWithElevations(projectId, floorsOf(plan.filter(row => row.planset_id === plan[0].planset_id), units), units) : "no-elevations" });
  };
  const measuring = "Checking the elevations…";
  const steps = {
    build: ["Reading the plan…", build()],
    place: ["Reading the plan…", build("place")],
    outline: ["Reading the plan…", build("outline")],
    refine: [measuring, refine],
    fitIfNeeded: [measuring, async () => {
      const built = lastReports.get(projectId)?.built;
      if (typeof built === "object" && !built.fitted) await refine();
    }],
    clear: ["Clearing the map…", async () => { await clearJobMap(projectId); report({}); }],
  } satisfies Record<string, Step>;
  return steps;
}
