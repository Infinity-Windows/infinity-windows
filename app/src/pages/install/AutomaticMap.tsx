import { sizeConflict } from "../../lib/install/crossDrawing";
import { withinPlacementLimit } from "../../lib/install/placementTolerance";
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
    return {...answer,status:"conflict",shape:"unclear",endpoints:null,box:null,reason:"The sizes on the drawings disagree. "+String(answer.reason??"")};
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
  if (state?.pdf !== pdf) return <p role="status">Drawing the map preview…</p>;
  if (!model?.floors.length) return <p role="status">No map preview: the building walls could not be traced on this plan. You can still save the units.</p>;
  const conflicts=state.tasks?.filter(t=>notes[t.key]?.status==="conflict")??[];
  const count = model.openings.length;
  const missing = pins.filter(p => !model.openings.some(o => o.id === p.key));
  const asked = enabled && projectId ? (state.tasks?.length ?? 0) + (state.facades?.length ?? 0) : 0;
  const answered = Object.keys(notes).length;
  const views = state.geometry?.views;
  // Sheets to look at, one line however many ways reading them fell short.
  const elevations = [views?.failedSheets.length && `Elevation sheets ${views.failedSheets.join(", ")} could not be read.`,
    views?.named.some(v => !v.image || v.gradeOnly) && "Some heights could not be read from the elevations. Check sill heights."].filter(Boolean).join(" ");
  return <section aria-label="Map preview">
    <h2>Map preview</h2>
    <p role="status"><strong>{count} of {pins.length}</strong> openings are on the preview. Positions are estimated until you check them.</p>
    {((ready && projectId && !guides) || answered < asked) && <p role="status" className="ub-progress">Checking positions against the drawings…{asked > 0 && guides ? ` ${answered} of ${asked}` : ""}</p>}
    {!!conflicts.length && <div role="status" className="ub-alert" data-tone="warn"><div><strong>Drawings disagree</strong>
      {conflicts.map(t => <p key={t.key}>{t.code ?? t.mark}: {String(notes[t.key].reason || "Compare the plan with the shop drawing.")}</p>)}</div></div>}
    {!!missing.length && <p>Not on the preview, because the size, floor or drawing is missing: {missing.map(p => p.mark ?? "unmarked").join(", ")}.</p>}
    {!!state.geometry?.missing.length && <p>The walls on sheet {state.geometry.missing.join(", ")} could not be traced.</p>}
    {elevations && <p>{elevations}</p>}
    {ready && projectId && guides?.size===0 && <p>The building outline could not be double-checked. Look it over before you rely on the map.</p>}
    {count > 0 && <UnitExplorer draft {...{ skins, level, setLevel, pickedId, setPickedId }}
      floors={model.floors} openings={model.openings} placing={false} onPlace={() => {}}/>}
  </section>;
}
