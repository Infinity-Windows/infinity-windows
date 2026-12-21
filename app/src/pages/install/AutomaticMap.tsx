import { sizeConflict } from "../../lib/install/crossDrawing";
import { withinPlacementLimit, planEndsAgree, PLACEMENT_LIMIT_MM } from "../../lib/install/placementTolerance";
import { useEffect, useMemo, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ProjectOpening } from "../../lib/install/types";
import type { ViewReview } from "../../lib/install/namedFacades";
import type { ImportUnit } from "../../lib/install/unitImportFinish";
import { aiCrop, askCadAi, runPool } from "./aiCadReview";
import { assembleModel, reviewPlacements, placementRequests, drawingGeometry, type PlanPin } from "./automaticModel";
import { UnitExplorer } from "./UnitExplorer";

import { reviewPlan } from "./planReview";
const skins = {};
type Props = { onConflicts?: (warnings: Record<string,string>) => void; cadPdf?:PDFDocumentProxy; projectId?: string; cadBusy?: boolean; pdf: PDFDocumentProxy; pins: PlanPin[]; units: ImportUnit[]; saved?: Record<string, ProjectOpening> };
// Deduplicate rerenders and StrictMode retries for the same document.
const suggestions = new WeakMap<PDFDocumentProxy, Map<string, Promise<Record<string,unknown>>>>();
type Task=ReturnType<typeof placementRequests>[number] | ViewReview;
async function compare(pdf:PDFDocumentProxy,projectId:string,task:Task,cad?:PDFDocumentProxy) {
  if(!("key" in task))return askCadAi({task:"elevation",projectId,view:task.view,image:await aiCrop(pdf,task.sheet,task.crop,2650)});
  const planCrop=await aiCrop(pdf,task.sheet,task.crop,1300);
  if(!task.drawing || !cad)return askCadAi({task:"placement",projectId,mark:task.mark,planCrop});
  const overview=await aiCrop(pdf,task.sheet,task.overview,1250);
  const drawing=await aiCrop(cad,task.drawing.sheet,task.drawing.crop,1650);
  const elevation=task.view?await aiCrop(pdf,task.view.sheet,task.view.crop,2200).catch(()=>undefined):undefined;
  const answer=await askCadAi({task:"crossDrawing",projectId,mark:task.mark,planCrop,overview,drawing,elevation,
    pin:task.pin,axes:task.axes.map(a=>a.endpoints)});
  if(!answer || answer.error)return answer;
  if(sizeConflict(answer,task))
    return {...answer,status:"conflict",shape:"unclear",endpoints:null,box:null,reason:"Supplier dimensions disagree. "+String(answer.reason??"")};
  return {...answer,viewName:elevation?task.view?.view.name:undefined};
}
const documentIds=new WeakMap<PDFDocumentProxy,number>();
let nextId=0;
function review(pdf: PDFDocumentProxy, projectId: string, task:Task,cad?:PDFDocumentProxy) {
  const cache = suggestions.get(pdf) ?? new Map<string, Promise<Record<string,unknown>>>();
  suggestions.set(pdf, cache);
  if(cad && !documentIds.has(cad))documentIds.set(cad,++nextId);
  const key = JSON.stringify([projectId,task,cad && documentIds.get(cad)]);
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = compare(pdf,projectId,task,cad).then(answer => {
    if (!answer || answer.error) throw Error("Review unavailable");
    return answer;
  }).catch(() => {
    cache.delete(key);
    return { shape: "unclear", reason: "Review unavailable" };
  });
  cache.set(key,pending);
  return pending;
}

