import type { PlanSegment } from "./planOutline";
import type { PlanFrame, FrameTarget } from "./planFrames";
import { withinPlacementLimit } from "./placementTolerance";

type Page = {width:number;height:number;scale:number;lines:readonly PlanSegment[]};
type Rail = {x:number;y:number;angle:number;length:number;pen:number;color:string};
type Assembly = Rail & {parts:number;depth:number};
type Target = FrameTarget & {rough?:number; mark?:string};

// Work in real inches. Normalize direction so reversed PDF strokes share an axis.
function strokes(page:Page) {
  const sx=page.width*page.scale/6, sy=page.height*page.scale/6;
  const rows:Rail[]=[];
  for(const s of page.lines) {
    if(s.fill || s.width<.18 || !/^#(?:[0-7][0-9a-f]){3}$/i.test(s.color))continue;
    const dx=(s.x2-s.x1)*sx,dy=(s.y2-s.y1)*sy;
    const length=Math.hypot(dx,dy);
    if(length<1.4)continue;
    const angle=(Math.atan2(dy,dx)+Math.PI*2.25)%Math.PI-Math.PI*.25;
    rows.push({x:(s.x1+s.x2)*sx/2,y:(s.y1+s.y2)*sy/2,angle,length,pen:s.width,color:s.color});
  }
  return rows;
}

// Find whole tracks before consulting marks. Join only small interruptions on
// coincident strokes. Larger breaks separate adjacent openings on a wall.
function tracks(rows:Rail[]) {
  const groups=new Map<string,Rail[]>();
  for(const r of rows) {
    if(r.length<5)continue;
    const offset=r.y*Math.cos(r.angle)-r.x*Math.sin(r.angle);
    const key=[Math.round(r.angle*10000),Math.round(offset*4),r.pen,r.color].join("/");
    const group=groups.get(key)??[];
    group.push(r);
    groups.set(key,group);
  }
  const rails: (Rail & {parts:number})[]=[];
  for(const group of groups.values()){
    const c=Math.cos(group[0].angle),s=Math.sin(group[0].angle);
    const start=(r:Rail)=>r.x*c+r.y*s-r.length/2;
    group.sort((a,b)=>start(a)-start(b));
    for(let i=0;i<group.length;i++){
      const r=group[i];
      let end=start(r)+r.length,parts=1;
      for(let k=i+1;k<group.length && start(group[k])-end<=2;k++){
        const t=group[k];
        if(start(t)<end-.3 || start(t)+t.length<=end) continue;
        end=start(t)+t.length;
        parts++;
      }
      if(parts>1 && i && Math.abs(start(group[i-1])+group[i-1].length-start(r))<=2)continue;
      const length=end-start(r);
      if(length>=10)rails.push({...r,length,x:r.x+c*(length-r.length)/2,y:r.y+s*(length-r.length)/2,parts});
    }
  }
  return rails;
}

export function detectOpenings(page:Page) {
  const rows=strokes(page);
  const rails=tracks(rows).sort((a,b)=>a.length-b.length);
  const candidates:Assembly[]=[];
  const caps=rows.filter(r=>r.length<=12 && r.pen>=.35);
  for(const [i,a] of rails.entries()){
    const c=Math.cos(a.angle),s=Math.sin(a.angle);
    for(let k=i+1;k<rails.length && rails[k].length-a.length<.4;k++){
      const b=rails[k], dx=b.x-a.x, dy=b.y-a.y;
      if(Math.abs(dx)>10||Math.abs(dy)>10||Math.abs(Math.sin(b.angle-a.angle))>.005)continue;
      const depth=Math.abs(dx*s-dy*c);
      if(depth<1.5 || depth>9 || Math.abs(dx*c+dy*s)>.45 || a.color!==b.color)continue;
      candidates.push({...a,x:(a.x+b.x)/2,y:(a.y+b.y)/2,length:(a.length+b.length)/2,depth,parts:Math.min(a.parts,b.parts)});
    }
  }
  // One side can extend past a jamb while the other is split at each sash.
  // Both single and joined rails still need two heavier matching end caps.
  const singles=rails.map(r=>({...r,depth:0}));
  return {candidates:[...candidates,...singles],caps};
}

export function recoverOpenings(page:Page,targets:Target[],occupied:PlanFrame[]) {
  const result=new Map<string,PlanFrame>();
  if(!targets.length)return result;
  const {candidates,caps}=detectOpenings(page);
  const sx=page.width*page.scale/6,sy=page.height*page.scale/6;
  const near=(a:PlanFrame,b:PlanFrame)=>Math.hypot((a.x-b.x)*sx,(a.y-b.y)*sy)<10;
  // Compound labels can be centred over a group rather than one frame.
  // Only distribute an unambiguous symmetric sequence across a regular run.
  // Measure compound labels in sheet inches, including rotated and vertical
  // strings. Require one collinear group with distinct positions.
  const groups=targets.map(t=>{
    const dx=(o:Target)=>(o.x-t.x)*sx,dy=(o:Target)=>(o.y-t.y)*sy;
    const dist=(o:Target)=>Math.hypot(dx(o),dy(o));
    const near=targets.filter(o=>Math.abs(o.widthIn-t.widthIn)<.05 && dist(o)<Math.min(30,t.widthIn));
    if(near.length<3)return [];
    const end=near.reduce((a,b)=>dist(a)>dist(b)?a:b);
    if(dist(end)<1)return [];
    const u=dx(end)/dist(end),v=dy(end)/dist(end);
    if(near.some(o=>Math.abs(dx(o)*v-dy(o)*u)>.5))return [];
    const along=(o:Target)=>dx(o)*u+dy(o)*v;
    near.sort((a,b)=>along(a)-along(b));
    if(near.some((o,i)=>i && along(o)-along(near[i-1])<.5))return [];
    if(u<0 || (u===0 && v<0)) near.reverse();
    return near;
  });
  const lists=targets.map((t,index)=>{
    const group=groups[index];
    const symmetric=group.length>=3 &&
      group.every((p,i)=>p.mark && p.mark===group[group.length-1-i].mark);
    const offers:{frame:PlanFrame;cost:number}[]=[];
    for(const r of candidates){
      const dx=r.x-t.x*sx,dy=r.y-t.y*sy;
      const distance=Math.hypot(dx,dy);
      const delta=Math.min(Math.abs(r.length-t.widthIn),Math.abs(r.length-(t.rough??t.widthIn)));
      if(delta>2 || distance>Math.max(90,t.widthIn*.7,symmetric?(group.length-1)*(t.widthIn+20)/2+36:0))continue;
      const c=Math.cos(r.angle),s=Math.sin(r.angle),along=Math.abs(dx*c+dy*s);
      if(along>(symmetric?distance+1:Math.max(32,t.widthIn*.48)))continue;
      const ends=caps.flatMap(p=>{
        const x=p.x-r.x,y=p.y-r.y;
        if(Math.abs(x)>r.length/2+6 || Math.abs(y)>r.length/2+6)return [];
        const u=x*c+y*s,v=y*c-x*s;
        if(Math.abs(Math.abs(u)-r.length/2)>.8 || Math.abs(v)>(r.depth?1.6:4) ||
          Math.abs(Math.cos(p.angle-r.angle))>.02)return [];
        return [{u,v,p}];
      });
      for(const a of ends)for(const b of ends){
        if(a.u>=0||b.u<=0||Math.abs(a.v-b.v)>.25||Math.abs(a.u+b.u)>.5||
          Math.abs(a.p.length-b.p.length)>.25||a.p.color!==b.p.color||Math.abs(a.p.pen-b.p.pen)>.06)continue;
        if(!r.depth && (a.p.length<2.4 || a.p.length>8 || r.pen>=a.p.pen))continue;
        const normal=(a.v+b.v)/2;
        const error=25.4*Math.max(Math.abs(a.u+t.widthIn/2),Math.abs(b.u-t.widthIn/2));
        if(!withinPlacementLimit(error))continue;
        const frame={x:(r.x-s*normal)/sx,y:(r.y+c*normal)/sy,angle:r.angle,spanIn:r.length,jambErrorMm:error};
        if(occupied.some(f=>near(f,frame)))continue;
        offers.push({frame,cost:distance+along+delta*6+Math.abs(normal)+(r.depth?0:5)});
      }
    }
    offers.sort((a,b)=>a.cost-b.cost);
    const choices=offers.filter((o,i)=>!offers.slice(0,i).some(p=>near(o.frame,p.frame)));
    if(symmetric){
      const center=group[Math.floor(group.length/2)], prev=group[Math.floor((group.length-1)/2)];
      const runs=choices.flatMap(({frame})=>{
        const c=Math.cos(frame.angle),s=Math.sin(frame.angle);
        const along=(f:PlanFrame)=>(f.x-frame.x)*sx*c+(f.y-frame.y)*sy*s;
        const run=choices.filter(o=>Math.abs(Math.sin(o.frame.angle-frame.angle))<.005 &&
          Math.abs((o.frame.x-frame.x)*sx*s-(o.frame.y-frame.y)*sy*c)<2)
          .sort((a,b)=>along(a.frame)-along(b.frame));
        if(run.length!==group.length || run[0].frame!==frame)return [];
        const mid=run[Math.floor(run.length/2)].frame, left=run[Math.floor((run.length-1)/2)].frame;
        const step=along(run[1].frame);
        if(step<t.widthIn-.5 || step>t.widthIn+20 ||
           Math.hypot((mid.x+left.x-center.x-prev.x)*sx,(mid.y+left.y-center.y-prev.y)*sy)>72 ||
           run.some((o,i)=>Math.abs(along(o.frame)-i*step)>1))return [];
        return [run];
      });
      return {id:t.id,offers:runs.length===1?[runs[0][group.indexOf(t)]]:[]};
    }
    return {id:t.id,offers:choices};
  });
  // Resolve distinct claims jointly. Equally plausible clones remain open.
  for(let pass=0;pass<targets.length;pass++){
    const active=lists.filter(l=>!result.has(l.id)&&l.offers.length);
    let changed=false;
    for(const l of active){
      const [best,next]=l.offers;
      if((next && next.cost-best.cost<6)||active.some(o=>o!==l&&near(o.offers[0].frame,best.frame)&&o.offers[0].cost<best.cost+6))continue;
      result.set(l.id,best.frame);
      changed=true;
    }
    if(!changed)break;
    for(const l of active)l.offers=l.offers.filter(o=>![...result.values()].some(f=>near(o.frame,f)));
  }
  // A continuous bank of partition frames sometimes includes trim outside
  // the supplier width. Require a checked neighbour, paired multipart rails,
  // and a unique claim. Never certify the trim span as a measured unit.
  const anchors=[...occupied,...result.values()].filter(f=>!f.arc && !f.suggested && withinPlacementLimit(f.jambErrorMm));
  const guesses=targets.flatMap(t=>{
    if(result.has(t.id)||t.widthIn<72)return [];
    const fits=candidates.filter(r=>{
      const extra=r.length-t.widthIn;
      if(!r.depth || r.parts<3 || extra<=2 || extra>Math.min(9,t.widthIn*.055))return false;
      const c=Math.cos(r.angle),s=Math.sin(r.angle);
      const x=t.x*sx-r.x,y=t.y*sy-r.y;
      if(Math.hypot(x,y)>96 || Math.abs(x*c+y*s)>r.length*.4)return false;
      const gap=(f:PlanFrame)=>Math.abs((f.x*sx-r.x)*c+(f.y*sy-r.y)*s)-(r.length+f.spanIn)/2;
      const same=(f:PlanFrame)=>Math.abs(Math.sin(f.angle-r.angle))<.01 &&
        Math.abs((f.x*sx-r.x)*s-(f.y*sy-r.y)*c)<2;
      return !anchors.some(f=>same(f)&&gap(f)<-1) && anchors.some(f=>same(f)&&gap(f)<2*r.length);
    });
    return fits.length===1 ? [{t,r:fits[0]}] : [];
  });
  for(const {t,r} of guesses){
    if(guesses.some(g=>g.t!==t && Math.hypot(g.r.x-r.x,g.r.y-r.y)<(r.length+g.r.length)/2))continue;
    result.set(t.id,{x:r.x/sx,y:r.y/sy,spanIn:t.widthIn,angle:r.angle,suggested:true});
  }
  return result;
}
