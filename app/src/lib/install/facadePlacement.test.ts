import { describe, expect, it } from "vitest";
import { arcRuns, arcSpec, matchArc } from "./curvedFrame";
import { register, wallAxis } from "./namedFacades";

describe("curved assemblies",()=>{
  const spec=arcSpec(["R600","R700","90°","1100","990"])!;
  const page={width:300,height:300,scale:6};
  it("distinguishes arc length from the chord and rejects inconsistent chains",()=>{
    expect(spec.chordMm).toBe(990);
    expect(spec.arcMm).toBe(1100);
    expect(arcSpec(["R600","R700","90°","1100","1010"])).toBeUndefined();
  });
  it("fits a plotted arc, rejects multiple centres and retains the true radius",()=>{
    const points=Array.from({length:17},(_,i)=>{
      const angle=(i-8)*Math.PI/32;
      return {x:.5+700/25.4*Math.cos(angle)/300,y:.5+700/25.4*Math.sin(angle)/300};
    });
    const lines=points.slice(1).map((p,i)=>({x1:points[i].x,y1:points[i].y,x2:p.x,y2:p.y,fill:false,width:.7,color:"#000000"}));
    const arcs=arcRuns(lines,page);
    const pin={x:.6,y:.5};
    const f=matchArc(arcs,spec,pin,page);
    expect(f?.x).toBeCloseTo(.5);
    expect(f?.arc?.endDifferenceMm).toBeCloseTo(0);
    expect(matchArc([...arcs,{...arcs[0],center:{x:170,y:150}}],spec,pin,page)).toBeUndefined();
  });
});
describe("elevation projection",()=>{
  it("fits an oblique view without using the held-out mark or adjusting the printed scale",()=>{
    const a=2.4;
    const pairs=[[50,110],[120,200],[340,190],[490,360],[560,140],[620,330]].map(([px,py],i)=>({
      id:String(i),px,py,tag:{x:500+px*Math.cos(a)+py*Math.sin(a),y:0,mark:String(i)},
      width:20,height:30,angle:0,datum:30,
    }));
    const fit=register(pairs.slice(1))!;
    expect(fit.origin).toBeCloseTo(500);
    expect(Math.cos(fit.angle-a)).toBeCloseTo(1);
    expect(register(pairs.slice(0,3))).toBeUndefined();
    expect(register(pairs.map(p=>({...p,tag:pairs[0].tag})))).toBeUndefined();
  });
});
it("uses parallel peers on the same level without forcing an ambiguous direction",()=>{
  const best=[10,120,300,440].map((px,i)=>({id:String(i),px,py:20+i,
    tag:{x:px+10,y:0,mark:String(i)},width:40,height:50,angle:i===3?.6:0,datum:80}));
  const fit={best,angle:.005,origin:9};
  const axis=wallAxis(fit,80);
  expect(axis.angle).toBeCloseTo(0);
  expect(axis.origin).toBeCloseTo(10);
  expect(wallAxis(fit,90)).toBe(fit);
  best[0].tag.x+=3;
  expect(wallAxis(fit,80)).toBe(fit);
});
