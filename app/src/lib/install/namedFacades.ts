import { drawingTitle, elevationTitle, markedPlanFloor } from "./markedPlanFloor";
import type { PDFPageProxy } from "pdfjs-dist";
import type { PlanSegment } from "./planOutline";
import { planScaleFeetPerInch } from "./planOutline";
import type { ProjectOpening } from "./types";

type Point = {x:number;y:number};
type Label = Point & {text:string};
type Pixels = {width:number;height:number;gray:Uint8Array; density:number};
type Anchor = Point & {mark:string};
export type ViewReview = {sheet:number; crop:{left:number;right:number;top:number;bottom:number};
  view:{name:string;imageHeightFt:number;levels:(Point & {name:string;feet:number})[];marks:Anchor[]}};
export type Facade = { sheetWidth?:number; sheetHeight?:number; gradeOnly?:boolean;datums?:Map<string,number>; floor?:string; review?:ViewReview; title:string; anchors:Anchor[]; main:number; lower?:number; image?:Pixels};
export type Projection = { title:string; centerMm:number; edgeMm?:number; sillIn:number };

// Vector tag symbols survive even when the architect flattens the wall graphics.
export async function namedFacades(page:PDFPageProxy, items:Label[], marks:(Point & {mark:string})[], lines:PlanSegment[]) {
  const v=page.getViewport({scale:1});
  const titles=items.flatMap(i=>{
    const text=elevationTitle(i.text);
    return text ? [{...i,text}] : [];
  }).sort((a,b)=>a.y-b.y);
  const views:Facade[]=[];
  for (const [index,t] of titles.entries()) {
    const nearby=items.filter(i=>planScaleFeetPerInch(i.text)&&Math.abs(i.x-t.x)<.08&&i.y>t.y&&i.y-t.y<.035);
    const scale=nearby.find(i=>Math.abs(i.x-t.x)<.04) ?? (nearby.length===1?nearby[0]:undefined);
    const feet=scale && planScaleFeetPerInch(scale.text);
    if (!feet) continue;
    const w=v.width*feet/6,h=v.height*feet/6;
    const above=titles[index-1]?.y??0;
    const level=(name:string)=>{
      const label=items.find(i=>i.text.toUpperCase()===name && i.x<.18 && i.y>above && i.y<t.y);
      if (!label) return;
      const ys=lines.flatMap(s=>s.x1<label.x+.005 && s.x1>label.x-.012 && Math.abs((s.y1-label.y)*h)<6 ? [s.y1*h] : []);
      if (!ys.length) return;
      return (Math.min(...ys)+Math.max(...ys))/2;
    };
    const datums=items.filter(i=>i.y>above && i.y<t.y && /^LEVEL [0-9]+ FLOOR PLAN$/.test(drawingTitle(i.text)));
    const floors = new Set(datums.map(d=>markedPlanFloor(d.text)).filter((d):d is string=>!!d));
    // Level names also occur on other views. Require a long horizontal
    // reference line (possibly dashed) immediately beside this view's label.
    const spans=new Map<number,number>();
    if (floors.size) for(const s of lines) {
      if (s.fill || Math.abs(s.y2-s.y1)*h>.05 || !datums.some(d=>Math.abs(d.y-s.y1)*h<6)) continue;
      const y=Math.round(s.y1*h*10)/10;
      spans.set(y,(spans.get(y)??0)+Math.abs(s.x2-s.x1));
    }
    const rows=[...spans].filter(([,extent])=>extent>.25);
    const references=new Map<string,number>();
    for(const name of floors) {
      const labels=datums.filter(d=>markedPlanFloor(d.text)===name);
      const hits=rows.filter(([y])=>labels.some(d=>Math.abs(d.y*h-y)<6));
      if(hits.length===1) references.set(name,hits[0][0]);
    }
    // Distinct floors must not claim the same reference line.
    if (new Set(references.values()).size!==references.size) continue;
    const floor=references.size===1 ? [...references.keys()][0] : undefined;
    const grade=items.filter(i=>i.y>above && i.y<t.y && /^GRADE LEVEL$/.test(drawingTitle(i.text)));
    const mainFloor=level("MAIN LEVEL")??level("FINISHED FLOOR");
    // Grade is a crop reference, never a substitute for finished floor.
    const gradeOnly=!references.size && mainFloor==null && grade.length===1;
    const main=references.size ? Math.min(...references.values()) : mainFloor ?? (gradeOnly?grade[0].y*h:undefined), lower=level("LOWER LEVEL");
    if (main==null) continue;
    const tags=lines.flatMap((s,i)=>{
      // Some exports use a clipped rectangle (octagon) around each tag.
      // Require a closed, near-square series of sides, not arbitrary diagonals.
      if (!s.fill && s.y1>above && s.y1<t.y && s.x1>s.x2 && s.y1>s.y2 &&
          lines[i+7]?.x2===s.x1 && lines[i+7]?.y2===s.y1) {
        const ring=lines.slice(i,i+8);
        const xs=ring.map(p=>p.x1*w),ys=ring.map(p=>p.y1*h);
        const dx=Math.max(...xs)-Math.min(...xs),dy=Math.max(...ys)-Math.min(...ys);
        if (dx>=6 && dx<=20 && Math.abs(dx-dy)<.1*dx &&
          ring.every((p,j)=>!p.fill && p.x2===ring[(j+1)%8].x1 && p.y2===ring[(j+1)%8].y1 &&
            Math.abs(Math.hypot((p.x2-p.x1)*w,(p.y2-p.y1)*h)/dx-.41)<.1)) {
          return [{x:Math.min(...xs)+dx/2,y:Math.min(...ys)+dy/2}];
        }
      }
      if (s.fill || s.y1<above || s.y1>t.y || s.x1<s.x2 || s.y1>=s.y2) return [];
      const r=(s.y2-s.y1)*h*2;
      if (r<3 || r>10 || Math.abs((s.x1-s.x2)*w-r*Math.sqrt(.75))>.25) return [];
      const side=lines[i+1],end=lines[i+5];
      if(!end || side.x1!==s.x2 || side.x1!==side.x2 || Math.abs((side.y2-side.y1)*h-r)>.25 ||
        Math.hypot((end.x2-s.x1)*w,(end.y2-s.y1)*h)>.1) return [];
      return [{x:s.x1*w,y:s.y1*h+r}];
    });
    const anchors=tags.flatMap(tag=>{
      const close=marks.filter(m=>m.y>above&&m.y<t.y&&Math.abs(m.x*w-tag.x)<42&&Math.abs(m.y*h-tag.y)<62)
        .sort((a,b)=>Math.hypot(a.x*w-tag.x,(a.y*h-tag.y)*.5)-Math.hypot(b.x*w-tag.x,(b.y*h-tag.y)*.5));
      return close.length ? [{...tag,mark:close[0].mark}] : [];
    });
    if(!anchors.length && !references.size && !gradeOnly && !marks.length) continue;
    const noted=marks.filter(m=>m.y>above && m.y<t.y && Math.abs(m.y*h-main)<290);
    const top=Math.max(above,(main-285)/h),bottom=Math.min(t.y,(main+215)/h);
    const height=(bottom-top)*h;
    const levels=references.size ? [...references].map(([name,y])=>({name,feet:(main-y)/12,x:0,y:(y/h-top)/(bottom-top)}))
      : [{name:gradeOnly?"Grade":"Main level",feet:0,x:0,y:(main/h-top)/(bottom-top)}];
    if(lower && lower>main) levels.push({name:"Lower level",feet:(main-lower)/12,x:0,y:(lower/h-top)/(bottom-top)});
    const view:Facade={sheetWidth:w,sheetHeight:h,gradeOnly,datums:references,floor,title:t.text,anchors,main,lower,review:{
      sheet:page.pageNumber,crop:{top,bottom,left:0,right:1},view:{name:t.text,imageHeightFt:height/12,levels,
        marks:noted.filter(m=>m.y>top && m.y<bottom).map(m=>({mark:m.mark,x:m.x,y:(m.y-top)/(bottom-top)}))},
    }};
    const shared=views.find(f=>f.image && Math.abs(f.image.width/w-f.image.density)<.01);
    if(shared) view.image=shared.image;
    else if(typeof document!=="undefined"){
      const density=Math.min(3,Math.sqrt(24000000/(w*h)));
      const canvas=document.createElement("canvas");
      canvas.width=Math.ceil(w*density);canvas.height=Math.ceil(h*density);
      try{
        const ctx=canvas.getContext("2d")!;
        const viewport=page.getViewport({scale:density*feet/6});
        try {
          await page.render({canvas,canvasContext:ctx,viewport}).promise;
        } catch {
          // Some flattened comment fonts are malformed. The base architectural
          // drawing still contains the edges, with marks already read separately.
          canvas.width=canvas.width;
          await page.render({canvas,canvasContext:ctx,viewport,annotationMode:0}).promise;
        }
        const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        const gray=new Uint8Array(canvas.width*canvas.height);
        for(let i=0;i<gray.length;i++)gray[i]=Math.max(data[i*4],data[i*4+1],data[i*4+2]);
        view.image={gray,width:canvas.width,height:canvas.height,density};
      } catch(error) {
        console.warn("Elevation image unavailable",page.pageNumber,error);
      } finally {canvas.width=canvas.height=0}
    }
    views.push(view);
  }
  return views;
}

