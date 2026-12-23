import { expect, it } from "vitest";
import { courtyardLoop, courtyardFromDrawings, currentCourtyard } from "./courtyard";
import type { ProjectOpening } from "./types";

const rail=(x:number,y:number,angle:number)=>({x,y,angle,spanIn:2/.0254,jambErrorMm:2});
const loop=[rail(.5,.4,0),rail(.6,.5,Math.PI/2),rail(.5,.6,Math.PI),rail(.4,.5,Math.PI/2)];

it("joins unordered, reversed rails and rejects open or ambiguous runs",()=>{
  expect(courtyardLoop([loop[2],loop[0],loop[1],loop[3]],10,10)).toHaveLength(8);
  expect(courtyardLoop(loop.slice(1),10,10)).toBeUndefined();
  expect(courtyardLoop([...loop,loop[0]],10,10)).toBeUndefined();
  expect(courtyardLoop([...loop.slice(1),{...loop[0],suggested:true}],10,10)).toBeUndefined();
});

it("invalidates the roof opening when any member changes or is moved manually",()=>{
  const units=loop.map((frame,i)=>({id:String(i),pin_x:frame.x,pin_y:frame.y,
    unit_details:{width:frame.spanIn,height:100,previewFrame:frame}} as ProjectOpening));
  const court=courtyardFromDrawings(units,10,10);
  expect(currentCourtyard(court,units,[])).toBeDefined();
  expect(currentCourtyard(court,units,["1"])).toBeUndefined();
  expect(currentCourtyard(court,units.slice(1),[])).toBeUndefined();
  expect(currentCourtyard(court,[{...units[0],pin_x:.42},...units.slice(1)],[])).toBeUndefined();
  expect(courtyardFromDrawings([{...units[0],unit_details:{}},...units.slice(1)],10,10)).toBeUndefined();
});
