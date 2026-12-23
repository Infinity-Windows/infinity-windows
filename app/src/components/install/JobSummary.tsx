import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, RefreshCw } from "lucide-react";
import { buildFactsKey, getBuildFacts } from "../../lib/install/buildFacts";
import { formatApiError } from "../../lib/install/errors";
import { syncMaterials } from "../../lib/install/materialSync";
import type { ProjectOpening } from "../../lib/install/types";
import { jobMaterials, materialSize, unsyncedUnits } from "../../lib/install/unitMaterials";
import { countStages, type UnitStages } from "../../lib/install/unitStage";
import { StageCounts } from "./StageCounts";
import "./jobSummary.css";

const units = (count: number) => `${count} ${count === 1 ? "unit" : "units"}`;

/** One line over the unit list: how much is done. Tapping it opens the bar and the materials. */
export function JobSummary({ projectId, openings, stages, specOf, ready }: {
  projectId: string;
  openings: readonly ProjectOpening[];
  stages?: UnitStages;
  specOf: NonNullable<Parameters<typeof unsyncedUnits>[2]>;
  /** The job's size sheet is read, so a missing size is really missing. */
  ready: boolean;
}) {
  const client = useQueryClient();
  const facts = useQuery({ queryKey: buildFactsKey(projectId), queryFn: () => getBuildFacts(projectId) });
  const [syncing, setSyncing] = useState("");
  const [result, setResult] = useState("");
  const count = stages && countStages(openings.map(row => row.id), stages);
  const percent = count && Math.round(count.done / openings.length * 100);
  const { rows, estimated, setByHand } = jobMaterials(openings);
  const known = ready && facts.isSuccess;
  const waiting = known ? unsyncedUnits(openings, facts.data, specOf).length : 0;
  const unsized = known ? openings.filter(row => !materialSize(row, specOf(row))).length : 0;
  const sync = async () => {
    setResult(""); setSyncing("Syncing…");
    try {
      const { saved, total, problem } = await syncMaterials(client, projectId, specOf, (done, all) => setSyncing(all ? `Syncing ${done} of ${all}…` : "Syncing…"));
      setResult(problem ? `Updated ${saved} of ${units(total)}. ${problem}` : total ? `Updated ${units(saved)}.` : "Already up to date.");
    } catch (error) { setResult(formatApiError(error)); }
    finally { setSyncing(""); }
  };
  return <details className="job-summary" aria-label="Job summary">
    <summary>
      <i className="stage-dot" data-stage={count?.done ? "done" : count?.started ? "started" : "waiting"} aria-hidden="true" />
      <strong>{count ? `${count.done} of ${openings.length} done` : "--"}</strong>
      {!!count?.started && <span>{count.started} in progress</span>}
      <span className="job-summary-more">Progress and materials</span><ChevronDown size={16} aria-hidden="true" />
    </summary>
    <div className="job-summary-body"><div>
      <h2>Progress{percent !== undefined && <span>{percent}%</span>}</h2>
      {count ? <>
        <div className="job-summary-bar" role="img" aria-label={`${percent}% of units done`}>
          <i data-stage="done" style={{ flexGrow: count.done }} /><i data-stage="started" style={{ flexGrow: count.started }} /><i style={{ flexGrow: count.waiting }} />
        </div>
        <StageCounts count={count} label="whole job" />
      </> : <p>--</p>}
    </div>
    <div>
      <div className="job-summary-head">
        <h2>Materials estimate</h2>
        <button type="button" disabled={!known || !!syncing} onClick={() => void sync()}><RefreshCw size={15} aria-hidden="true" />{syncing || "Sync materials estimate"}</button>
      </div>
      <dl>{rows.map(row => <div key={row.key}><dt>{row.name[0]}</dt><dd>{estimated ? <>{row.total.toLocaleString()} <small>{row.unit[0]}</small></> : "--"}</dd></div>)}</dl>
      <p role="status">{result || [
        waiting > 0 ? (estimated ? `${units(waiting)} changed or added since the last sync.` : "Sync to estimate this job.") : "",
        unsized > 0 ? `${units(unsized)} not in this estimate yet.` : "",
        setByHand > 0 ? `${units(setByHand)} set by hand; a sync keeps those.` : "",
      ].filter(Boolean).join(" ")}</p>
    </div></div>
  </details>;
}
