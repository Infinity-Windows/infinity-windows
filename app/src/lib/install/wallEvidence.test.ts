import { expect, it } from "vitest";
import { fitWallEvidence, pairedWallBox } from "./wallEvidence";

const ring=[{x:.1,y:.1},{x:.9,y:.1},{x:.9,y:.9},{x:.1,y:.9}];
it("accepts a sparse hall only with four measured pairs of wall faces",()=>{
  const lines=[.1,.11,.89,.9].flatMap(n=>[
    {x1:n,y1:.1,x2:n,y2:.9},{x1:.1,y1:n,x2:.9,y2:n},
  ]).map(s=>({...s,width:.6,color:"#333333",fill:false}));
  const guide=ring.map(p=>[p.x+.005,p.y+.005]);
  const trace=[...ring.slice(0,2),{x:.98,y:.5},...ring.slice(2)];
  const measured=pairedWallBox(trace,lines,12,10,guide);
  expect(measured).toHaveLength(4);
  measured.forEach((p,i)=>{
    expect(p.x).toBeCloseTo(ring[i].x,8);
    expect(p.y).toBeCloseTo(ring[i].y,8);
  });
  expect(pairedWallBox(trace,lines.slice(1),12,10,guide)).toBe(trace);
  expect(pairedWallBox(trace,lines,12,10,guide.slice(1))).toBe(trace);
});
const frames=[.25,.45,.65].map(x=>({x,y:.13,angle:0,spanIn:30,jambErrorMm:2}));
it("uses separated measured openings across a recess without filling it",()=>{
  const boundary=[ring[0],{x:.35,y:.1},{x:.35,y:.2},{x:.65,y:.2},{x:.65,y:.1},...ring.slice(1)];
  const left={...frames[0],y:.107},right={...left,x:.75};
  const fit=fitWallEvidence(boundary,[left,right,{...frames[1],y:.9}],10,10);
  expect(fit[0].y).toBeCloseTo(.107,6);
  expect(fit[4].y).toBeCloseTo(.107,6);
  expect(fit[2].y).toBeCloseTo(.2,6);
});
it("retains a small measured row correction on a floor with many unrelated windows",()=>{
  const row=frames.slice(0,2).map(f=>({...f,y:.108}));
  const others=Array.from({length:10},(_,i)=>({...frames[0],x:.14+i*.08,y:.9}));
  const fitted=fitWallEvidence(ring,[...row,...others],10,10);
  expect(fitted[0].y).toBeCloseTo(.108,6);
  expect(fitted[2].y).toBeCloseTo(.9,6);
});
it("only shifts a distant parallel wall for a widely supported row",()=>{
  const row=frames.map((f,i)=>({...f,x:.2+i*.3,y:.156}));
  expect(fitWallEvidence(ring,row,10,10)[0].y).toBeCloseTo(.156);
  expect(fitWallEvidence(ring,row.map(f=>({...f,x:f.x*.4+.2})),10,10)).toBe(ring);
  expect(fitWallEvidence(ring,row.map(f=>({...f,y:.18})),10,10)).toBe(ring);
});

it("ranks guides independently of response and opening order",()=>{
  const evidence=[...frames,...frames.map(f=>({...f,x:.87,y:f.x,angle:Math.PI/2}))];
  const a=[[.1,.13],[.87,.13],[.87,.9],[.1,.9]];
  const b=[[.1,.131],[.871,.131],[.871,.9],[.1,.9]];
  expect(fitWallEvidence(ring,evidence,10,10,[b,a])).toEqual(
    fitWallEvidence(ring,evidence.reverse(),10,10,[a,b]));
});
it("recovers the measured line without altering the input or relying on an AI answer",()=>{
  const fit=fitWallEvidence(ring,frames,10,10);
  expect(fit[0].y).toBeCloseTo(.13);
  expect(fit[1].y).toBeCloseTo(.13);
  expect(ring[0].y).toBe(.1);
  expect(fitWallEvidence(ring,frames.map(f=>({...f,suggested:true})),10,10)).toBe(ring);
});

it("rejects invalid or unsupported perimeters and accepts supported changes",()=>{
  const evidence=[...frames,...frames.map(f=>({...f,x:.87,y:f.x,angle:Math.PI/2}))];
  const fit=(guess:unknown)=>fitWallEvidence(ring,evidence,10,10,[guess]);
  const expected=fit(null);
  for(const input of [[],[[0,0],[1,1],[NaN,1]],[[.1,.1],[.9,.9],[.1,.9],[.9,.1]],[[0,0],[1,0],[1,1],[0,1]]])
    expect(fit(input)).toEqual(expected);
  const guide=[[.1,.13],[.87,.13],[.87,.9],[.1,.9]];
  expect(fit(guide)[1].x).toBeCloseTo(.87,8);
  expect(fit(guide)[1].y).toBeCloseTo(.13,8);
});

it("requires wall strokes at both corners of a large extension", () => {
  const row = frames.map(f => ({ ...f, y: .11 }));
  const left = frames.map(f => ({ ...f, x: .1, y: f.x, angle: Math.PI / 2 }));
  const guide = [[.1,.11],[.96,.11],[.96,.9],[.1,.9]];
  const line = (y:number) => ({ x1:.87, x2:.96, y1:y, y2:y, width:1, color:"#111111", fill:false });
  const fit = (lines: ReturnType<typeof line>[]) =>
    fitWallEvidence(ring,[...row,...left],40,30,[guide],lines);
  expect(fit([])[1].x).toBe(.9);
  expect(fit([line(.11)])[1].x).toBe(.9);
  expect(fit([line(.11),line(.9)])[1].x).toBeCloseTo(.96);
});

it("does not trade a fitted wall for a lower average error", () => {
  const top = frames.map(f => ({ ...f, y: .13 }));
  const right = [{ ...frames[0], x: .9, y: .25, angle: Math.PI/2 }];
  const bottom = frames.slice(1).map(f => ({...f, y:.9}));
  // Moving the top helps three windows but the angled return loses a good fit.
  const guide = [[.1,.13],[.88,.13],[.9,.9],[.1,.9]];
  const local = fitWallEvidence(ring,[...top,...right,...bottom],10,10);
  expect(fitWallEvidence(ring,[...top,...right,...bottom],10,10,[guide])).toEqual(local);
});
