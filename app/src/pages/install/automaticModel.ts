import { checkedFrames, matchesDrawingWidth, withinPlacementLimit, planEndsAgree } from "../../lib/install/placementTolerance";
import { mergeFitviewWrite } from "../../lib/fitview/adapter";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { ImportUnit } from "../../lib/install/unitImportFinish";
import type { PlanOutline, ProjectOpening } from "../../lib/install/types";
import { findPlanOutlines, refinePerimeter, planLongSideMetres, planScaleFeetPerInch, readPlanSegments } from "../../lib/install/planOutline";
import { alignFacades } from "../../lib/install/namedFacades";
import { arcRuns, matchArc } from "../../lib/install/curvedFrame";
import { courtyardFromDrawings } from "../../lib/install/courtyard";
import { fitWallEvidence, pairedWallBox } from "../../lib/install/wallEvidence";
import { comparisonAxes, checkedAxis, inCrop } from "../../lib/install/crossDrawing";
import { recoverOpenings } from "../../lib/install/physicalOpenings";
import { closedDoor, planFrames, jambErrorMm, placementCrop, suggestedFrame } from "../../lib/install/planFrames";
import { prominentFloor } from "../../lib/install/markedPlanFloor";
import { readDrawingViews, fitDrawing } from "./drawingFit";

export type PlanPin = { drawing?:{sheet:number;crop:ReturnType<typeof placementCrop>}; key: string; mark?: string; sheet: number; x: number; y: number };
const draftId = "local-preview";

// Retain only the derived outlines and elevation linework for the current
// PDF. CAD edits and job status changes don't require another PDF parse.
const cache = new WeakMap<PDFDocumentProxy, Map<string, ReturnType<typeof trace>>>();
export function drawingGeometry(pdf: PDFDocumentProxy, pins: readonly PlanPin[], stage: "all" | "outline" = "all") {
  const key = stage + JSON.stringify(pins.map(p => [p.sheet, p.x, p.y]));
  const entries = cache.get(pdf) ?? new Map<string, ReturnType<typeof trace>>();
  const existing = entries.get(key);
  if (existing) return existing;
  const work = trace(pdf, pins, stage);
  entries.clear();
  entries.set(key, work);
  cache.set(pdf, entries);
  work.catch(() => { if (entries.get(key) === work) entries.delete(key); });
  return work;
}

async function trace(pdf: PDFDocumentProxy, pins: readonly PlanPin[], stage: "all" | "outline") {
  const floors: { outline: PlanOutline; level: number }[] = [];
  const missing: number[] = [];
  const sheets = new Map<number, { lines: Parameters<typeof planFrames>[0]; width: number; height: number; scale: number; reading?: ReturnType<typeof findPlanOutlines>[number] }>();
  for (const sheet of new Set(pins.map(p => p.sheet))) {
    try {
      const page = await pdf.getPage(sheet);
      const v = page.getViewport({ scale: 1 });
      const aspect = v.height / v.width;
      const lines=await readPlanSegments(page);
      const reading = findPlanOutlines(lines, pins.filter(p => p.sheet === sheet), aspect)[0];
      const shape = reading?.shapes[0];
      if (!shape) { missing.push(sheet); continue; }
      const runs = (await page.getTextContent()).items.flatMap(i => "str" in i ? [{text:i.str,size:i.height}] : []);
      const text = runs.map(r=>r.text).join(" ");
      const scale = planScaleFeetPerInch(text);
      if (scale) sheets.set(sheet, { lines, width: v.width, height: v.height, scale, reading });
      const level = Number(prominentFloor(text,runs)?.match(/\d+/)?.[0] ?? 1000 + sheet);
      floors.push({ level, outline: {
        id: String(sheet), project_id: draftId, planset_id: draftId, page_number: sheet,
        page_aspect: aspect, points: shape.points, created_at: "", updated_at: "",
        features: scale ? { fitview: { longSideM: planLongSideMetres(shape.points, aspect, v.width, scale) } } : {},
      } });
    } catch { missing.push(sheet); }
  }
  const views: Awaited<ReturnType<typeof readDrawingViews>> = stage === "outline"
    ? { views: [], named: [], lines: new Map(), failedSheets: [] }
    : await readDrawingViews(pdf);
  return { floors: floors.sort((a,b) => a.level - b.level), views, missing, sheets };
}