type Pair={id:string;px:number;py:number;tag:Anchor;angle:number;width:number;height:number;datum:number};
const project=(p:Pair,a:number)=>p.px*Math.cos(a)+p.py*Math.sin(a);
// Infer a view direction and translation from correspondences. Count a
// physical opening and an elevation symbol only once in any solution.
export function register(pairs:Pair[]) {
  let best:Pair[]=[], angle=0, origin=0, loss=Infinity;
  const seen=new Set<string>();
  for (const p of pairs) for(const q of pairs){
    if (p.id>=q.id || p.tag===q.tag) continue;
    const dx=p.px-q.px,dy=p.py-q.py,len=Math.hypot(dx,dy);
    if(len<80 || Math.abs(p.tag.x-q.tag.x)>len+1)continue;
    for(const sign of [-1,1]) {
      const a=Math.atan2(dy,dx)+sign*Math.acos(Math.min(1,Math.max(-1,(p.tag.x-q.tag.x)/len)));
      const bias=p.tag.x-project(p,a);
      const key=Math.round(a*10000)+":"+Math.round(bias*10);
      if(seen.has(key))continue;
      seen.add(key);
      const inliers:Pair[]=[];
      let error=0;
      for(const r of pairs) {
        const delta=Math.abs(project(r,a)+bias-r.tag.x);
        if(delta>1.6 || inliers.some(k=>k.id===r.id||k.tag===r.tag))continue;
        inliers.push(r);error+=delta*delta;
      }
      if(inliers.length>best.length || (inliers.length===best.length && error<loss)){
        angle=a;origin=bias;best=inliers;loss=error;
      }
    }
  }
  if(best.length<4 || new Set(best.map(p=>p.tag.mark)).size<2)return;
  // Refine the rotation on all agreeing tags, with no scale adjustment.
  const mean=(fn:(p:Pair)=>number)=>best.reduce((sum,p)=>sum+fn(p),0)/best.length;
  for(let i=0;i<4;i++){
    origin=mean(p=>p.tag.x-project(p,angle));
    const slope=(p:Pair)=>project(p,angle+Math.PI/2);
    const avg=mean(slope);
    const variance=mean(p=>(slope(p)-avg)**2);
    if(variance<1)break;
    const step=mean(p=>(slope(p)-avg)*(p.tag.x-project(p,angle)-origin))/variance;
    if(Math.abs(step)>.01)break;
    angle+=step;
  }
  origin=mean(p=>p.tag.x-project(p,angle));
  return {angle,origin,best};
}

