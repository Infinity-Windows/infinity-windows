import { downloadPlanset, listPlansets, plansetIsViewable, savePlanOutline } from "../../lib/install/api";
import { unitMark } from "../../lib/install/mapPlacement";
import { mergeFitviewWrite } from "../../lib/fitview/adapter";
import { importedPins } from "../../lib/install/importedPins";
import { checkedFrames } from "../../lib/install/placementTolerance";
import { parsePreviewOpeningMarks } from "../../lib/install/planOpeningReview";
import { planScaleFeetPerInch, readPlanSegments } from "../../lib/install/planOutline";
import { assembleModel } from "./automaticModel";
import { extractPlanMarkCallouts, loadPdfTask } from "../../lib/install/pdf";
import type { PlanOutline, Planset, ProjectOpening } from "../../lib/install/types";
import { fitDrawing, readDrawingViews, type RefineReport } from "./drawingFit";
export type { RefineReport } from "./drawingFit";

async function readElevations(planset: Planset) {
  const task = loadPdfTask(await downloadPlanset(planset));
  try {
    return await readDrawingViews(await task.promise);
  } finally {
    void task.destroy();
  }
}

// Reconnect only exact, unique plan marks. A pin moved by a crew member
// stays at its chosen location, even if the same mark appears elsewhere.
async function namedFit(own:Planset, floors:readonly {outline:PlanOutline;level:number}[],
  openings:readonly ProjectOpening[], views:Awaited<ReturnType<typeof readDrawingViews>>) {
  const task=loadPdfTask(await downloadPlanset(own));
  try {
    const pdf=await task.promise;
    const marks=await extractPlanMarkCallouts(pdf,parsePreviewOpeningMarks,{flattened:true});
    const pins=marks.map((m,i)=>({...m,key:String(i),sheet:m.pageNumber}));
    const matched=importedPins(own.id,pins,openings);
    const ids=new Map(Object.entries(matched).map(([key,o])=>[key,o.id]));
    const units=Object.entries(matched).map(([key,o])=>({
      key,code:o.opening_code,details:o.unit_details ?? {},mark:pins[Number(key)].mark,
      roughWidthIn:o.unit_details?.roughWidthIn, floor:o.unit_details?.floor ?? o.unit_details?.planFloor ?? null,
      reason:"Plan mark",
    }));
    const sheets=new Map<number,{width:number;height:number;scale:number;lines:Awaited<ReturnType<typeof readPlanSegments>>}>();
    for (const {outline} of floors) {
      const page=await pdf.getPage(outline.page_number);
      const text=(await page.getTextContent()).items.map(t=>"str" in t?t.str:"").join(" ");
      const scale=planScaleFeetPerInch(text);
      if(!scale)continue;
      const {width,height}=page.getViewport({scale:1});
      sheets.set(outline.page_number,{width,height,scale,lines:await readPlanSegments(page)});
    }
    const model=assembleModel({views,sheets,missing:[],floors:[...floors]},pins,units,ids);
    let count=0;
    const outlines=floors.flatMap(({outline})=>{
      const measured=checkedFrames(model.openings,outline.page_number);
      count+=Object.values(measured).filter(m=>m.projection).length;
      return Object.keys(measured).length ? [{...outline,features:mergeFitviewWrite(outline.features,{measured})}] : [];
    });
    const report={views:views.named.map(v=>v.title),storeys:[],faces:0,sills:count,spots:count,failed:[],
      unsure:count ? [] : ["The elevations could not confirm any positions. Check them against the plan."]};
    return {outlines,report};
  } finally { void task.destroy(); }
}

export async function refineWithElevations(
  projectId: string, floors: readonly { outline: PlanOutline; level: number }[], openings: readonly ProjectOpening[],
): Promise<RefineReport> {
  const kept = (await listPlansets(projectId)).filter(plansetIsViewable);
  const own = kept.find(row => row.id === floors[0]?.outline.planset_id);
  if (!own) return "no-elevations";

  // Another file's elevations count only when they show this job's units.
  const marked = new Set(openings.map(o => unitMark(o.opening_code, o.unit_details?.sourceMark).toUpperCase()));
  let source: (Awaited<ReturnType<typeof readElevations>> & { plansetId: string }) | undefined;
  for (const planset of [own, ...kept.filter(row => row !== own)]) {
    const read = await readElevations(planset).catch(() => null);
    if (!read) continue;
    if (!read.views.length && read.named.length && (planset===own ||
        read.named.some(view=>view.anchors.some(a=>marked.has(a.mark.toUpperCase()))))) {
      source={...read,plansetId:planset.id};
      break;
    }
    if (!read.views.length) continue;
    if (planset !== own && !read.views.some(view => view.marks.some(mark => marked.has(mark.mark.toUpperCase())))) continue;
    source = { ...read, plansetId: planset.id };
    break;
  }
  if (!source) return "no-elevations";
  const { outlines, report } = source.views.length ? fitDrawing(floors, openings, source)
    : await namedFit(own,floors,openings,source);
  for (const outline of outlines) {
    await savePlanOutline({
      outlineId: outline.id, projectId, plansetId: outline.planset_id, pageNumber: outline.page_number,
      points: outline.points, pageAspect: outline.page_aspect, features: outline.features,
    });
  }
  return report;
}
