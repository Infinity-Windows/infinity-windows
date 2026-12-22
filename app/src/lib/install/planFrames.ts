import { matchesDrawingWidth } from "./placementTolerance";
import type { PlanSegment } from "./planOutline";

export type FrameTarget = { id:string; x:number; y:number; widthIn:number };
export type PlanFrame = { x:number; y:number; angle:number; spanIn:number; arc?: import("./curvedFrame").ArcSpec & {endDifferenceMm:number}; suggested?: boolean; jambErrorMm?:number };

// Search in physical sheet coordinates, so a diagonal opening has the same
// width test as a horizontal one. A single dimension line is never enough.
export function planFrames(lines:readonly PlanSegment[], targets:FrameTarget[], width:number,height:number,feetPerInch:number) {
  const inch=6/feetPerInch; // 72 points per inch / 12 inches per foot
  const strokes=lines.flatMap(s=>{
    if(s.fill || s.width<.4 || !/^#(?:[0-7][0-9a-f]){3}$/i.test(s.color))return [];
    let dx=(s.x2-s.x1)*width,dy=(s.y2-s.y1)*height;
    const length=Math.hypot(dx,dy);
    if(length<10*inch)return [];
    if(dx<0 || (dx===0 && dy<0)){dx=-dx;dy=-dy;}
    return [{pen:s.width, color:s.color, x:(s.x1+s.x2)*width/2,y:(s.y1+s.y2)*height/2,dx:dx/length,dy:dy/length,length}];
  });
  const result=new Map<string,PlanFrame>();
  const offers=targets.flatMap(t=>{
    const near=strokes.filter(s=>Math.abs(s.length/inch-t.widthIn)<2 &&
      Math.hypot(s.x-t.x*width,s.y-t.y*height)<Math.max(54*inch,t.widthIn*inch*.4));
    const options=[];
    for(const [i,a] of near.entries())for(const b of near.slice(i+1)){
      // A wall stroke and a sash stroke are not opposite sides of one frame.
      if (a.color !== b.color || Math.abs(a.pen-b.pen) > .04) continue;
      const dx=(b.x-a.x)/inch,dy=(b.y-a.y)/inch;
      const depth=Math.abs(dx*a.dy-dy*a.dx);
      if(depth<2 || depth>8 || Math.abs(dx*a.dx+dy*a.dy)>.4 ||
         Math.abs(a.length-b.length)>.35*inch || Math.abs(a.dx*b.dy-a.dy*b.dx)>.005)continue;
      const x=(a.x+b.x)/2,y=(a.y+b.y)/2,spanIn=(a.length+b.length)/(2*inch);
      const along=Math.abs((x-t.x*width)*a.dx+(y-t.y*height)*a.dy)/inch;
      if(along>Math.max(30,t.widthIn*.45))continue;
      const cost=along+Math.hypot(x-t.x*width,y-t.y*height)/inch*.45+10*Math.abs(spanIn-t.widthIn);
      options.push({id:t.id,x,y,cost,pen:a.pen,angle:Math.atan2(a.dy,a.dx),spanIn});
    }
    options.sort((a,b)=>a.cost-b.cost);
    const first = options[0];
    if (!first) return [];
    // Concentric pairs can describe the surrounding wall and the frame.
    // Prefer the heavier pen only inside the same opening.
    const cluster = options.filter(o => Math.hypot(o.x-first.x, o.y-first.y) <= 3*inch &&
      Math.abs(Math.sin(o.angle-first.angle)) < .005);
    if (options.some(o => o.cost-first.cost < 4 && !cluster.includes(o))) return [];
    const best = cluster.sort((a,b) => b.pen-a.pen || a.cost-b.cost)[0];
    return [best];
  });
  for(const a of offers) {
    if(offers.some(b=>a!==b && Math.hypot(b.x-a.x,b.y-a.y)<4*inch))continue;
    result.set(a.id,{x:a.x/width,y:a.y/height,angle:a.angle,spanIn:a.spanIn});
  }
  return result;
}

// Keep the callout centred with enough context for long sliding assemblies.
export function placementCrop(pin: {x:number; y:number}, page: {width:number; height:number; scale:number}, widthIn?:number) {
  const half = Math.max(135, (widthIn ?? 0) * .85) * 6 / page.scale;
  return {
    left: Math.max(0, pin.x-half/page.width), right: Math.min(1, pin.x+half/page.width),
    top: Math.max(0, pin.y-half/page.height), bottom: Math.min(1, pin.y+half/page.height),
  };
}

// Check the predicted CAD ends against perpendicular jamb strokes, which
// were not used to choose the parallel pair. This is a plan-only residual.
export function jambErrorMm(lines: readonly PlanSegment[], frame: PlanFrame, widthIn: number,
  page: {width:number; height:number; scale:number}) {
  if (!(widthIn > 0 && page.scale > 0)) return;
  const ax = Math.cos(frame.angle), ay = Math.sin(frame.angle);
  const sx = page.width * page.scale / 6, sy = page.height * page.scale / 6;
  const ends = lines.flatMap(s => {
    if (s.fill || s.width < .4) return [];
    const dx = (s.x2-s.x1)*sx, dy = (s.y2-s.y1)*sy;
    const depth = Math.hypot(dx,dy);
    if (depth < 2 || depth > 9 || Math.abs(dx*ax+dy*ay) > .05) return [];
    const x = ((s.x1+s.x2)/2-frame.x)*sx, y = ((s.y1+s.y2)/2-frame.y)*sy;
    const along = x*ax+y*ay, normal = x*ay-y*ax;
    if (Math.abs(normal) > .2 || Math.abs(Math.abs(along)-frame.spanIn/2) > 6) return [];
    return [{along, normal, depth, pen:s.width, color:s.color}];
  });
  // Inner and outer stile edges often occur together. Use the widest
  // symmetric pair, without optimising for the CAD width being tested.
  const pairs = ends.flatMap(l => l.along >= 0 ? [] : ends.filter(r =>
    r.along > 0 && Math.abs(r.along+l.along) < .5 && l.color === r.color &&
    Math.abs(l.pen-r.pen) < .04 && Math.abs(l.depth-r.depth) < .1
  ).map(r => [l,r]));
  const pair = pairs.sort(([a,b],[c,d]) => (d.along-c.along)-(b.along-a.along))[0];
  if (!pair) return;
  return 25.4 * Math.max(...pair.map(e => Math.hypot(Math.abs(e.along)-widthIn/2, e.normal)));
}

// Image coordinates are a search hint only. Snap to a unique CAD-sized
// vector axis. Never accept an image span as a physical measurement.
export function suggestedFrame(page: { lines: readonly PlanSegment[]; width:number; height:number; scale:number },
  crop: ReturnType<typeof placementCrop>, answer: Record<string, unknown>, widthIn: number): PlanFrame | undefined {
  const points = answer.endpoints;
  if (answer.shape !== "straight" || !Array.isArray(points) || points.length !== 4 ||
      !points.every(n => Number.isInteger(n) && n >= 0 && n <= 1000) || !(widthIn > 0)) return;
  const sx = page.width*page.scale/6, sy = page.height*page.scale/6;
  const [x,y,u,v] = points.map((n,i) => i%2 ? sy*(crop.top+n*(crop.bottom-crop.top)/1000)
    : sx*(crop.left+n*(crop.right-crop.left)/1000));
  const len = Math.hypot(u-x,v-y);
  if (!len || Math.abs(len-widthIn) > Math.max(3,widthIn*.05)) return;
  const options = page.lines.flatMap(s => {
    if (s.fill || s.width < .4 || !/^#(?:[0-7][0-9a-f]){3}$/i.test(s.color)) return [];
    const dx = (s.x2-s.x1)*sx, dy = (s.y2-s.y1)*sy;
    const spanIn = Math.hypot(dx,dy);
    if (!spanIn || !matchesDrawingWidth(Math.abs(spanIn-widthIn)*25.4) ||
        Math.abs(dx*(v-y)-dy*(u-x)) > .09*len*spanIn) return [];
    const mx = (s.x1+s.x2)*sx/2, my = (s.y1+s.y2)*sy/2;
    if (Math.hypot(mx-(x+u)/2,my-(y+v)/2) > 6) return [];
    return [{mx,my,spanIn,angle:Math.atan2(dy,dx)}];
  });
  const a = options[0];
  if (!a || options.some(b => Math.abs(Math.sin(b.angle-a.angle)) > .005 ||
      Math.abs((b.mx-a.mx)*Math.cos(a.angle)+(b.my-a.my)*Math.sin(a.angle)) > .4 ||
      Math.hypot(b.mx-a.mx,b.my-a.my) > 8)) return;
  const middle = (values:number[]) => (Math.min(...values)+Math.max(...values))/2;
  const frame = { x:middle(options.map(o=>o.mx))/sx, y:middle(options.map(o=>o.my))/sy,
    spanIn:a.spanIn, angle:a.angle, suggested:true };
  return { ...frame, jambErrorMm:jambErrorMm(page.lines,frame,widthIn,page) };
}

// A door drawn open is a CAD-width rectangle with matching ends, just like
// its opening, but it stands across the wall (Majestic 14 and 15). Its swing
// arc joins the two. Return the closed position when only that side meets a
// wall. It is an estimate: the jambs themselves were not measured.
export function closedDoor(page: { lines: readonly PlanSegment[]; width:number; height:number; scale:number },
  frame: PlanFrame): PlanFrame | undefined {
  const sx = page.width*page.scale/6, sy = page.height*page.scale/6, span = frame.spanIn;
  const strokes = page.lines.flatMap(l => {
    const dx = (l.x2-l.x1)*sx, dy = (l.y2-l.y1)*sy, length = Math.hypot(dx,dy);
    return l.fill || length < .2 ? [] : [{ x:(l.x1+l.x2)*sx/2, y:(l.y1+l.y2)*sy/2, dx:dx/length, dy:dy/length, length }];
  });
  // Wall strokes carrying on past the free end, along the same axis.
  const wall = (hx:number, hy:number, ux:number, uy:number) => strokes.some(s => {
    const x = s.x-hx, y = s.y-hy, along = x*ux+y*uy;
    return s.length >= 6 && Math.abs(s.dx*uy-s.dy*ux) < .02 && Math.abs(x*uy-y*ux) < 9 &&
      along-s.length/2 > span-1 && along-s.length/2 < span+8;
  });
  for (const end of [-1,1]) {
    // From the hinge towards the free end of the drawn panel.
    const ux = -end*Math.cos(frame.angle), uy = -end*Math.sin(frame.angle);
    const hx = frame.x*sx-ux*span/2, hy = frame.y*sy-uy*span/2;
    for (const side of [-1,1]) {
      const vx = -uy*side, vy = ux*side;
      let swept = 0;
      for (const s of strokes) {
        const x = s.x-hx, y = s.y-hy, r = Math.hypot(x,y);
        if (s.length > 14 || Math.abs(r-span) > 2.5 || Math.abs(x*s.dx+y*s.dy) > .12*r ||
            x*ux+y*uy < .05*r || x*vx+y*vy < .05*r) continue;
        swept += s.length;
      }
      if (swept < span*Math.PI/2*.5 || wall(hx,hy,ux,uy) || !wall(hx,hy,vx,vy)) continue;
      return { x:(hx+vx*span/2)/sx, y:(hy+vy*span/2)/sy, angle:Math.atan2(vy,vx), spanIn:span, suggested:true };
    }
  }
}
