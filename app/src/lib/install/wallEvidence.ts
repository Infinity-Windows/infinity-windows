import type { PlanPoint, PlanSegment } from "./planOutline";
import type { PlanFrame } from "./planFrames";
import { planEndsAgree } from "./placementTolerance";

type P = PlanPoint;
const minus=(a:P,b:P)=>({x:a.x-b.x,y:a.y-b.y});
const offset=(a:P,b:P,t:number)=>({x:a.x+b.x*t,y:a.y+b.y*t});
const dot=(a:P,b:P)=>a.x*b.x+a.y*b.y;
const cross=(a:P,b:P)=>a.x*b.y-a.y*b.x;
const length=(p:P)=>Math.hypot(p.x,p.y);
const distance=(a:P,b:P)=>length(minus(a,b));
const area=(p:P[])=>p.reduce((s,a,i)=>s+cross(a,p[(i+1)%p.length]),0)/2;
const direction=(angle:number)=>({x:Math.cos(angle),y:Math.sin(angle)});
function edge(points:P[],i:number) {
  const a=points[i],b=points[(i+1)%points.length],l=distance(a,b);
  return {a,b,l,u:offset({x:0,y:0},minus(b,a),1/(l||1))};
}
function simple(points:P[]) {
  const edges=points.map((_,i)=>edge(points,i));
  return edges.every(({a,b,l,u},i)=>l>.05 && edges.every(({a:c,b:d,u:v},j)=>{
    if(j<=i+1 || (i===0 && j===edges.length-1))return true;
    return cross(u,minus(c,a))*cross(u,minus(d,a))>0 ||
      cross(v,minus(a,c))*cross(v,minus(b,c))>0 ||
      Math.max(a.x,b.x)<Math.min(c.x,d.x) || Math.max(c.x,d.x)<Math.min(a.x,b.x) ||
      Math.max(a.y,b.y)<Math.min(c.y,d.y) || Math.max(c.y,d.y)<Math.min(a.y,b.y);
  }));
}

