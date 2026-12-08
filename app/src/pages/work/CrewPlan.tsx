// The foreman's Crew view of the Schedule tab, read from the jobs' Plans.
//
// 2026-12-05 (Matthew): the Plan decides who is assigned, so "who is my crew
// on, and when" is every job's Plan laid out by day, not the Scheduling
// board. View only: a job's name opens its Plan tab, where it is changed.
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { useLanguage } from "../../lib/i18n";
import { pilotActivityColor } from "../../lib/installerWorkflow/pilotActivities";
import type { CrewPlanJob, CrewPlans } from "../../lib/installerWorkflow/crewPlans";
import { ActivityIcon, activityLabel } from "../installerPilot/workdayActivities";

export function CrewPlan({ plans, today }: { plans: CrewPlans; today: string }) {
  const { lang } = useLanguage();
  const es = lang === "es";
  const dayLabel = new Intl.DateTimeFormat(lang, { weekday: "short", month: "short", day: "numeric" });
  const dayName = (iso: string) => dayLabel.format(new Date(iso + "T12:00:00"));
  // A block already under way belongs to today, as it does on the Workday.
  const days = new Map<string, Map<string, CrewPlanJob>>();
  for (const job of plans.jobs) for (const block of job.blocks) {
    const day = block.start < today ? today : block.start;
    const jobs = days.get(day) ?? new Map<string, CrewPlanJob>();
    const group = jobs.get(job.projectId) ?? { ...job, blocks: [] };
    group.blocks.push(block);
    days.set(day, jobs.set(job.projectId, group));
  }
  const title = es ? "Plan del equipo" : "Crew plan";
  return (
    <section className="ws-card ws-upcoming-plan" aria-label={title} data-testid="schedule-crew-plan">
      <h2 className="ws-h2">{title}</h2>
      {[...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, jobs]) => (
        <section className="ws-plan-date" key={day}>
          <h3 className="ws-plan-date-label"><time dateTime={day}>{day === today ? (es ? "Hoy" : "Today") : dayName(day)}</time></h3>
          <div className="ws-plan-jobs">{[...jobs.values()].map((job) => (
            <section className="ws-plan-job" key={job.projectId}>
              <h4><Link to={`/projects/${job.projectId}?tab=planner`}>{job.jobName}</Link></h4>
              {job.blocks.map((block) => {
                const people = [...new Set(block.installerIds)].map((id) => plans.names[id]).filter(Boolean);
                const units = block.openingIds.length;
                return (
                  <article className="ws-plan-entry" key={block.id}
                    style={{ "--activity-color": pilotActivityColor(`${block.kind}:${block.activity}`) } as CSSProperties}>
                    <div className="ws-plan-row">
                      <span className="ws-plan-icon"><ActivityIcon activity={block.activity} /></span>
                      <strong>{activityLabel(block.activity, es)}</strong>
                      <span className="ws-plan-meta">
                        {block.end > day && <span>{es ? "hasta" : "through"} {dayName(block.end)}</span>}
                        {units > 0 && <span>{units} {es ? (units === 1 ? "unidad" : "unidades") : (units === 1 ? "unit" : "units")}</span>}
                      </span>
                    </div>
                    <p className="ws-meta" style={{ margin: "0 0 6px 34px" }}>
                      {people.length ? people.join(", ") : (es ? "Nadie asignado" : "Nobody assigned")}
                    </p>
                  </article>
                );
              })}
            </section>
          ))}</div>
        </section>
      ))}
    </section>
  );
}
