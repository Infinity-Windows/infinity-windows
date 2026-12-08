// Every active job's Plan in one read, for the foreman's Crew view of the
// Schedule tab (2026-12-05: the Plan decides who is assigned).
import { listProjects } from "../api";
import { listProfiles } from "../install/api";
import type { PlanBlock } from "./jobPlan";
import { readSharedPlan } from "./sharedPlan";

export type CrewPlanJob = { projectId: string; jobName: string; blocks: PlanBlock[] };
export type CrewPlans = { jobs: CrewPlanJob[]; names: Record<string, string> };

/** Every active job's Plan inside the window. A job whose Plan this person
 * may not read is skipped rather than failing the whole view. */
export async function readCrewPlans(from: string, to: string): Promise<CrewPlans> {
  const [projects, profiles] = await Promise.all([listProjects(), listProfiles()]);
  const jobs = await Promise.all(projects.map(async (job) => {
    const plan = await readSharedPlan(job.id).catch(() => null);
    const blocks = (plan?.blocks ?? []).filter((block) => block.start <= to && block.end >= from);
    return { projectId: job.id, jobName: job.name || job.job_code || "", blocks };
  }));
  return {
    jobs: jobs.filter((job) => job.blocks.length),
    names: Object.fromEntries(profiles.map((p) => [p.id, p.display_name ?? ""])),
  };
}