// A shop or hall can have only interior glazing. When a review suggests a
// simple rectangle, measure all four sides independently on the PDF. Both
// faces of every wall must reach both corners and cover most of its span.
export function pairedWallBox(original:P[], lines:readonly PlanSegment[], width:number,height:number, guide:unknown) {
  if(!Array.isArray(guide)||guide.length!==4||!guide.every(v=>Array.isArray(v)&&v.length===2&&
    v.every(n=>Number.isFinite(n)&&n>=0&&n<=1)))return original;
  const corners=guide.map(([x,y])=>({x:x*width,y:y*height}));
  if(!simple(corners))return original;
  const strokes=lines.filter(l=>!l.fill && l.width>=.45 && /^#(?:[0-7][0-9a-f]){3}$/i.test(l.color));
  const box:number[]=[];
  for(const vertical of [true,false]){
    const across=corners.map(p=>vertical?p.x:p.y), along=corners.map(p=>vertical?p.y:p.x);
    const start=Math.min(...along),end=Math.max(...along);
    if(end-start<4)return original;
    for(const sign of [-1,1]){
      const side=sign<0?Math.min(...across):Math.max(...across);
      if(across.filter(n=>Math.abs(n-side)<.2).length!==2)return original;
      const groups=new Map<number,number[][]>();
      for(const l of strokes){
        const a=vertical?l.x1*width:l.y1*height,b=vertical?l.x2*width:l.y2*height;
        if(Math.abs(a-b)>.005||Math.abs(a-side)>.35)continue;
        const u=vertical?l.y1*height:l.x1*width,v=vertical?l.y2*height:l.x2*width;
        const lo=Math.min(u,v),hi=Math.max(u,v);
        if(lo<start-.35||hi>end+.35||hi-lo<.15)continue;
        const key=Math.round(a*1000)/1000;
        const group=groups.get(key)??[];
        group.push([lo,hi]);
        groups.set(key,group);
      }
      const rails=[...groups].filter(([,parts])=>{
        parts.sort((a,b)=>a[0]-b[0]);
        let cursor=start,covered=0;
        for(const [lo,hi] of parts){
          covered+=Math.max(0,Math.min(end,hi)-Math.max(cursor,lo));
          cursor=Math.max(cursor,hi);
        }
        return parts[0][0]<start+.35 && cursor>end-.35 && covered>.55*(end-start);
      }).map(([n])=>n);
      if(rails.length!==2)return original;
      const depth=Math.abs(rails[0]-rails[1]);
      if(depth<.07||depth>.32)return original;
      box.push(sign<0?Math.min(...rails):Math.max(...rails));
    }
  }
  const [l,r,t,b]=box;
  const points=[{x:l/width,y:t/height},{x:r/width,y:t/height},{x:r/width,y:b/height},{x:l/width,y:b/height}];
  const share=area(points)/area(original);
  return Math.abs(share)>.75 && Math.abs(share)<1.25 ? (share<0?points.reverse():points) : original;
}

// Optional proposals are untrusted, normalized floor polygons. Use only the
// perimeter, never model-supplied unit IDs, dimensions, heights or pin moves.
export function fitWallEvidence(original:P[],frames:PlanFrame[],width:number,height:number,proposals:readonly unknown[]=[],lines:readonly PlanSegment[]=[]): P[] {
  const metres=(p:P)=>({x:p.x*width,y:p.y*height});
  const base=original.map(metres);
  const runs=frames.filter(f=>!f.arc && !f.suggested && planEndsAgree(f)).map(f=>{
    const p=metres(f),u=direction(f.angle),half=f.spanIn*.0127;
    return {p,u,half,samples:[offset(p,u,-half),p,offset(p,u,half)]};
  });
  if(runs.length<3)return original;
  runs.sort((a,b)=>a.p.x-b.p.x || a.p.y-b.p.y || a.half-b.half || a.u.x-b.u.x || a.u.y-b.u.y);
  // Both ends must follow the SAME edge. A perpendicular wall crossing
  // the midpoint cannot account for the frame.
  function fits(points:P[]) {
    const edges=points.map((_,i)=>edge(points,i));
    return runs.map(({samples,u})=>Math.min(2,...edges.map(e=>{
      if(Math.abs(cross(u,e.u))>.15)return 2;
      return Math.max(...samples.map(p=>distance(p,offset(e.a,e.u,
        Math.max(0,Math.min(e.l,dot(minus(p,e.a),e.u)))))));
    })));
  }
  // An extension beyond the raster trace needs an actual wall ending there.
  // Check both direction and endpoint so a nearby dimension tick cannot qualify.
  function supportedCorner(points:P[], i:number) {
    const p=points[i];
    const sides=[edge(points,i),edge(points,(i+points.length-1)%points.length)];
    return lines.some(l=>{
      if(l.fill || l.width<.45 || !/^#(?:[0-7][0-9a-f]){3}$/i.test(l.color))return false;
      const a=metres({x:l.x1,y:l.y1}),b=metres({x:l.x2,y:l.y2});
      if(Math.min(distance(a,p),distance(b,p))>.2)return false;
      const d=minus(b,a),span=length(d);
      return span>=1 && sides.some(s=>s.l>=1 && Math.abs(cross(s.u,d))<.05*span);
    });
  }
  let best=base,errors=fits(base);
  const baseline=errors;
  function consider(points:P[],guide=false) {
    const share=area(points)/area(base);
    if(!(share>.7 && share<1.25) || !simple(points))return;
    const next=fits(points);
    // Compare guides to the same measured baseline regardless of arrival order.
    const reference=guide?baseline:errors;
    if(next.some((d,i)=>d>reference[i]+.35))return;
    const total=(values:number[])=>values.reduce((s,d)=>s+d,0);
    // A supported row can be a small fraction of a busy floor. Count
    // only affected frames for a local edit that harms no other fit.
    const affected=next.filter((d,i)=>Math.abs(d-reference[i])>1e-6).length;
    const safeRow=!guide && next.every((d,i)=>d<=reference[i]+1e-6);
    if(total(reference)-total(next)<=.015*(safeRow?affected:runs.length))return;
    if(total(next)<total(errors) || (total(next)===total(errors) && JSON.stringify(points)<JSON.stringify(best))) {
      best=points;
      errors=next;
    }
  }
  for(const proposal of proposals) {
    if(!Array.isArray(proposal) || proposal.length<3 || proposal.length>128 ||
      !proposal.every(p=>Array.isArray(p) && p.length===2 && p.every(n=>Number.isFinite(n)&&n>=0&&n<=1)))continue;
    const points=proposal.map(([x,y])=>metres({x,y}));
    if(area(points)*area(base)<0)points.reverse();
    // A few windows along a single side cannot establish a whole footprint.
    if(runs.length<6 || !runs.some(r=>Math.abs(cross(r.u,runs[0].u))>.3))continue;
    const bounds=(p:P[])=>[Math.min(...p.map(v=>v.x)),Math.max(...p.map(v=>v.x)),
      Math.min(...p.map(v=>v.y)),Math.max(...p.map(v=>v.y))];
    const box=bounds(base);
    const [left,right,top,bottom]=box;
    const [x0,x1,y0,y1]=bounds(points);
    // Only expand a large floor beyond the normal two-metre envelope.
    // Never remove a whole wing or accept an unbounded projection.
    if(x0>left+2 || x1<right-2 || y0>top+2 || y1<bottom-2)continue;
    if(points.some((p,i)=>{
      const dx=Math.max(left-p.x,p.x-right),dy=Math.max(top-p.y,p.y-bottom);
      if(Math.max(dx,dy)<=2)return false;
      return dx>Math.max(2,(right-left)*.1) || dy>Math.max(2,(bottom-top)*.1) || !supportedCorner(points,i);
    }))continue;
    consider(points,true);
  }
  // A row of independently measured frames gives a stronger line than
  // the raster boundary. Continue it only as far as the outer jambs.
  const guided=best!==base;
  const ring=best;
  for(let i=0;i<ring.length;i++){
    const e=edge(best,i);
    const candidates=runs.filter(r=>{
      const d=minus(r.p,e.a),along=dot(e.u,d);
      return Math.abs(cross(r.u,e.u))<.08 && Math.abs(cross(d,e.u))<.65 &&
        along>=-1.2 && along<=e.l+1.2;
    });
    const close=candidates.filter(r=>Math.abs(cross(minus(r.p,e.a),e.u))<.48);
    // Prefer frames fully inside this segment. A window on a stepped
    // return can lie inside the search extension but belongs to another row.
    const contained=close.filter(r=>{
      const along=dot(e.u,minus(r.p,e.a));
      return along>=r.half && along<=e.l-r.half;
    });
    const nearby=contained.length>=2 && close.some(r=>!contained.includes(r) &&
      Math.abs(cross(minus(r.p,contained[0].p),contained[0].u))>.035)
      ? contained : close.length?close:candidates;
    // A recess can split one line into separate wall segments. For a
    // small correction only, accept a second jamb pair across the gap.
    if(nearby.length<2){
      if(contained.length!==1)continue;
      const frame=contained[0];
      if(Math.abs(cross(minus(frame.p,e.a),e.u))>.1 ||
        !runs.some(r=>r!==frame && Math.abs(cross(r.u,frame.u))<.01 &&
          Math.abs(cross(minus(r.p,frame.p),frame.u))<.035 &&
          distance(r.p,frame.p)>r.half+frame.half && distance(r.p,frame.p)<6))continue;
    }
    const {p,u}=nearby[0],axis=dot(u,e.u)<0 ? {x:-u.x,y:-u.y} : u;
    if(nearby.some(r=>Math.abs(cross(axis,r.u))>.01 || Math.abs(cross(minus(r.p,p),axis))>.035))continue;
    const project=(a:P)=>dot(minus(a,p),axis);
    const lo=Math.min(...nearby.map(r=>project(r.p)-r.half));
    const hi=Math.max(...nearby.map(r=>project(r.p)+r.half));
    if(!close.length){
      // A larger offset needs separated witnesses and two clear returns.
      const centres=nearby.map(r=>project(r.p));
      if(Math.max(...centres)-Math.min(...centres)<e.l*.5)continue;
      if(hi-lo<e.l*.65 || lo<project(e.a) || hi>project(e.b))continue;
      const prev=edge(best,(i+ring.length-1)%ring.length),next=edge(best,(i+1)%ring.length);
      if([prev,next].some(side=>Math.abs(dot(side.u,axis))>.15 || side.l<1))continue;
    }
    if(Math.min(hi,project(e.b))-Math.max(lo,project(e.a))<(hi-lo)*.55)continue;
    const a=offset(p,axis,Math.min(lo-.08,project(e.a)));
    const b=offset(p,axis,Math.max(hi+.08,project(e.b)));
    if(Math.max(distance(a,e.a),distance(b,e.b))>1.75)continue;
    const candidate=best.slice();
    candidate[i]=a;
    candidate[(i+1)%ring.length]=b;
    consider(candidate);
  }
  // Compare the finished outlines, after both have had their frame rows fitted.
  // A lower sum of distances can hide the loss of several usable openings.
  if(guided){
    const local=fitWallEvidence(original,frames,width,height);
    const close=(values:number[])=>values.filter(d=>d<=.1).length;
    if(close(errors)<close(fits(local.map(metres))))return local;
  }
  return best===base ? original : best.map(p=>({x:p.x/width,y:p.y/height}));
}