export function assembleModel(geometry: Awaited<ReturnType<typeof trace>>, pins: readonly PlanPin[],
  units: readonly ImportUnit[], savedIds?: ReadonlyMap<string, string>,
  perimeterProposals?: ReadonlyMap<number,readonly unknown[]>) {
  // Fresh imports carry CAD evidence on the draft. Rebuilds and later
  // elevation fits recover it from the unit without reviving stale arcs.
  units = units.map(unit => {
    const source = unit.details.drawingSource;
    if (!source) return unit;
    const arc = source.arc && Math.abs(source.arc.chordMm - Number(unit.details.width) * 25.4) < .01
      ? source.arc : undefined;
    return { ...unit, arc: unit.arc ?? arc, divisions: unit.divisions ?? source.divisions,
      courtyard: unit.courtyard ?? source.courtyard };
  });
  const openings: ProjectOpening[] = [];
  const omitted: string[] = [];
  for (const original of units) {
    let u=original;
    const pin = pins.find(p => p.key === u.key);
    const floor = geometry.floors.find(f => f.outline.page_number === pin?.sheet);
    const stated = Number(u.details.floor?.match(/-?\d+/)?.[0]);
    const id = savedIds ? savedIds.get(u.key) : u.key;
    // A conflicting supplier label can enter the preview only when the
    // dimension chain and both independent plan jambs support the same width.
    const size=original.conflictingSize;
    const page=pin && geometry.sheets?.get(pin.sheet);
    if (!savedIds && pin && size && page) {
      const widthIn=size.widthMm/25.4;
      const f=planFrames(page.lines,[{id:u.key,x:pin.x,y:pin.y,widthIn}],page.width,page.height,page.scale).get(u.key);
      if (f && matchesDrawingWidth(jambErrorMm(page.lines,f,widthIn,page))) {
        u={...u,details:{...u.details,previewConflict:true,width:widthIn,height:size.heightMm/25.4,basis:"drawing"}};
      }
    }
    if (!pin || !floor || !id || (floor.level < 1000 && Number.isFinite(stated) && stated !== floor.level) ||
        !(Number(u.details.height) > 0 && Number(u.details.width) > 0) || !["unit","drawing"].includes(u.details.basis ?? "")) {
      omitted.push(u.code);
      continue;
    }
    // Draft openings stay local. They carry no activity or installation history.
    openings.push({ id, opening_code: u.code, planset_id: draftId, page_number: pin.sheet,
      pin_x: pin.x, pin_y: pin.y, status: "planned", unit_details: { ...u.details, sourceMark: u.mark },
    } as ProjectOpening);
  }
  // A database read may return clones in a different order from the CAD.
  if (savedIds) openings.sort((a, b) => a.opening_code.localeCompare(b.opening_code, undefined, { numeric: true }));
  const { floors, views } = geometry;
  const inferred: string[] = [];
  const fit = floors.length && views?.views.length && openings.length
    ? fitDrawing(floors, openings, { ...views, plansetId: draftId, previewInferred:savedIds ? undefined : inferred }) : null;
  for(const o of openings) if(inferred.includes(o.id) && o.unit_details) o.unit_details.previewInferred=true;
  // Trace in memory for both paths. Only independently checked frames can
  // travel with a saved outline. Pin coordinates are never changed.
  const byId=new Map(units.map(u=>[savedIds ? savedIds.get(u.key) : u.key,u]));
  if (!fit && "sheets" in geometry) {
    for (const [sheet, page] of geometry.sheets) {
      const arcs = units.some(u=>u.arc) ? arcRuns(page.lines,page) : [];
      const targets = openings.flatMap(o => {
        const spec = byId.get(o.id)?.arc;
        if (spec && o.page_number===sheet && o.unit_details) {
          o.unit_details.previewFrame = matchArc(arcs,spec,{x:Number(o.pin_x),y:Number(o.pin_y)},page);
          return [];
        }
        const widthIn = o.unit_details?.previewConflict ? o.unit_details.width : byId.get(o.id)?.roughWidthIn ?? o.unit_details?.roughWidthIn;
        return o.page_number === sheet && widthIn
          ? [{ id: o.id, x: Number(o.pin_x), y: Number(o.pin_y), widthIn }] : [];
      });
      if (!targets.length && !openings.some(o=>o.page_number===sheet)) continue;
      const frames = planFrames(page.lines, targets, page.width, page.height, page.scale);
      for (const o of openings) {
        const frame = frames.get(o.id);
        if (frame && o.unit_details) {
          const error = jambErrorMm(page.lines, frame, Number(o.unit_details.width), page);
          o.unit_details.previewFrame = { ...frame, jambErrorMm: error };
        }
      }
      const local=openings.filter(o=>o.page_number===sheet && o.unit_details);
      const retry=local.flatMap(o=>{
        const d=o.unit_details!,u=byId.get(o.id);
        if(u?.arc || d.previewConflict || planEndsAgree(d.previewFrame) || !d.width)return [];
        return [{id:o.id,x:Number(o.pin_x),y:Number(o.pin_y),widthIn:Number(d.width),rough:u?.roughWidthIn ?? d.roughWidthIn,mark:d.sourceMark??undefined}];
      });
      const occupied=local.flatMap(o=>o.unit_details?.previewFrame && !retry.some(t=>t.id===o.id) ? [o.unit_details.previewFrame] : []);
      const recovered=recoverOpenings(page,retry,occupied);
      for(const o of local){
        const f=recovered.get(o.id);
        if(f)o.unit_details!.previewFrame=f;
        const drawn=o.unit_details!.previewFrame;
        const closed=drawn && !drawn.arc && o.unit_details!.kind!=="window" && closedDoor(page,drawn);
        if(closed)o.unit_details!.previewFrame=closed;
      }
    }
  }
  for (let i=openings.length-1;i>=0;i--) {
    const o=openings[i];
    if (o.unit_details?.previewConflict && !o.unit_details.previewFrame) {
      omitted.push(o.opening_code);
      openings.splice(i,1);
    }
  }
  const alignment = !fit && views?.named?.length
    ? alignFacades(views.named,openings,geometry.sheets) : undefined;
  for (const o of openings) {
    const projected=alignment?.result.get(o.id);
    if (projected && o.unit_details) o.unit_details.previewProjection=projected;
  }
  return { openings, omitted, report: fit?.report, floors: floors.map((f,i) => {
    let outline = fit?.outlines[i] ?? f.outline;
    const sheet = outline.page_number;
    const page = geometry.sheets?.get(sheet);
    // Only fresh automatic traces have a reading. Reopened or hand-edited
    // outlines must retain their coordinates and calibration.
    if (!fit && page?.reading) {
      const frames = openings.flatMap(o => {
        const frame = o.unit_details?.previewFrame;
        return o.page_number === sheet && frame && !byId.get(o.id)?.courtyard && !frame.suggested && !o.unit_details?.previewConflict &&
          planEndsAgree(frame) ? [frame] : [];
      });
      const trace = refinePerimeter(page,page.reading,pins.filter(p=>p.sheet===sheet),frames);
      const width=page.width*page.scale*.0254/6,height=page.height*page.scale*.0254/6;
      const guides=perimeterProposals?.get(sheet);
      const points = frames.length<3 && guides?.length===1
        ? pairedWallBox(trace.points,page.lines,width,height,guides[0])
        : fitWallEvidence(trace.points,frames,width,height,guides,page.lines);
      if (points !== outline.points) outline = { ...outline, points,
        features: mergeFitviewWrite(outline.features, {
          longSideM: planLongSideMetres(points,page.height/page.width,page.width,page.scale),
        }),
      };
    }
    const divisions = Object.fromEntries(units.flatMap(u => {
      const id = savedIds ? savedIds.get(u.key) : u.key;
      return id && u.divisions && openings.some(o => o.id === id && o.page_number === outline.page_number) ? [[id,u.divisions]] : [];
    }));
    const measured = savedIds ? checkedFrames(openings,outline.page_number) : {};
    const estimates = savedIds ? checkedFrames(openings,sheet,true) : {};
    const courtyard = page && !fit && courtyardFromDrawings(
      openings.filter(o=>o.page_number===sheet && byId.get(o.id)?.courtyard),
      page.width*page.scale*.0254/6,page.height*page.scale*.0254/6);
    return { ...f, outline: { ...outline, features: mergeFitviewWrite(outline.features, { divisions,
      ...(courtyard ? { courtyard } : {}),
      ...(Object.keys(measured).length ? { measured } : {}),
      ...(Object.keys(estimates).length ? { estimates } : {}),
      ...(alignment?.inches && alignment.result.size && openings.some(o=>o.page_number===outline.page_number && /lower/i.test(o.unit_details?.floor ?? o.unit_details?.planFloor ?? ""))
        ? { wallHeightM:alignment.inches*.0254 } : {}),
    }) } };
  }) };
}

