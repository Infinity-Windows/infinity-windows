import { drawingName } from "./drawingName";
import { possibleSameOpening } from "../../lib/install/markHint";
import type { ProjectMarkSpec } from "../../lib/install/specs";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SquareDashed } from "lucide-react";
import { UnitTile } from "../../components/install/UnitTile";
import { fitviewCalibration, mergeFitviewWrite, DEFAULT_WALL_HEIGHT_M } from "../../lib/fitview/adapter";
import { currentMeasurement, withinPlacementLimit } from "../../lib/install/placementTolerance";
import { downloadPlanset, listOpenings, listPlanOutlines, listPlansets, savePlanOutline, updateOpening, uploadPlanset } from "../../lib/install/api";
import { formatInchesMm, MM_PER_INCH } from "../../lib/install/dimensionEntry";
import { type FaceDir } from "../../lib/install/elevationRead";
import { formatApiError } from "../../lib/install/errors";
import { buildJobMap, clearJobMap, type MapBuildReport } from "../../lib/install/jobMapBuild";
import { loadPdfTask } from "../../lib/install/pdf";
import type { PlanOutline, ProjectOpening } from "../../lib/install/types";
import { unitDefinitionDiagram } from "../../lib/install/unitDefinitionDiagram";
import { unitKindLabel } from "../../lib/install/unitDetails";
import { pinImportedUnit } from "../../lib/install/unitImportMap";
import { drawSharpCrop } from "./drawingCrop";
import { refineWithElevations, type RefineReport } from "./refineWithElevations";
import "../../components/install/unitTile.css";

import { floorsOf, read, sillEvidence, heightOf, standsOnFloor, onSheet, SILL, type Placed, type Skins } from "./UnitModel";
import { UnitExplorer } from "./UnitExplorer";

/** Elevations already drawn, kept through the remount a rebuild causes. */
const drawnSkins = new Map<string, Skins>();
/** Being drawn now. A second drawing of the same sheets at the same time can hang both, and a remount would start one. */
const drawingSkins = new Set<string>();
const NO_SKINS: Skins = {};