// A row of front-facing assemblies establishes an exact drawing direction.
// Oblique bays can bias a free rotation, especially when their tags sit on
// the outside face. Use independent parallel frames only when their offsets
// agree across several products on this level. Never rescale the drawing.
export function wallAxis(fit:NonNullable<ReturnType<typeof register>>,datum:number) {
  const straight=fit.best.filter(p=>p.datum===datum && Math.abs(Math.sin(p.angle-fit.angle))<.02);
  if(straight.length<3 || new Set(straight.map(p=>p.tag.mark)).size<2)return fit;
  const angle=fit.angle+Math.atan2(
    straight.reduce((s,p)=>s+Math.sin(2*(p.angle-fit.angle)),0),
    straight.reduce((s,p)=>s+Math.cos(2*(p.angle-fit.angle)),0))/2;
  const median=(values:number[])=>{
    values.sort((a,b)=>a-b);
    return (values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2;
  };
  const offset=(p:Pair)=>p.tag.x-project(p,angle);
  const center=median(straight.map(offset));
  const peers=straight.filter(p=>Math.abs(offset(p)-center)<=.5);
  const xs=peers.map(p=>p.tag.x);
  if(peers.length<3 || peers.length*3<straight.length*2 || new Set(peers.map(p=>p.tag.mark)).size<2 ||
      Math.max(...xs)-Math.min(...xs)<80)return fit;
  return {angle,origin:median(peers.map(offset))};
}

// The elevation shows the outer face of an angled wall, while plan frames
// can be centred in its depth. Estimate that common translation from the
// other members of a straight run. Never change scale, width or direction.
export function runOrigin(p:Pair, peers:Pair[], axis:{angle:number;origin:number}) {
  const skew=Math.abs(Math.sin(p.angle-axis.angle));
  if (skew<.05 || skew>.95) return axis.origin;
  const c=Math.cos(p.angle),s=Math.sin(p.angle);
  const row=peers.filter(q=>q.id!==p.id && q.tag!==p.tag && q.datum===p.datum &&
    q.tag.mark===p.tag.mark && Math.abs(q.tag.y-p.tag.y)<1 &&
    Math.abs(q.width-p.width)<.1 && Math.abs(q.height-p.height)<.1 &&
    Math.abs(Math.sin(q.angle-p.angle))<.005 &&
    Math.abs((q.px-p.px)*s-(q.py-p.py)*c)<1)
    .sort((a,b)=>project(a,axis.angle)-project(b,axis.angle));
  if(row.length<3 || new Set(row.map(q=>q.id)).size!==row.length ||
     new Set(row.map(q=>q.tag)).size!==row.length)return axis.origin;
  const span=Math.abs(p.width*Math.cos(p.angle-axis.angle));
  if(row.some((q,i)=>i && q.tag.x-row[i-1].tag.x<span-.5))return axis.origin;
  const offsets=row.map(q=>q.tag.x-project(q,axis.angle)).sort((a,b)=>a-b);
  const origin=offsets[Math.floor(row.length/2)];
  if(offsets.at(-1)!-offsets[0]>.5 || Math.abs(origin-axis.origin)>skew*6)return axis.origin;
  return origin;
}

// Detect continuous dark borders, ignoring the centre label and sparse hatching.
// Reject a missing border instead of substituting the predicted edge.
function borders(image:Pixels,p:{tag:Point;height:number},span:number) {
  const {gray,width,density:d}=image;
  const find=(vertical:boolean,positive:boolean)=>{
    const mid=vertical?p.tag.x:p.tag.y, size=vertical?span:p.height;
    const cross=vertical?p.tag.y:p.tag.x, depth=vertical?p.height:span;
    const range=Math.min(8,size*.22);
    const scores:{at:number;score:number}[]=[];
    for(let i=Math.floor((size/2-range)*d);i<=Math.ceil((size/2+range)*d);i++){
      const at=Math.floor(mid*d)+(positive?i:-i);
      let dark=0,total=0;
      for(let j=Math.ceil(-depth*.43*d);j<=depth*.43*d;j++){
        const b=Math.floor(cross*d)+j;
        const g=gray[vertical?b*width+at:at*width+b];
        if(g<145)dark++;
        total++;
      }
      if(dark/total>.56)scores.push({at,score:dark/total});
    }
    if(!scores.length)return;
    const quality = (s:typeof scores[number])=>s.score - .035*Math.abs(Math.abs(s.at/d-mid)-size/2);
    const outer=scores.reduce((a,b)=>quality(a)>=quality(b)?a:b).at;
    const line=scores.filter(s=>Math.abs(s.at-outer)<=.7*d);
    return (line[0].at+line[line.length-1].at+1)/(2*d);
  };
  const edges=[find(true,false),find(true,true),find(false,false),find(false,true)];
  return edges.every(e=>e!=null)?edges as number[]:undefined;
}

export function alignFacades(views:Facade[], openings:ProjectOpening[],
  sheets:Map<number,{width:number;height:number;scale:number}>, replies:Record<string,Record<string,unknown>>={}) {
  const result=new Map<string,Projection>();
  const rise=views.find(v=>v.lower && v.lower>v.main);
  const inches=rise?.lower ? rise.lower-rise.main : undefined;
  for(const view of views) {
    if(view.gradeOnly)continue;
    const anchors=[...extendAnchors(view,openings,replies[view.title])];
    // A cross-drawing box narrows the pixel search, never supplies a measured
    // edge. Retain the original tag if a distinct frame cannot be located.
    const {review,image,sheetWidth,sheetHeight}=view;
    if(review && image && sheetWidth && sheetHeight)for(const o of openings){
      const answer=replies[o.id],box=answer?.box,d=o.unit_details;
      if(answer?.status!=="supported" || answer.viewName!==view.title || !Array.isArray(box) ||
        box.length!==4 || !box.every(Number.isFinite) || !d?.sourceMark || !d.width || !d.height || !d.previewFrame)continue;
      const [l,t,r,b]=box;
      const scaleY=sheetHeight*(review.crop.bottom-review.crop.top);
      const x=(l+r)*sheetWidth/2000,y=review.crop.top*sheetHeight+(t+b)*scaleY/2000;
      if(Math.abs((r-l)*sheetWidth/1000-d.width)>Math.max(10,d.width*.18) ||
        Math.abs((b-t)*scaleY/1000-d.height)>Math.max(10,d.height*.18))continue;
      if(!review.view.marks.some(m=>m.mark===d.sourceMark &&
        Math.hypot(m.x*sheetWidth-x,review.crop.top*sheetHeight+m.y*scaleY-y)<100))continue;
      const hit=rectangle(image,x,y,d.width,d.height,12);
      if(!hit || anchors.some(a=>Math.hypot(a.x-hit.x,a.y-hit.y)<6))continue;
      const near=anchors.filter(a=>a.mark===d.sourceMark && Math.abs(a.x-hit.x)<5 && Math.abs(a.y-hit.y)<60);
      if(near.length===1)anchors[anchors.indexOf(near[0])]={...hit,mark:d.sourceMark};
      else if(!near.length)anchors.push({...hit,mark:d.sourceMark});
    }
    const pairs:Pair[]=openings.flatMap(o=>{
      const d=o.unit_details,frame=d?.previewFrame, page=sheets.get(Number(o.page_number));
      if(!d || !page || !frame || frame.arc || !d.width || !d.height || !d.sourceMark)return [];
      const level=d.floor ?? d.planFloor;
      const lower=/lower/i.test(level??"");
      const floorName=/^\d+$/.test(level??"") ? "Level "+level : level;
      let datum:number;
      if(view.datums?.size) {
        const y=floorName ? view.datums.get(floorName) : undefined;
        if(y==null) return [];
        datum=y;
      } else {
        if(view.floor ? floorName!==view.floor : !lower && !/main/i.test(level??""))return [];
        if(lower && !inches)return [];
        datum=view.main+(lower?inches!:0);
      }
      return anchors.filter(t=>t.mark===d.sourceMark && t.y<datum && t.y>datum-150).map(tag=>({
        tag,id:o.id,px:frame.x*page.width*page.scale/6,py:frame.y*page.height*page.scale/6,
        angle:frame.angle,width:Number(d.width),height:Number(d.height),datum,
      }));
    });
    const fit=register(pairs) ?? registerWall(pairs);
    if(!fit)continue;
    for(const p of fit.best){
      const heldOut=pairs.filter(q=>q.id!==p.id && q.tag!==p.tag);
      const other=register(heldOut) ?? registerWall(heldOut);
      if(!other || Math.cos(other.angle-fit.angle)<.999)continue;
      const axis=wallAxis(other,p.datum);
      const x=project(p,axis.angle)+runOrigin(p,other.best,axis);
      const span=Math.abs(p.width*Math.cos(p.angle-axis.angle));
      // Leaders often terminate at a tag above or below the actual window.
      // Look for two uninterrupted vertical sides before trusting its height.
      const center=view.image && Math.abs(span-p.width)<1
        ? verticalCenter(view.image,p.tag,span,p.height) : undefined;
      const sill=p.datum-(center??p.tag.y)-p.height/2;
      if(span<10 || sill< -1 || sill>100)continue;
      const edges=view.image && borders(view.image,center==null?p:{tag:{x:p.tag.x,y:center},height:p.height},span);
      const bottom=p.datum-Math.max(0,sill);
      const edgeMm=edges ? Math.max(...[x-span/2,x+span/2,bottom-p.height,bottom]
        .map((v,i)=>Math.abs(v-edges[i])))*25.4 : undefined;
      if(result.has(p.id) && (result.get(p.id)?.edgeMm!=null || edgeMm==null))continue;
      result.set(p.id,{title:view.title,centerMm:Math.abs(x-p.tag.x)*25.4,edgeMm,sillIn:Math.max(0,sill)});
    }
  }
  return {result,inches};
}


// A straight wall fixes orientation up to a sign. Two distinct, widely
// spaced references can then determine translation without fitting scale.
// Oblique views still require the full unconstrained registration above.
export function registerWall(pairs:Pair[]) {
  let winner:ReturnType<typeof register>;
  let tied=false;
  for(const a of pairs)for(const angle of [a.angle,a.angle+Math.PI]){
    const offset=(p:Pair)=>p.tag.x-project(p,angle);
    const same=pairs.filter(p=>Math.abs(Math.sin(p.angle-angle))<.005 &&
      Math.abs(offset(p)-offset(a))<1.3).sort((p,q)=>Math.abs(offset(p)-offset(a))-Math.abs(offset(q)-offset(a)));
    const best:Pair[]=[];
    for(const p of same)if(!best.some(q=>q.id===p.id || q.tag===p.tag))best.push(p);
    if(best.length<2 || best.length<(winner?.best.length??0) ||
      new Set(best.map(p=>p.tag.mark)).size<2 ||
      Math.max(...best.map(p=>p.tag.x))-Math.min(...best.map(p=>p.tag.x))<80)continue;
    const origin=best.reduce((s,p)=>s+offset(p),0)/best.length;
    if(winner && best.length===winner.best.length){
      if(Math.cos(angle-winner.angle)<.999 || Math.abs(origin-winner.origin)>1.3)tied=true;
      continue;
    }
    winner={best,angle,origin};
    tied=false;
  }
  return tied?undefined:winner;
}

// A label or AI box is only a search window. Require a measured rectangle
// in the elevation before adding a new correspondence to registration.
function rectangle(image:Pixels, x:number,y:number,w:number,h:number,reach:number) {
  const {density:d,width,gray}=image;
  const height=gray.length/width;
  const runs=new Map<number,number>();
  const min=Math.max(0,Math.floor((x-w/2-reach)*d)),max=Math.min(width-1,Math.ceil((x+w/2+reach)*d));
  const top=Math.max(0,Math.floor((y-h/2-reach)*d)),bottom=Math.min(height-1,Math.ceil((y+h/2+reach)*d));
  if(bottom-top<h*d*.85 || max-min<w*d*.85)return;
  // Search for parallel vertical edges with sustained ink. Horizontal
  // borders below supply a separate check against siding and roof lines.
  for(let i=min;i<=max;i++){
    let first=top,gap=0;
    for(let k=top;k<=bottom;k++){
      if(gray[k*width+i]<145)gap=0;
      else gap++;
      if(gap>d || k===bottom){
        const length=k-gap-first+1;
        if(length>h*d*.78 && length<h*d*1.22 && Math.abs((first+length/2)/d-y)<=reach)
          runs.set(i,(first+length/2)/d);
        first=k+1;
      }
    }
  }
  const hits:Point[]=[];
  for(const [left,cy] of runs){
    for(let right=Math.round(left+(w-1.5)*d);right<=left+(w+1.5)*d;right++){
      const other=runs.get(right);
      if(other==null || Math.abs(other-cy)>1.5)continue;
      const cx=(left+right+1)/(2*d);
      if(Math.abs(cx-x)>reach || hits.some(p=>Math.hypot(p.x-cx,p.y-cy)<2))continue;
      const edges=borders(image,{tag:{x:cx,y:cy},height:h},w);
      if(edges && Math.abs(edges[1]-edges[0]-w)<2 && Math.abs(edges[3]-edges[2]-h)<2)
        hits.push({x:cx,y:cy});
      if(hits.length>1)return;
    }
  }
  return hits[0];
}

function extendAnchors(view:Facade,openings:ProjectOpening[],answer?:Record<string,unknown>) {
  const {image,review,sheetWidth,sheetHeight}=view;
  if(!image || !review || !sheetWidth || !sheetHeight)return view.anchors;
  const anchors=[...view.anchors];
  const readings=Array.isArray(answer?.units)?answer.units:[];
  for(const m of review.view.marks){
    const units=openings.map(o=>o.unit_details).filter(d=>d?.sourceMark===m.mark && d.previewFrame && !d.previewFrame.arc);
    const d=units[0];
    if(!d?.width || !d.height || units.some(u=>u?.width!==d.width||u?.height!==d.height))continue;
    if(anchors.filter(a=>a.mark===m.mark).length>=review.view.marks.filter(p=>p.mark===m.mark).length)continue;
    const w=Number(d.width),h=Number(d.height);
    const x=m.x*sheetWidth,y=(review.crop.top+m.y*(review.crop.bottom-review.crop.top))*sheetHeight;
    // Match the response to its requested symbol, including clone order.
    const row=readings.find(r=>(r?.sourceIndex??r?.index)===review.view.marks.indexOf(m));
    const datum=view.datums?.get(row?.level) ?? (row?.level==="Main level"?view.main:row?.level==="Lower level"?view.lower:undefined);
    let hit:Point|undefined;
    if(datum!=null && [row.leftX,row.rightX,row.headFt,row.sillFt].every(Number.isFinite) &&
      Math.abs((row.rightX-row.leftX)*sheetWidth-w)<8 && Math.abs((row.headFt-row.sillFt)*12-h)<8){
      const cx=(row.leftX+row.rightX)*sheetWidth/2,cy=datum-(row.headFt+row.sillFt)*6;
      if(Math.hypot(cx-x,cy-y)<90)hit=rectangle(image,cx,cy,w,h,12);
    }
    hit??=rectangle(image,x,y,w,h,48);
    if(hit && !anchors.some(a=>Math.hypot(a.x-hit!.x,a.y-hit!.y)<6))anchors.push({...hit,mark:m.mark});
  }
  return anchors;
}


// Read both long edges at the symbol's horizontal station. Sustained ink
// supplies a vertical search centre independent of the horizontal border test.
export function verticalCenter(image:Pixels,tag:Point,w:number,h:number) {
  const {gray,width,density:d}=image;
  const reach=Math.max(42,h*.65);
  const top=Math.max(0,Math.floor((tag.y-h/2-reach)*d));
  const bottom=Math.min(gray.length/width-1,Math.ceil((tag.y+h/2+reach)*d));
  const sides=[-1,1].map(sign=>{
    const centers:number[]=[];
    const edge=(tag.x+sign*w/2)*d;
    for(let x=Math.floor(edge-1.4*d);x<=edge+1.4*d;x++){
      if(x<0||x>=width)continue;
      let first=top;
      for(let y=top;y<=bottom;y++){
        if(gray[y*width+x]<155 && y<bottom)continue;
        const length=(y-first)/d;
        if(length>=h*.84 && length<=h*1.18)centers.push((first+y)/(2*d));
        first=y+1;
      }
    }
    return centers;
  });
  const hits=sides[0].flatMap(a=>sides[1].flatMap(b=>Math.abs(a-b)<1.2?[(a+b)/2]:[]));
  if(!hits.length || Math.max(...hits)-Math.min(...hits)>2)return;
  const center=hits.sort((a,b)=>a-b)[Math.floor(hits.length/2)];
  // Even a label inside a frame can be displaced by several inches.
  // Both jambs have to agree and run nearly the full assembly height.
  if(Math.abs(center-tag.y)>reach)return;
  return center;
}