export function placementRequests(geometry: Awaited<ReturnType<typeof trace>>, pins: readonly PlanPin[],
  units: readonly ImportUnit[], model: ReturnType<typeof assembleModel>, saved: Record<string, ProjectOpening> = {}) {
  if (model.report) return [];

  return pins.flatMap(pin => {
    const details = model.openings.find(o => o.id === pin.key)?.unit_details;
    const page = geometry.sheets.get(pin.sheet);
    if (!page || !pin.mark || saved[pin.key] || !details?.width) return [];
    const unit = units.find(u => u.key === pin.key);
    const projection=details.previewProjection;
    const choices=geometry.views.named.flatMap(v=>v.review && !v.gradeOnly &&
      v.review.view.marks.some(m=>m.mark===pin.mark) ? [v.review] : []);
    const view=projection?choices.find(v=>v.view.name===projection.title):choices.length===1?choices[0]:undefined;
    if(planEndsAgree(details.previewFrame) && !unit?.conflictingSize &&
      (!view || withinPlacementLimit(projection?.edgeMm)))return [];
    const width=Number(details.width);
    const crop=placementCrop(pin,page,unit?.roughWidthIn??width);
    const overview=placementCrop(pin,page,Math.max(340,width*2.4));
    const axes=pin.drawing?comparisonAxes(page,crop,pin,width):[];
    return [{key:pin.key,sheet:pin.sheet,mark:pin.mark,crop,overview,axes,
      pin:inCrop(crop,pin.x,pin.y),drawing:pin.drawing,view,
      code:unit?.code,arcMm:unit?.arc?.arcMm,widthMm:Math.round(width*25.4),heightMm:Math.round(Number(details.height)*25.4)}];
  });
}

