import type { PlanSegment } from "./planOutline";
import type { PlanFrame } from "./planFrames";

export type ArcSpec = { radiusMm:number; innerMm:number; sweep:number; arcMm:number; chordMm:number };
export function arcSpec(text:string[]): ArcSpec | undefined {
  const radii = [...new Set(text.flatMap(t => /^R\d{3,}/i.test(t) ? [parseInt(t.slice(1))] : []))].sort((a,b)=>a-b);
  const angle = text.filter(t => /^\d+(\.\d+)?°$/.test(t));
  if (radii.length !== 2 || angle.length !== 1) return;
  const [innerMm,radiusMm]=radii, sweep=parseFloat(angle[0])*Math.PI/180;
  if (!(sweep>.3 && sweep<Math.PI && innerMm>0 && radiusMm-innerMm<400)) return;
  const values = text.filter(t=>/^\d{3,5}(?:\(|$)/.test(t)).map(t=>parseInt(t));
  const arcMm=values.find(n=>Math.abs(n-radiusMm*sweep)<4);
  const chordMm=values.find(n=>Math.abs(n-2*radiusMm*Math.sin(sweep/2))<4);
  if (arcMm && chordMm) return {innerMm,radiusMm,sweep,arcMm,chordMm};
}

type P = {x:number;y:number};
const distance = (a:P,b:P) => Math.hypot(a.x-b.x,a.y-b.y);
// Consecutive short chords in a plotted plan. Split on direction changes,
// including the radial end caps of a closed frame.
export function arcRuns(lines: readonly PlanSegment[], page:{width:number;height:number;scale:number}) {
  const sx=page.width*page.scale/6, sy=page.height*page.scale/6;
  const runs:P[][]=[];
  let run:P[]=[], previous=0, turn=0;
  for(const s of lines) {
    if(s.fill || s.width<.4) { run=[]; continue; }
    const a={x:s.x1*sx,y:s.y1*sy}, b={x:s.x2*sx,y:s.y2*sy};
    if(distance(a,b)>15 || distance(a,b)<.15) { run=[]; continue; }
    const angle=Math.atan2(b.y-a.y,b.x-a.x);
    const change=Math.sin(angle-previous);
    if (!run.length || distance(run[run.length-1],a)>.05 || Math.abs(change)<.01 ||
        Math.cos(angle-previous)<.92 || turn*change<0) {
      run=[a]; runs.push(run); turn=0;
    } else turn=change;
    run.push(b);
    previous=angle;
  }
  return runs.filter(r=>r.length>=7).flatMap(r=>{
    const a=r[0],b=r[r.length-1],m=r[Math.floor(r.length/2)];
    const ux=m.x-a.x,uy=m.y-a.y,vx=b.x-a.x,vy=b.y-a.y;
    const det=2*(ux*vy-uy*vx);
    if(Math.abs(det)<1) return [];
    const u2=ux*ux+uy*uy,v2=vx*vx+vy*vy;
    const center={x:a.x+(u2*vy-v2*uy)/det,y:a.y+(ux*v2-vx*u2)/det};
    const radius=distance(a,center);
    if (r.some(p=>Math.abs(distance(p,center)-radius)>.12)) return [];
    const sweep=2*Math.asin(Math.min(1,distance(a,b)/(2*radius)));
    const direction=Math.atan2((a.y+b.y)/2-center.y,(a.x+b.x)/2-center.x);
    return [{center,radius,sweep,direction}];
  });
}

export function matchArc(runs:ReturnType<typeof arcRuns>, spec:ArcSpec, pin:P,
  page:{width:number;height:number;scale:number}):PlanFrame | undefined {
  const sx=page.width*page.scale/6, sy=page.height*page.scale/6;
  const matches=runs.filter(r=>Math.abs(r.sweep-spec.sweep)<.065 &&
    Math.min(Math.abs(r.radius*25.4-spec.innerMm),Math.abs(r.radius*25.4-spec.radiusMm))<27 &&
    Math.hypot(r.center.x+r.radius*Math.cos(r.direction)-pin.x*sx,
      r.center.y+r.radius*Math.sin(r.direction)-pin.y*sy)<Math.max(55,r.radius*1.4));
  const best=matches.sort((a,b)=>b.radius-a.radius)[0];
  if (!best || matches.some(m=>distance(m.center,best.center)>1 || Math.abs(Math.sin((m.direction-best.direction)/2))>.03)) return;
  const {center,direction,radius,sweep}=best;
  const measured=radius*25.4;
  const reference=Math.abs(measured-spec.innerMm)<Math.abs(measured-spec.radiusMm)?spec.innerMm:spec.radiusMm;
  const endDifferenceMm=Math.hypot(measured*Math.cos((sweep-spec.sweep)/2)-reference,
    measured*Math.sin((sweep-spec.sweep)/2));
  return {x:center.x/sx,y:center.y/sy,angle:direction+Math.PI/2,spanIn:spec.chordMm/25.4,
    arc:{...spec,endDifferenceMm}};
}
