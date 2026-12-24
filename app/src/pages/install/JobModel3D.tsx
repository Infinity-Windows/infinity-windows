import { drawingName } from "./drawingName";
import { possibleSameOpening } from "../../lib/install/markHint";
import type { ProjectMarkSpec } from "../../lib/install/specs";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SquareDashed } from "lucide-react";
import { UnitTile } from "../../components/install/UnitTile";
import { mergeFitviewWrite } from "../../lib/fitview/adapter";
import { downloadPlanset, listOpenings, listPlanOutlines, listPlansets, plansetIsViewable, savePlanOutline, updateOpening, uploadPlanset } from "../../lib/install/api";
import { formatInchesMm, MM_PER_INCH } from "../../lib/install/dimensionEntry";
import { type FaceDir } from "../../lib/install/elevationRead";
import { formatApiError } from "../../lib/install/errors";
import { mapSteps, runMapSteps, useMapRun, wakeRuns, watchRuns } from "./mapRun";
import { loadPdfTask } from "../../lib/install/pdf";
import type { PlanOutline, ProjectOpening } from "../../lib/install/types";
import { unitDefinitionDiagram } from "../../lib/install/unitDefinitionDiagram";
import { unitKindLabel } from "../../lib/install/unitDetails";
import { pinImportedUnit } from "../../lib/install/unitImportMap";
import { turnInsideUnits } from "../../lib/install/insideWalls";
import { drawSharpCrop } from "./drawingCrop";
import "../../components/install/unitTile.css";

import { floorsOf, read, onSheet, type Skins } from "./UnitModel";
import { UnitExplorer } from "./UnitExplorer";
import { MapProgress } from "../../components/install/MapProgress";
import { PlanSheets } from "../../components/install/PlanSheets";
import { nearestPointOnOutline } from "../../lib/install/cad";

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
    })().catch(() => undefined).finally(() => { drawingSkins.delete(key); wakeRuns(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key is the faces and the plan
  }, [key, projectId]);
  return drawn ?? NO_SKINS;
}

