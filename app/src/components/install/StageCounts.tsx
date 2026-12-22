import type { countStages } from "../../lib/install/unitStage";
import "./stageCounts.css";

/** How many units are done, in progress and not started, in the map's colors. */
export function StageCounts({ count, label, es = false }: { count: ReturnType<typeof countStages>; label: string; es?: boolean }) {
  return <ul className="stage-counts" aria-label={es ? `Avance, ${label}` : `Progress, ${label}`}>
    <li data-stage="done"><b>{count.done}</b> {es ? "terminadas" : "done"}</li>
    <li data-stage="started"><b>{count.started}</b> {es ? "en curso" : "in progress"}</li>
    <li data-stage="waiting"><b>{count.waiting}</b> {es ? "sin empezar" : "not started"}</li>
  </ul>;
}