/** Each face's elevation, cut from the kept plan at the place the fit gave it. Empty until drawn. */
function useSkins(projectId: string, base: PlanOutline | undefined) {
  const faces = base ? read(base).faces : undefined;
  const from = (faces && Object.values(faces).find(face => face.sheet?.plansetId)?.sheet?.plansetId) || base?.planset_id;
  const key = base && faces && Object.values(faces).some(face => face.sheet) ? `${from}|${JSON.stringify(faces)}` : "";
  const drawn = useSyncExternalStore(watchRuns, () => drawnSkins.get(key));
  useEffect(() => {
    if (!key || !base || !faces || drawnSkins.has(key) || drawingSkins.has(key)) return;
    drawingSkins.add(key);
    void (async () => {
      const planset = (await listPlansets(projectId)).find(row => row.id === from);
      if (!planset) return;
      const task = loadPdfTask(await downloadPlanset(planset));
      try {
        const pdf = await task.promise;
        const skins: Skins = {};
        // One at a time: two views share a sheet, and a sheet drawn twice at once can hang.
        for (const dir of Object.keys(faces) as FaceDir[]) {
          const face = faces[dir], sheet = face?.sheet;
          if (!face || !sheet) continue;
          const top = Math.max(12, ...face.roofline.map(run => run[2])) + 1.5;
          const crop = {
            left: Math.max(0, Math.min(sheet.left, sheet.right) - .004), right: Math.min(1, Math.max(sheet.left, sheet.right) + .004),
            top: Math.max(0, sheet.base - top * sheet.perM), bottom: Math.min(1, sheet.base + .5 * sheet.perM),
          };
          skins[dir] = { url: await drawSharpCrop(pdf, sheet.page, crop, 2400), crop };
        }
        drawnSkins.set(key, skins);
      } finally {
        void task.destroy();
      }
    })().catch(() => undefined).finally(() => { drawingSkins.delete(key); for (const wake of watchers) wake(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is the faces and the plan
  }, [key, projectId]);
  return drawn ?? NO_SKINS;
}

const heading = { margin: "0 0 6px", fontSize: 13, textTransform: "uppercase", letterSpacing: ".04em" } as const;
const GRADES = {
  read: ["Read", "#3fae6b"], estimated: ["Estimated", "#e0a030"], assumed: ["Assumed", "#8a8f98"], none: ["Not done", "#8a8f98"],
} as const;
type Grade = keyof typeof GRADES;
type Reports = { built?: MapBuildReport | "no-plan" | "no-marks"; refined?: RefineReport };
/** The last run's reports and what is running now, per job, kept through the remount the run itself causes. */
const lastReports = new Map<string, Reports>();
const runningNow = new Map<string, string>();
const watchers = new Set<() => void>();
const watchRuns = (wake: () => void) => { watchers.add(wake); return () => { watchers.delete(wake); }; };

/**
 * The model with its toolbox. The toolbox says, stage by stage, what each
 * part of the model rests on: printed on a drawing (Read), worked out by the
 * tracer or the AI (Estimated), or a default (Assumed). There is no score:
 * nothing here measures the model against the building, and nothing has been
 * checked by a person (Matt, 2026-12-01: "way too overconfident").
 */
export function JobModelPanel({ projectId, outlines, openings, specs = [], canEdit, initialFocus }: {
  specs?: readonly ProjectMarkSpec[];
  projectId: string;
  outlines: readonly PlanOutline[];
  openings: readonly ProjectOpening[];
  canEdit: boolean;
  initialFocus?: string;
}) {
  const client = useQueryClient();
  const docs = useQuery({ queryKey: ["plansets", projectId], queryFn: () => listPlansets(projectId) });
  const floors = useMemo(() => floorsOf(outlines, openings), [outlines, openings]);
  const skins = useSkins(projectId, floors[0]?.outline);
  const [pickedId, setPickedId] = useState<string | undefined>(initialFocus);
  const [placingId, setPlacingId] = useState<string>();
  const [level, setLevel] = useState<number | null>(null);
  const running = useSyncExternalStore(watchRuns, () => runningNow.get(projectId) ?? "");
  const setRunning = (label: string) => { runningNow.set(projectId, label); for (const wake of watchers) wake(); };
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [sure, setSure] = useState(false);
  const reports = useSyncExternalStore(watchRuns, () => lastReports.get(projectId)) ?? {};
  const setReports = (next: Reports) => { lastReports.set(projectId, next); for (const wake of watchers) wake(); };
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ["openings", projectId] }),
    client.invalidateQueries({ queryKey: ["planOutlines", projectId] }),
  ]);

  const onModel = (opening: ProjectOpening) => floors.some(({ outline }) => onSheet(opening, outline));
  const conflicts = openings.filter(o => onModel(o) && o.unit_details?.drawingSource?.conflict &&
    o.planset_id === o.unit_details.drawingSource.plansetId);
  const unplaced = openings.filter(opening => !onModel(opening));
  const picked = openings.find(opening => opening.id === pickedId && onModel(opening));
  const placing = openings.find(opening => opening.id === placingId);

  const run = async (steps: [string, () => Promise<void>][]) => {
    setError("");
    setSure(false);
    try {
      for (const [label, step] of steps) { setRunning(label); await step(); await refresh(); }
    } catch (problem) {
      setError(formatApiError(problem));
    } finally {
      setRunning("");
    }
  };
  const build: [string, () => Promise<void>] = ["Placing units and tracing walls…", async () => { setReports({ built: await buildJobMap(projectId) }); }];
  const placeMissing: typeof build = ["Placing unpinned units…",async()=>setReports({built:await buildJobMap(projectId,"place")})];
  const traceMissing: typeof build = ["Tracing missing walls…",async()=>setReports({built:await buildJobMap(projectId,"outline")})];
  const refine: [string, () => Promise<void>] = ["Measuring the elevations…", async () => {
    // Read afresh: a build in the same run has just changed both.
    const [units, traced] = await Promise.all([listOpenings(projectId), listPlanOutlines(projectId)]);
    const plan = traced.filter(row => !(row.features as { fitview?: { model?: unknown } } | null)?.fitview?.model);
    setReports({ ...lastReports.get(projectId), refined: plan.length ? await refineWithElevations(projectId, floorsOf(plan.filter(row => row.planset_id === plan[0].planset_id), units), units) : "no-elevations" });
  }];
  const fitIfNeeded: [string, () => Promise<void>] = [refine[0], async () => {
    const built = lastReports.get(projectId)?.built;
    if (typeof built === "object" && !built.fitted) await refine[1]();
  }];
  const clear: [string, () => Promise<void>] = ["Clearing the model…", async () => { await clearJobMap(projectId); setReports({}); setPickedId(undefined); }];

  const place: Placed = (floor, at, inside) => {
    const unit = placing;
    if (!unit) return;
    setPlacingId(undefined);
    void run([[`Placing ${unit.opening_code}…`, async () => {
      const target = floors[floor].outline;
      await pinImportedUnit(unit.id, target.planset_id, { sheet: target.page_number, ...at }, true);
      for (const { outline } of floors) {
        const before = read(outline).inside ?? [];
        const after = [...before.filter(id => id !== unit.id), ...(inside && outline === target ? [unit.id] : [])];
        if (after.length === before.length && after.every(id => before.includes(id))) continue;
        await savePlanOutline({
          outlineId: outline.id, projectId, plansetId: outline.planset_id, pageNumber: outline.page_number,
          points: outline.points, pageAspect: outline.page_aspect, features: mergeFitviewWrite(outline.features, { inside: after }),
        });
      }
      setPickedId(unit.id);
    }]]);
  };
  const add = async (file: File | undefined) => {
    if (!file) return;
    setNote("Adding…");
    try {
      await uploadPlanset(projectId, file);
      await client.invalidateQueries({ queryKey: ["plansets", projectId] });
      setNote("Kept with the job. Fit to elevations reads it.");
    } catch (problem) {
      setNote(formatApiError(problem));
    }
  };

  const real = openings.filter(opening => !opening.unit_details?.placeholder);
  const placedCount = openings.filter(onModel).length;
  const measured = outlines.filter(outline => fitviewCalibration(outline.features).longSideM).length;
  const storeys = outlines.length > 0 && outlines.every(outline => fitviewCalibration(outline.features).wallHeightM);
  const inWall = openings.filter(opening => onModel(opening) && !standsOnFloor(opening));
  const sillRead = inWall.filter(opening => {
    const outline = outlines.find(row => onSheet(opening, row));
    if (!outline) return false;
    const { fitted, projection } = sillEvidence(opening, outline);
    return projection ? withinPlacementLimit(projection.edgeMm) : fitted != null;
  }).length;
  const checked = openings.flatMap(o=>{
    const floor=outlines.find(row=>onSheet(o,row));
    const m=floor && currentMeasurement(o,read(floor).measured);
    return m ? [m] : [];
  });
  const alongRead = outlines.reduce((sum, outline) => sum + Object.keys(read(outline).along ?? {}).filter(id => openings.some(opening => opening.id === id && onModel(opening))).length, 0);
  const sized = real.filter(opening => opening.unit_details?.width && opening.unit_details?.height).length;
  const raked = real.filter(opening => opening.unit_details?.lean).length;
  const corners = real.filter(opening => opening.unit_details?.cornerDeg).length;
  const faces = Object.values(floors[0] ? read(floors[0].outline).faces ?? {} : {});
  const worn = faces.filter(face => face.sheet);
  const used = new Set(outlines.flatMap(outline => [outline.planset_id, ...Object.values(read(outline).faces ?? {}).flatMap(face => face.sheet?.plansetId ?? [])]));
  const plan = docs.data?.find(doc => used.has(doc.id)) ?? docs.data?.find(doc => doc.kind === "building");
  const stages: [Grade, string, string][] = [
    [plan ? "read" : "none", "Drawings", plan ? `${drawingName(plan.storage_path)}${plan.page_count ? `, ${plan.page_count} pages` : ""}` : "No plan kept with this job yet."],
    [placedCount ? "estimated" : "none", "Units on the plan", placedCount
      ? `${placedCount} of ${openings.length} set on their plan marks. A mark names a type, so identical units may be swapped, and each sits at its mark, not at measured edges.`
      : "No unit has a place yet."],
    [outlines.length ? "estimated" : "none", "Walls", outlines.length
      ? `Traced automatically from ${outlines.length} floor ${outlines.length === 1 ? "plan" : "plans"}. Scale ${measured === outlines.length ? "read from the plan's scale note" : "assumed"}.`
      : "Not traced yet."],
    [sized ? "read" : "none", "Unit sizes and shapes", `${sized} of ${real.length} sizes from shop drawings; ${raked} raked, ${corners} corner${corners ? " (corner legs assumed equal)" : ""}.${openings.length > real.length ? ` ${openings.length - real.length} placeholder with a rough size.` : ""}`],
    [storeys ? "read" : "assumed", "Storey heights", storeys ? `${outlines.map(outline => heightOf(outline).toFixed(2)).join(" and ")} m, from the level lines on the elevations.` : `${DEFAULT_WALL_HEIGHT_M} m each until elevations are read.`],
    [alongRead || checked.length ? "read" : "none", "Units along each wall", checked.length
      ? `${checked.length} checked against the plan. ${checked.filter(m=>m.projection).length} also checked against all four elevation edges.`
      : alongRead
      ? `${alongRead} of ${placedCount} measured off the elevations: each is the pair of jambs its own width apart, drawn at its mark. The rest sit at their plan marks.`
      : "At their plan marks until the elevations are measured."],
    [sillRead ? "read" : "assumed", "Sill heights", sillRead ? `${sillRead} of ${inWall.length} measured off the elevations. Other sills follow similar units when possible, otherwise ${SILL} m.` : `Similar units guide estimates when possible. Otherwise the default is ${SILL} m.`],
    [worn.length ? "read" : "none", "Elevations on the walls", worn.length
      ? `${worn.length} faces wear their elevation (${worn.map(face => face.name).join(", ")}), slid onto the plan's corners at the drawing's own scale, with parapets at their stated heights.`
      : "Plain flat-topped walls until the elevations are measured."],
    ["none", "Checked by a person", "Nothing on this model has been checked against the drawings or the building."],
  ];
  const built = reports.built, refined = reports.refined;
  const loose = [
    ...(typeof built === "object" ? [
      built.unplaced.length ? `${built.unplaced.length} units have no mark to sit on: ${built.unplaced.slice(0, 12).map(row => row.code).join(", ")}` : "",
      built.spareMarks ? `${built.spareMarks} plan marks have no unit on them.` : "",
      built.stage!=="outline" && built.sharedMarks ? `${built.sharedMarks} identical units were shared out among their marks in plan order.` : "",
      built.untraced.length ? `No building outline found on plan sheet ${built.untraced.join(", ")}.` : "",
    ] : []),
    built === "no-plan" ? "This job has no plan PDF yet. Add one below." : "",
    built === "no-marks" ? "No unit marks were found on this job's plan." : "",
    refined === "no-elevations" ? "No elevation sheets with unit marks were found in the plan." : "",
    ...(typeof refined === "object" ? [...refined.failed.map(name => `The ${name} elevation could not be tied to a face of the plan.`), ...refined.unsure] : []),
  ].filter(Boolean);
  const size = (opening: ProjectOpening) => opening.unit_details?.width && opening.unit_details?.height
    ? `${formatInchesMm(opening.unit_details.width * MM_PER_INCH)} × ${formatInchesMm(opening.unit_details.height * MM_PER_INCH)}` : undefined;

  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
      {floors.length > 0 && <div style={{ flex: "1 1 420px", minWidth: 0 }}>
        {conflicts.length > 0 && <details className="card" style={{ padding: 12 }}>
          <summary>Check drawing conflicts ({conflicts.length})</summary>
          {conflicts.map(o => <p key={o.id}>
            <button type="button" onClick={() => { setLevel(null); setPickedId(o.id); }}>{o.opening_code}</button>
            {" "}{o.unit_details?.drawingSource?.conflict}
          </p>)}
        </details>}
        <UnitExplorer initialFocus={initialFocus} {...{ floors, openings, skins, pickedId, level, setLevel, setPickedId }} placing={Boolean(placing)} onPlace={place} />
        {placing && <div className="card" role="status" style={{ padding: 12, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span><strong>{placing.opening_code}</strong>: tap a wall to set it there. For a unit inside the building, show one level and tap its floor.</span>
          <button type="button" className="button-like" style={{ marginLeft: "auto" }} onClick={() => setPlacingId(undefined)}>Cancel</button>
        </div>}
        {picked && !placing && <div className="card" role="status" style={{ padding: 12, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span className="row-gap" style={{ marginLeft: "auto", flexWrap: "wrap" }}>
            {canEdit && <button type="button" className="button-like" onClick={() => setPlacingId(picked.id)}>Move</button>}
            {canEdit && <button type="button" className="button-like" onClick={() => void run([[`Taking ${picked.opening_code} off…`, async () => { await updateOpening(picked.id, { pin_x: null, pin_y: null }); }]])}>Take off the model</button>}
            <Link className="button-like" to={`/projects/${projectId}/opening/${picked.id}`}>Open unit</Link>
          </span>
        </div>}
      </div>}
      <aside className="card" style={{ flex: "1 1 300px", maxWidth: floors.length ? 400 : undefined, padding: 12, display: "grid", gap: 14 }}>
        <section>
          <h3 style={heading}>Draft model</h3>
          <small className="muted">Built by reading the drawings, in these stages. Read means measured off a drawing at its printed scale. Estimated means worked out by the tracer and likely off in places.</small>
          <ol style={{ listStyle: "none", padding: 0, margin: "8px 0", display: "grid", gap: 8, fontSize: 13 }}>
            {stages.map(([grade, name, detail], index) => (
              <li key={name}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong>{index + 1}. {name}</strong>
                  <span style={{ color: GRADES[grade][1], border: `1px solid ${GRADES[grade][1]}`, borderRadius: 999, padding: "0 8px", fontSize: 11, whiteSpace: "nowrap", alignSelf: "center" }}>{GRADES[grade][0]}</span>
                </div>
                <span className="muted">{detail}</span>
              </li>
            ))}
          </ol>
          {canEdit && <div className="row-gap" style={{ flexWrap: "wrap" }}>
            {running ? <span role="status">{running}</span> : <>
              {(outlines.length === 0 || unplaced.some(opening => !opening.unit_details?.placeholder)) &&
                <button type="button" className="button-like" onClick={() => void run(outlines.length ? [build] : [build, fitIfNeeded])}>Build from drawings</button>}
              <details>
                <summary>Run one step</summary>
                <div className="row-gap" style={{flexWrap:"wrap",marginTop:8}}>
                  <button type="button" className="button-like" onClick={()=>void run([placeMissing])}>Place unpinned units</button>
                  <button type="button" className="button-like" onClick={()=>void run([traceMissing])}>Trace missing walls</button>
                  {outlines.length > 0 && <button type="button" className="button-like" onClick={() => void run([refine])}>Fit to elevations</button>}
                </div>
                <small>Use saved units and drawings. Existing pins and wall outlines stay in place.</small>
              </details>
              {outlines.length > 0 && (sure
                ? <>
                  <button type="button" className="button-like" onClick={() => void run([clear])}>Clear the model only</button>
                  <button type="button" className="button-like" onClick={() => void run([clear, build, fitIfNeeded])}>Clear and rebuild</button>
                </>
                : <button type="button" className="button-like" onClick={() => setSure(true)}>Start over</button>)}
            </>}
          </div>}
          {error && <p role="alert" className="muted">{error}</p>}
          {typeof built==="object" && built.stage==="place" && <small role="status">{built.placed} placed · {built.alreadyPlaced} pins kept</small>}
          {typeof built==="object" && built.stage==="outline" && <small role="status">{built.outlined.length} new floor outlines · No pins changed</small>}
          {loose.length > 0 && <>
            <h3 style={{ ...heading, marginTop: 10 }}>To check from the last run</h3>
            <ul className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>{loose.map(item => <li key={item}>{item}</li>)}</ul>
          </>}
        </section>
        <section>
          <h3 style={heading}>Not on the model ({unplaced.length})</h3>
          {unplaced.length ? <div className="unit-tiles">
            {unplaced.map(opening => {
              const similar = possibleSameOpening(opening, openings, specs);
              const diagram = unitDefinitionDiagram(opening.unit_details ?? undefined, 100, 65);
              const chosen = placingId === opening.id;
              return <UnitTile key={opening.id} code={opening.opening_code}
                picture={diagram ? <img alt="" src={`data:image/svg+xml,${encodeURIComponent(diagram)}`}/> : <SquareDashed size={26}/>}
                status={size(opening)} statusTitle={opening.unit_details?.basis === "rough" ? "Rough opening" : undefined}
                card={{ role: "article", "aria-label": `Unit ${opening.opening_code}`, "data-selected-unit": chosen }}
                pick={{ "data-included": chosen, "aria-pressed": chosen, "aria-label": `Place unit ${opening.opening_code} on the model`,
                  disabled: !canEdit || !floors.length || Boolean(running), onClick: () => setPlacingId(chosen ? undefined : opening.id) }}>
                <small>{opening.unit_details?.configuration || (opening.unit_details?.kind ? unitKindLabel(opening.unit_details.kind) : "Type unspecified")}{opening.unit_details?.placeholder ? " · placeholder" : ""}</small>
                {similar && <small>Possibly the same as {similar}. Size and operation match. Check before placing.</small>}
              </UnitTile>;
            })}
          </div> : <small className="muted">Every unit has a place.</small>}
          {unplaced.length > 0 && canEdit && floors.length > 0 && <small className="muted">Tap a unit, then tap where it goes on the model.</small>}
        </section>
        <section>
          <h3 style={heading}>Documents</h3>
          {docs.data?.length ? <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6, fontSize: 13 }}>
            {docs.data.map(doc => (
              <li key={doc.id}>
                <div title={doc.storage_path.split("/").pop()} style={{ overflowWrap: "anywhere" }}>{drawingName(doc.storage_path)}</div>
                <small className="muted">
                  {doc.page_count ? `${doc.page_count} pages · ` : ""}
                  {used.has(doc.id) ? "The model is built from this." : doc.kind === "specs" ? "Specs" : "Kept. Not read into the model yet."}
                </small>
              </li>
            ))}
          </ul> : <small className="muted">{docs.isLoading ? "Loading…" : "No drawings kept with this job yet."}</small>}
          {canEdit && <label className="button-like" style={{ marginTop: 8, display: "inline-block" }}>
            Add elevations or drawings
            <input type="file" accept="application/pdf,.pdf" hidden onChange={event => { void add(event.target.files?.[0]); event.target.value = ""; }}/>
          </label>}
          {note && <p role="status" className="muted" style={{ margin: "6px 0 0" }}>{note}</p>}
        </section>
      </aside>
    </div>
  );
}