export function AutomaticMap({ onConflicts, cadPdf, pdf, pins, units, saved, projectId, cadBusy }: Props) {
  const [planReview,setReview]=useState<{pdf:PDFDocumentProxy;job:string;guides:Map<number,unknown[]>}>();
  const [notes,setNotes] = useState<Record<string,Record<string,unknown>>>({});
  const [pickedId, setPickedId] = useState<string>();
  const [level, setLevel] = useState<number | null>(null);
  const [state, setState] = useState<{ pdf: PDFDocumentProxy; geometry?: Awaited<ReturnType<typeof drawingGeometry>>; model?: ReturnType<typeof assembleModel>; facades?:ViewReview[]; tasks?: ReturnType<typeof placementRequests> }>();
  // The review form recreates its rows on each render. Only changes to
  // actual drawing inputs should rebuild the scene.
  const sheets=JSON.stringify([...new Set(pins.map(p=>p.sheet))].sort((a,b)=>a-b));
  const ready=!!units.length && !cadBusy;
  useEffect(()=>{
    if(!projectId || !ready)return;
    let stale=false;
    void reviewPlan(pdf,projectId,JSON.parse(sheets)).then(guides=>{
      if(!stale)setReview({pdf,job:projectId,guides});
    });
    return ()=>{ stale=true; };
  },[pdf,projectId,sheets,ready]);
  const guides=planReview?.pdf===pdf && planReview.job===projectId ? planReview.guides : undefined;
  const source = JSON.stringify({ pins: pins.map(({key,mark,sheet,x,y,drawing}) => ({key,mark,sheet,x,y,drawing})), units, saved });
  useEffect(() => {
    let stale = false;
    const rows: Omit<Props, "pdf"> = JSON.parse(source);
    setState(previous => previous?.pdf === pdf ? previous : undefined);
    drawingGeometry(pdf, rows.pins).then(geometry => {
      if (stale) return;
      const model = assembleModel(geometry, rows.pins, rows.units, undefined,guides);
      model.openings = model.openings.map(o => {
        const record = rows.saved?.[o.id];
        return record ? { ...record, id: o.id, planset_id: o.planset_id, unit_details: o.unit_details } : o;
      });
      setNotes({});
      const facades = geometry.views?.named.flatMap(f=>{
        if (!f.review) return [];
        // One fitted clone cannot account for every symbol on this elevation.
        const symbols = f.review.view.marks;
        const marks = symbols.filter(m => {
          const count = symbols.filter(s => s.mark === m.mark).length;
          const checked = model.openings.filter(({ unit_details: d }) =>
            d?.sourceMark === m.mark && d.previewProjection?.title === f.title &&
            withinPlacementLimit(d.previewProjection.edgeMm));
          return checked.length !== count;
        });
        return marks.length ? [{...f.review,view:{...f.review.view,marks}}] : [];
      });
      setState({ pdf, model, geometry, facades, tasks: placementRequests(geometry, rows.pins, rows.units, model, rows.saved) });
    }).catch(() => { if (!stale) setState({ pdf }); });
    return () => { stale = true; };
  }, [pdf, source,guides]);
  const enabled = import.meta.env.VITE_REVIEW_PLACEMENTS === "true";
  useEffect(() => {
    if (!enabled || !projectId || cadBusy || state?.pdf !== pdf || (!state.tasks?.length && !state.facades?.length)) return;
    let stale = false;
    setNotes({});
    void runPool([...(state.tasks??[]),...(state.facades??[])], 2, async task => {
      const note = await review(pdf, projectId, task,cadPdf);
      if (!stale) {
        const full=!("key" in task) ? state.geometry?.views.named.find(v=>v.title===task.view.name)?.review?.view.marks : undefined;
        const units="units" in note ? note.units : undefined;
        const mapped=!("key" in task) && full && Array.isArray(units) ? {...note,units:units.map(u=>({...u,sourceIndex:full.indexOf(task.view.marks[u.index])}))} : note;
        setNotes(previous => ({ ...previous, [!("key" in task) ? task.view.name : task.key]: mapped }));
      }
    }, () => stale);
    return () => { stale = true; };
  }, [state, enabled, cadBusy, pdf, projectId,cadPdf]);
  const model = useMemo(()=>state?.geometry && state.model && state.tasks && Object.keys(notes).length
    ? reviewPlacements(state.geometry,state.model,state.tasks,notes) : state?.model,[state,notes]);
  // Retain only explicit contradictions, never failed or uncertain reviews.
  useEffect(() => {
    if (state?.pdf !== pdf) return;
    const warnings: Record<string,string> = {};
    for (const task of state.tasks ?? []) {
      const note = notes[task.key];
      if (note?.status === "conflict")
        warnings[task.key] = String(note.reason || "Check the plan against the supplier drawing.").slice(0, 500);
    }
    onConflicts?.(warnings);
  }, [notes, state, pdf, onConflicts]);
  if (state?.pdf !== pdf) return <p role="status">Tracing walls and checking elevations…</p>;
  if (!model?.floors.length) return <p role="status">No outline found. Check the plan marks and scale.</p>;
  const conflicts=state.tasks?.filter(t=>notes[t.key]?.status==="conflict")??[];
  const count = model.openings.length;
  const fit = model.report?.spots ?? 0;
  const frames = model.openings.filter(o => o.unit_details?.previewFrame).length;
  const projections = model.openings.filter(o=>o.unit_details?.previewProjection);
  const checked = model.openings.filter(o => planEndsAgree(o.unit_details?.previewFrame));
  const inferred=model.openings.filter(o=>o.unit_details?.previewInferred).length;
  const missing = pins.filter(p => !model.openings.some(o => o.id === p.key));
  return <section aria-label="Automatic placement review">
    {ready && projectId && !guides && <p role="status">Checking the building outline against the sheets…</p>}
    {ready && projectId && guides?.size===0 && <p role="status">Using the local trace. Check the outline before relying on the map.</p>}
    {!!state.geometry?.views?.failedSheets.length && <p role="status">Check unreadable elevation sheets {state.geometry.views.failedSheets.join(", ")}.</p>}
    {state.geometry?.views.named.some(v=>!v.image) && <p role="status">Some elevation images could not be measured. Check the original sheets.</p>}
    {state.geometry?.views.named.some(v=>v.gradeOnly) && <p role="status">Grade is shown without a confirmed floor reference. Check sill heights before using these views.</p>}
    {!!state.geometry?.missing.length && <p role="status">Check missing outlines on sheets {state.geometry.missing.join(", ")}.</p>}
    <p role="status"><strong>{fit-inferred+projections.length} aligned to elevations</strong> · {inferred} inferred · {frames} plan frame candidates · {count - fit - frames} estimated from pins · {missing.length} off model</p>
    {frames > 0 && <p>{checked.length} of {pins.length} with plan end differences within {PLACEMENT_LIMIT_MM} mm · Preview only · Check drawing conflicts separately</p>}
    {(projections.length>0 || (enabled && !!state.facades?.length)) && <details><summary>Check projected edges against elevations ({projections.length})</summary>
      {projections.length===0 ? <p>No independent edge check available. AI readings are suggestions only.</p> : <><p>{projections.filter(o=>withinPlacementLimit(o.unit_details?.previewProjection?.edgeMm)).length} with all four edge differences within {PLACEMENT_LIMIT_MM} mm.
        Largest edge difference in the drawing. Sills come from the elevation.</p>
      <table><thead><tr><th>Unit</th><th>View</th><th>Centre (mm)</th><th>Edge (mm)</th></tr></thead>
        <tbody>{projections.map(o=>{
          const v=o.unit_details!.previewProjection!;
          return <tr key={o.id}><td>{o.opening_code}</td><td>{v.title}</td><td>{v.centerMm.toFixed(1)}</td><td>{v.edgeMm?.toFixed(1)??"Unclear"}</td></tr>;
        })}</tbody>
      </table></>}
      {enabled && state.facades?.map(({view})=>{
        const response=notes[view.name];
        const rows=Array.isArray(response?.units)?response.units:[];
        return <details key={view.name}><summary>{view.name} · AI suggestions for review</summary>
          {!response ? "Pending" : !rows.length ? "No reading" : rows.map((r,i)=>
            <p key={i}>#{view.marks[r.index]?.mark} · {r.level??"Level unclear"} · Sill {r.sillFt??"?"} ft · Head {r.headFt??"?"} ft</p>)}
        </details>;
      })}
    </details>}
    {!!conflicts.length && <p role="status">Possible drawing conflicts for {conflicts.map(t=>t.code??t.mark).join(", ")}. Check the source drawings even if the endpoints fit.</p>}
    {!!state.tasks?.length && <details><summary>Placement reviews ({state.tasks.length})</summary>
      {state.tasks.map(task => <p key={task.key}>{task.code??task.mark} · Sheet {task.sheet} · {
        enabled && projectId ? (notes[task.key] ? String(notes[task.key].status??notes[task.key].shape) + " · " + (notes[task.key].wall?String(notes[task.key].wall)+" · ":"") + String(notes[task.key].reason) : "Review pending") : "Check drawing"
      }</p>)}
      <small>AI suggestions do not move pins or override measured geometry.</small>
    </details>}
    {missing.length > 0 && <details><summary>Check size, floor or drawing match</summary>
      {missing.map(p => p.mark ? p.mark + " (sheet " + p.sheet + ")" : p.key).join(", ")}</details>}
    {count > 0 && <UnitExplorer draft {...{ skins, level, setLevel, pickedId, setPickedId }}
      floors={model.floors} openings={model.openings} placing={false} onPlace={() => {}}/>}
  </section>;
}
