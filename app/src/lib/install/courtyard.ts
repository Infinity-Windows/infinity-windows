import type { PlanPoint } from "./planOutline";
import type { PlanFrame } from "./planFrames";
import type { ProjectOpening } from "./types";
import { currentMeasurement, planEndsAgree, type Measurements } from "./placementTolerance";

type Point = PlanPoint;
const gap = (a:Point,b:Point) => Math.hypot(a.x-b.x,a.y-b.y);

// Work in metres. An arc's stored position is its circle centre, not its chord midpoint.
function path(frame:PlanFrame, width:number, height:number) {
  const {angle,arc}=frame, x=frame.x*width,y=frame.y*height;
  if (!arc) return [-1,1].map(side=>({
    x:x+side*Math.cos(angle)*frame.spanIn*.0127,
    y:y+side*Math.sin(angle)*frame.spanIn*.0127,
  }));
  const radius=(arc.innerMm+arc.radiusMm)/2000;
  return Array.from({length:17},(_,i)=>{
    const a=angle+(i/16-.5)*arc.sweep;
    return {x:x+radius*Math.sin(a),y:y-radius*Math.cos(a)};
  });
}

// Only explicitly labelled courtyard glazing can form a roof opening. Allow
// a post between jambs, but never choose between competing junctions.
export function courtyardLoop(frames:PlanFrame[],width:number,height:number) {
  if (frames.length<3 || frames.some(f=>f.suggested)) return;
  const paths=frames.map(f=>path(f,width,height));
  const joins=paths.flatMap(p=>[p[0],p[p.length-1]]).map((p,i,ends)=>{
    const near=ends.flatMap((q,j)=>(i>>1)!==(j>>1) && gap(p,q)<=.2 ? [j] : []);
    return near.length===1 ? near[0] : -1;
  });
  if (joins.includes(-1)) return;
  const points:Point[]=[];
  let entry=0;
  for (let i=0;i<paths.length;i++) {
    if (i && !entry) return;
    const run=paths[entry>>1];
    points.push(...(entry%2 ? run.slice().reverse() : run));
    entry=joins[entry^1];
  }
  if (entry!==0) return;
  const side=(a:Point,b:Point,p:Point)=>(b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
  let area=0;
  for (const [i,a] of points.entries()) {
    const b=points[(i+1)%points.length];
    area+=a.x*b.y-b.x*a.y;
    for (let j=i+2;j<points.length;j++) {
      const c=points[j],d=points[(j+1)%points.length];
      if (side(a,b,c)*side(a,b,d)<0 && side(c,d,a)*side(c,d,b)<0) return;
    }
  }
  if (Math.abs(area)<2) return;
  return points.map(p=>({x:p.x/width,y:p.y/height}));
}

export type Courtyard = {points:Point[]; members:Measurements};
export function courtyardFromDrawings(units:ProjectOpening[],width:number,height:number):Courtyard | undefined {
  const members:Measurements={};
  for (const o of units) {
    const d=o.unit_details, frame=d?.previewFrame;
    if (!d?.width || !d.height || d.previewConflict || !frame || o.pin_x==null || o.pin_y==null) return;
    // One curved corner may be approximate within half the frame depth.
    // Keep it out of measured results, including all elevation checks.
    if (!planEndsAgree(frame) && (!frame.arc ||
      !(frame.arc.endDifferenceMm <= (frame.arc.radiusMm-frame.arc.innerMm)/2))) return;
    members[o.id]={x:Math.round(Number(o.pin_x)*1000)/1000,y:Math.round(Number(o.pin_y)*1000)/1000,width:d.width,height:d.height,frame};
  }
  const frames=Object.values(members).map(m=>m.frame);
  if (frames.filter(f=>!planEndsAgree(f)).length>1) return;
  const points=courtyardLoop(frames,width,height);
  return points && {points,members};
}

export function currentCourtyard(court:Courtyard | undefined,units:readonly ProjectOpening[],inside:readonly string[]) {
  return court && Object.keys(court.members).every(id=>{
    const o=units.find(unit=>unit.id===id);
    return o && !inside.includes(id) && (currentMeasurement(o,court.members) ||
      (o.planset_id==="local-preview" && o.unit_details?.previewFrame===court.members[id].frame));
  }) ? court : undefined;
}