const heading = { margin: "0 0 6px", fontSize: 13, textTransform: "uppercase", letterSpacing: ".04em" } as const;
/** The map with what a person can do to it: build, place, move and take off. */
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
  const { running, progress, reports, error } = useMapRun(projectId);
  const [sheets, setSheets] = useState(false);
  const mapRef = useRef<HTMLDivElement>(null);
  // On a phone the list of unplaced units is well below the map they go on.
  useEffect(() => { if (placingId) mapRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }); }, [placingId]);
  const [note, setNote] = useState("");
  const [sure, setSure] = useState(false);

  const onModel = (opening: ProjectOpening) => floors.some(({ outline }) => onSheet(opening, outline));
  const conflicts = openings.filter(o => onModel(o) && o.unit_details?.drawingSource?.conflict &&
    o.planset_id === o.unit_details.drawingSource.plansetId);
  const unplaced = openings.filter(opening => !onModel(opening));
  const picked = openings.find(opening => opening.id === pickedId && onModel(opening));
  const placing = openings.find(opening => opening.id === placingId);

  const run = (work: Parameters<typeof runMapSteps>[2]) => { setSure(false); return runMapSteps(client, projectId, work); };
  const steps = mapSteps(projectId);

  /** Turn an inside unit to the wall drawn there. The placement stands without it. */
  const turnFromPlan = async (outline: PlanOutline) => {
    const planset = (docs.data ?? []).find(row => row.id === outline.planset_id);
    if (!planset) return;
    const task = loadPdfTask(await downloadPlanset(planset));
    try {
      const [pdf, units, traced] = await Promise.all([task.promise, listOpenings(projectId), listPlanOutlines(projectId, planset.id)]);
      await turnInsideUnits(projectId, planset.id, pdf, units, traced.filter(row => row.id === outline.id));
    } finally { void task.destroy(); }
  };
  const place = (floor: number, at: { x: number; y: number }, inside: boolean, unit = placing) => {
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
      if (inside) await turnFromPlan(target).catch(() => undefined);
      setPickedId(unit.id);
    }]]);
  };
  const floorSheets = floors.map(({ outline }) => ({ plansetId: outline.planset_id, page: outline.page_number }));
  /** The same placement from the drawing: on the wall it was tapped by, or standing inside when it was well away from one. */
  const placeOnSheet = ({ plansetId, page, x, y }: { plansetId: string; page: number; x: number; y: number }, unit?: ProjectOpening) => {
    const floor = floorSheets.findIndex(row => row.plansetId === plansetId && row.page === page);
    if (floor < 0) return;
    const { points, page_aspect } = floors[floor].outline;
    const hit = nearestPointOnOutline(points, { x, y }, page_aspect ?? 1);
    // Even-odd: a tap outside the building is never "inside", however far from a wall.
    const within = points.reduce((odd, a, i) => {
      const b = points[(i + 1) % points.length];
      return (a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x ? !odd : odd;
    }, false);
    place(floor, { x, y }, within && !!hit && hit.dist > .03, unit);
  };
  const viewable = (docs.data ?? []).filter(plansetIsViewable).sort((a, b) => Number(b.kind === "building") - Number(a.kind === "building"));
  const add = async (file: File | undefined) => {
    if (!file) return;
    setNote("Adding…");
    try {
      await uploadPlanset(projectId, file);
      await client.invalidateQueries({ queryKey: ["plansets", projectId] });
      setNote("Added. Use “Adjust to the elevations” to apply it to the map.");
    } catch (problem) {
      setNote(formatApiError(problem));
    }
  };

  const placedCount = openings.filter(onModel).length;
  const used = new Set(outlines.flatMap(outline => [outline.planset_id, ...Object.values(read(outline).faces ?? {}).flatMap(face => face.sheet?.plansetId ?? [])]));
  const built = reports.built, refined = reports.refined;
  const listed = (lead: string, rows: readonly { code: string }[]) => rows.length
    ? `${lead} ${rows.slice(0, 12).map(row => row.code).join(", ")}${rows.length > 12 ? ` and ${rows.length - 12} more` : ""}. Place them by hand.` : "";
  // The build's list is from when it ran. A unit placed by hand since is settled.
  const waiting = typeof built === "object" ? built.unplaced.filter(row => unplaced.some(opening => opening.opening_code === row.code)) : [];
  const pair = typeof built === "object" ? built.leftover : undefined;
  const pairUnit = pair && unplaced.find(opening => opening.opening_code === pair.code);
  const spare = typeof built === "object" ? built.spareMarks - (pair ? 1 : 0) : 0;
  const feet = (inches: number) => formatInchesMm(Math.round(inches) * MM_PER_INCH);
  const loose = [
    ...(typeof built === "object" ? [
      listed("No plan mark found for", waiting.filter(row => row.why !== "floor-mismatch" && row.code !== pairUnit?.opening_code)),
      listed("The plan has these on another floor:", waiting.filter(row => row.why === "floor-mismatch")),
      spare ? `${spare} marks on the plan have no unit. Check for missed units.` : "",
      built.stage!=="outline" && built.sharedMarks ? `${built.sharedMarks} identical units could be swapped with each other. Check their numbers.` : "",
      built.untraced.length ? `The walls on plan sheet ${built.untraced.join(", ")} could not be traced.` : "",
    ] : []),
    built === "no-plan" ? "This job has no plan PDF yet. Add one below." : "",
    built === "no-marks" ? "No unit marks were found on this job's plan." : "",
    refined === "no-elevations" ? "No elevations with unit marks were found, so heights are estimated." : "",
    ...(typeof refined === "object" ? [...refined.failed.map(name => `The ${name} elevation could not be matched to a wall.`), ...refined.unsure] : []),
  ].filter(Boolean);
  const size = (opening: ProjectOpening) => opening.unit_details?.width && opening.unit_details?.height
    ? `${formatInchesMm(opening.unit_details.width * MM_PER_INCH)} × ${formatInchesMm(opening.unit_details.height * MM_PER_INCH)}` : undefined;

  return (
    <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
      {floors.length > 0 && <div ref={mapRef} style={{ flex: "1 1 420px", minWidth: 0, scrollMarginTop: 72 }}>
        {conflicts.length > 0 && <details className="card" style={{ padding: 12 }}>
          <summary>Drawings disagree ({conflicts.length})</summary>
          {conflicts.map(o => <p key={o.id}>
            <button type="button" onClick={() => { setLevel(null); setPickedId(o.id); }}>{o.opening_code}</button>
            {" "}{o.unit_details?.drawingSource?.conflict}
          </p>)}
        </details>}
        <UnitExplorer initialFocus={initialFocus} {...{ floors, openings, skins, pickedId, level, setLevel, setPickedId }} placing={Boolean(placing)} onPlace={place} />
        {placing && <div className="card" role="status" style={{ padding: 12, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span><strong>{placing.opening_code}</strong>: tap a wall to set it there. For a unit inside the building, show one level and tap its floor. You can also tap the plan sheet below.</span>
          <button type="button" className="button-like" style={{ marginLeft: "auto" }} onClick={() => setPlacingId(undefined)}>Cancel</button>
        </div>}
        {picked && !placing && <div className="card" role="status" style={{ padding: 12, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span className="row-gap" style={{ marginLeft: "auto", flexWrap: "wrap" }}>
            {canEdit && <button type="button" className="button-like" onClick={() => setPlacingId(picked.id)}>Move</button>}
            {canEdit && <button type="button" className="button-like" onClick={() => void run([[`Taking ${picked.opening_code} off…`, async () => { await updateOpening(picked.id, { pin_x: null, pin_y: null }); }]])}>Take off the map</button>}
            <Link className="button-like" to={`/projects/${projectId}/opening/${picked.id}`}>Open unit</Link>
          </span>
        </div>}
        {viewable.length > 0 && <>
          {!placing && <button type="button" className="button-like" style={{ marginTop: 12 }} aria-expanded={sheets} onClick={() => setSheets(open => !open)}>{sheets ? "Hide plan sheets" : "Plan sheets"}</button>}
          {(sheets || placing) && <PlanSheets plansets={viewable} openings={openings} placing={placing} floorSheets={floorSheets} onPlace={placeOnSheet}
            start={floorSheets[level ?? 0]}/>}
        </>}
      </div>}
      <aside className="card" style={{ flex: "1 1 300px", maxWidth: floors.length ? 400 : undefined, padding: 12, display: "grid", gap: 14 }}>
        <section>
          <h3 style={heading}>Map</h3>
          <p style={{ margin: "0 0 4px" }}><strong>{placedCount} of {openings.length}</strong> units on the map</p>
          <small className="muted">{outlines.length ? "Positions are estimated from the drawings. Check them before you rely on them." : "The map has not been built yet."}</small>
          {canEdit && <div className="row-gap" style={{ flexWrap: "wrap" }}>
            {running ? <MapProgress label={running} progress={progress}/> : <>
              {(outlines.length === 0 || unplaced.some(opening => !opening.unit_details?.placeholder)) &&
                <button type="button" className="button-like" onClick={() => void run(outlines.length ? [steps.build] : [steps.build, steps.fitIfNeeded])}>{outlines.length ? "Place missing units" : "Build map from saved units"}</button>}
              <details>
                <summary>Fix part of the map</summary>
                <div className="row-gap" style={{flexWrap:"wrap",marginTop:8}}>
                  <button type="button" className="button-like" onClick={()=>void run([steps.place])}>Place units only</button>
                  <button type="button" className="button-like" onClick={()=>void run([steps.outline])}>Trace missing walls</button>
                  {outlines.length > 0 && <button type="button" className="button-like" onClick={() => void run([steps.refine])}>Adjust to the elevations</button>}
                </div>
              </details>
              {outlines.length > 0 && (sure
                ? <>
                  <button type="button" className="button-like" onClick={() => void run([steps.clear]).then(() => setPickedId(undefined))}>Clear the map</button>
                  <button type="button" className="button-like" onClick={() => void run([steps.clear, steps.build, steps.fitIfNeeded]).then(() => setPickedId(undefined))}>Clear and rebuild</button>
                </>
                : <button type="button" className="button-like" onClick={() => setSure(true)}>Start over</button>)}
            </>}
          </div>}
          {error && <p role="alert" className="muted">{error}</p>}
          {typeof built==="object" && built.stage==="place" && <small role="status">{built.placed} placed · {built.alreadyPlaced} already there</small>}
          {typeof built==="object" && built.stage==="outline" && <small role="status">{built.outlined.length} floors traced</small>}
          {pair && pairUnit && canEdit && !running && <div role="group" aria-label={`${pair.code} may be the plan's ${pair.mark}`} style={{ marginTop: 10 }}>
            <strong>{pair.code} may be the plan’s {pair.mark}</strong>
            <ul className="muted" style={{ margin: "4px 0 8px", paddingLeft: 18, fontSize: 13 }}>
              <li>The only unit and the only mark left.</li>
              {pair.wallIn && pair.widthIn && <li>{Math.abs(pair.wallIn - pair.widthIn) <= Math.max(6, pair.widthIn * .06)
                ? `The unit is ${feet(pair.widthIn)} wide and the wall there is ${feet(pair.wallIn)}.`
                : `Check the size: the unit is ${feet(pair.widthIn)} wide and the wall there is ${feet(pair.wallIn)}.`}</li>}
            </ul>
            <div className="row-gap" style={{ flexWrap: "wrap" }}>
              <button type="button" className="button-like" onClick={() => placeOnSheet({ plansetId: pair.plansetId, page: pair.at.sheet, x: pair.at.x, y: pair.at.y }, pairUnit)}>Place {pair.code} there</button>
              <button type="button" className="button-like" onClick={() => setPlacingId(pairUnit.id)}>Place by hand</button>
            </div>
          </div>}
          {loose.length > 0 && <>
            <h3 style={{ ...heading, marginTop: 10 }}>Please check</h3>
            <ul className="muted" style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>{loose.map(item => <li key={item}>{item}</li>)}</ul>
          </>}
        </section>
        <section>
          <h3 style={heading}>Not on the map ({unplaced.length})</h3>
          {unplaced.length ? <div className="unit-tiles">
            {unplaced.map(opening => {
              const similar = possibleSameOpening(opening, openings, specs);
              const diagram = unitDefinitionDiagram(opening.unit_details ?? undefined, 100, 65);
              const chosen = placingId === opening.id;
              return <UnitTile key={opening.id} code={opening.opening_code}
                picture={diagram ? <img alt="" src={`data:image/svg+xml,${encodeURIComponent(diagram)}`}/> : <SquareDashed size={26}/>}
                status={size(opening)} statusTitle={opening.unit_details?.basis === "rough" ? "Rough opening" : undefined}
                card={{ role: "article", "aria-label": `Unit ${opening.opening_code}`, "data-selected-unit": chosen }}
                pick={{ "data-included": chosen, "aria-pressed": chosen, "aria-label": `Place unit ${opening.opening_code} on the map`,
                  disabled: !canEdit || !floors.length || Boolean(running), onClick: () => setPlacingId(chosen ? undefined : opening.id) }}>
                <small>{opening.unit_details?.configuration || (opening.unit_details?.kind ? unitKindLabel(opening.unit_details.kind) : "--")}{opening.unit_details?.placeholder ? " · placeholder" : ""}</small>
                {similar && <small>Possibly the same as {similar}. Size and operation match. Check before placing.</small>}
              </UnitTile>;
            })}
          </div> : <small className="muted">Every unit has a place.</small>}
          {unplaced.length > 0 && canEdit && floors.length > 0 && <small className="muted">Tap a unit, then tap where it goes on the map.</small>}
        </section>
        <section>
          <h3 style={heading}>Documents</h3>
          {docs.data?.length ? <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6, fontSize: 13 }}>
            {docs.data.map(doc => (
              <li key={doc.id}>
                <div title={doc.storage_path.split("/").pop()} style={{ overflowWrap: "anywhere" }}>{drawingName(doc.storage_path)}</div>
                <small className="muted">
                  {doc.page_count ? `${doc.page_count} pages · ` : ""}
                  {used.has(doc.id) ? "Used for the map." : doc.kind === "specs" ? "Specs" : "Not used for the map."}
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
