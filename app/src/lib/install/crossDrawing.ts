import type { PlanSegment } from "./planOutline";
import { detectOpenings } from "./physicalOpenings";
import { jambErrorMm, type PlanFrame, placementCrop } from "./planFrames";
import { planEndsAgree } from "./placementTolerance";

type Page={lines:readonly PlanSegment[];width:number;height:number;scale:number};
type Crop=ReturnType<typeof placementCrop>;
const measured=new WeakMap<Page,ReturnType<typeof detectOpenings>>();
function geometry(page:Page){
  let g=measured.get(page);
  if(!g){g=detectOpenings(page);measured.set(page,g);}
  return g;
}
export function inCrop(crop:Crop,x:number,y:number){
  return [Math.round(1000*(x-crop.left)/(crop.right-crop.left)),Math.round(1000*(y-crop.top)/(crop.bottom-crop.top))];
}

export function comparisonAxes(page:Page,crop:Crop,pin:{x:number;y:number},width:number) {
  const sx=page.width*page.scale/6,sy=page.height*page.scale/6;
  const options=geometry(page).candidates.flatMap(r=>{
    const delta=Math.abs(width-r.length);
    if(delta>Math.max(8,width*.12))return [];
    const dist=Math.hypot(r.x-pin.x*sx,r.y-pin.y*sy);
    if(dist>Math.max(120,width*.8))return [];
    const dx=Math.cos(r.angle)*r.length/2,dy=Math.sin(r.angle)*r.length/2;
    const endpoints=[...inCrop(crop,(r.x-dx)/sx,(r.y-dy)/sy),...inCrop(crop,(r.x+dx)/sx,(r.y+dy)/sy)];
    if(endpoints.some(n=>n<0||n>1000))return [];
    return [{endpoints,r,cost:dist+delta*3+(r.depth?0:12)}];
  }).sort((a,b)=>a.cost-b.cost);
  const axes:typeof options=[];
  for(const o of options){
    if(!axes.some(a=>Math.hypot(a.r.x-o.r.x,a.r.y-o.r.y)<5 && Math.abs(Math.sin(a.r.angle-o.r.angle))<.1))axes.push(o);
    if(axes.length===8)break;
  }
  return axes;
}

// Use the image only to identify an axis. Re-measure both ends independently
// from PDF jamb strokes. Never promote an image-only span or a guessed width.
export function checkedAxis(page:Page,crop:Crop,axes:ReturnType<typeof comparisonAxes>,answer:Record<string,unknown>,width:number):PlanFrame|undefined {
  const pts=answer.endpoints;
  if(answer.status!=="supported" || answer.shape!=="straight" || !Array.isArray(pts) ||
     pts.length!==4 || !pts.every(n=>Number.isInteger(n)&&n>=0&&n<=1000))return;
  const sx=page.width*page.scale/6,sy=page.height*page.scale/6;
  const [x,y,u,v]=pts.map((n,i)=>i%2?sy*(crop.top+n*(crop.bottom-crop.top)/1000):sx*(crop.left+n*(crop.right-crop.left)/1000));
  const angle=Math.atan2(v-y,u-x);
  if(Math.abs(Math.hypot(u-x,v-y)-width)>Math.max(10,width*.15))return;
  const options=axes.flatMap(({r},i)=>{
    if(answer.candidate!=null && answer.candidate!==i)return [];
    if(Math.abs(Math.sin(r.angle-angle))>.12 || Math.abs(r.length-width)>2.4 ||
      Math.hypot(r.x-(x+u)/2,r.y-(y+v)/2)>Math.min(18,Math.max(8,width*.15)))return [];
    const frame:PlanFrame={x:r.x/sx,y:r.y/sy,angle:r.angle,spanIn:r.length,suggested:true};
    frame.jambErrorMm=jambErrorMm(page.lines,frame,width,page);
    return planEndsAgree(frame)?[frame]:[];
  });
  if(options.length===1)return options[0];
}


// A curved product can be dimensioned along its arc or across its chord.
// A dimension conflict is a review flag and never changes supplier values.
export function sizeConflict(answer:Record<string,unknown>,task:{widthMm:number;heightMm:number;arcMm?:number}){
  const width=answer.widthMm,height=answer.heightMm;
  const widths=[task.widthMm,task.arcMm].filter((w):w is number=>typeof w==="number"&&w>0);
  return (typeof width==="number" && widths.length>0 && widths.every(w=>Math.abs(width-w)>3)) ||
    (typeof height==="number" && task.heightMm>0 && Math.abs(height-task.heightMm)>3);
}
