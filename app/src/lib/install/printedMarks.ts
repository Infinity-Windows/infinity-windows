import { numberedLabel } from "./openingLabel";
import { markedPlanElevation, prominentFloor } from "./markedPlanFloor";
import type { PlanMarkCallout } from "./planMarks";

export type Run = { text:string; x:number; y:number; width:number; size:number; font:string };

// Flattened markup has no FreeText annotation. Look for a distinct overlay
// style on titled drawings, never promote every dimension to an opening.
export function printedMarks(runs:Run[], pageNumber:number, width:number, height:number, trusted:ReadonlySet<number>=new Set()) {
  const title = runs.map(r=>r.text).join(" ");
  if (!prominentFloor(title,runs) && !markedPlanElevation(title)) return [];
  const groups = new Map<number,Run[]>();
  for (const run of runs) {
    if (run.size < height*.009 || run.size > height*.045 || run.x<0 || run.y<0 ||
        run.x+run.width>width || run.y>height) continue;
    const size = Math.round(run.size*10);
    const group = groups.get(size) ?? [];
    group.push(run);
    groups.set(size,group);
  }
  const candidates:PlanMarkCallout[][]=[];
  for (const [size,group] of groups) {
    const marks = group.flatMap(run => {
      const parts = numberedLabel(run.text);
      return parts ? [{run, parts}] : [];
    });
    const sparse = trusted.has(size) && marks.length>0 && marks.length<4 && marks.length===group.length;
    if (!sparse && (marks.length < 4 || marks.length < group.length*.8 ||
        new Set(marks.map(m=>m.run.font)).size < 3 || new Set(marks.map(m=>m.run.text)).size < 3)) continue;
    candidates.push(marks.flatMap(({run:r,parts})=>parts.map((mark,i)=>({
      mark, pageNumber, x:(r.x+r.width*(i+.5)/parts.length)/width,
      y:(r.y-r.size*.36)/height, labelW:r.width/parts.length/width, labelH:r.size/height,
    }))));
  }
  return candidates.length===1 ? candidates[0] : [];
}