// Apply only to this preview. No saved pin or measured frame is replaced.
export function reviewPlacements(geometry: Awaited<ReturnType<typeof trace>>, model: ReturnType<typeof assembleModel>,
  tasks: ReturnType<typeof placementRequests>, replies: Record<string,Record<string,unknown>>) {
  const proposed = model.openings.map(o => {
    const task = tasks.find(t => t.key === o.id);
    const page = task && geometry.sheets.get(task.sheet);
    if (!task || !page || !replies[o.id] || !o.unit_details || o.unit_details.previewFrame?.arc || planEndsAgree(o.unit_details.previewFrame)) return o;
    const answer=replies[o.id];
    const frame = checkedAxis(page,task.crop,task.axes,answer,Number(o.unit_details.width)) ??
      suggestedFrame(page,task.crop,answer,Number(o.unit_details.width));
    if (!frame || (o.unit_details.previewFrame && !planEndsAgree(frame)) || (frame.jambErrorMm != null && !withinPlacementLimit(frame.jambErrorMm))) return o;
    return { ...o, unit_details: { ...o.unit_details, previewFrame: frame } };
  });
  const openings = proposed.map((o,i) => {
    const frame = o.unit_details?.previewFrame;
    const page = geometry.sheets.get(Number(o.page_number));
    if (!frame?.suggested || !page) return o;
    const taken = proposed.some(other => {
      const f = other.unit_details?.previewFrame;
      return other.id !== o.id && other.page_number === o.page_number && f &&
        Math.hypot((f.x-frame.x)*page.width,(f.y-frame.y)*page.height)*page.scale/6 < 10;
    });
    return taken ? model.openings[i] : o;
  });
  if(geometry.views?.named.length && !model.report) {
    const alignment=alignFacades(geometry.views.named,openings,geometry.sheets,replies);
    return {...model,openings:openings.map(o=>o.unit_details?{...o,unit_details:{...o.unit_details,previewProjection:alignment.result.get(o.id)}}:o)};
  }
  return { ...model, openings };
}
