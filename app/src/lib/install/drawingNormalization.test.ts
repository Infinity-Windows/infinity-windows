import { expect, it } from "vitest";
import { markedPlanFloor, markedPlanElevation } from "./markedPlanFloor";
import { printedMarks } from "./printedMarks";
import { parsePreviewOpeningMarks, reviewCounts } from "./planOpeningReview";
import { roughOpening } from "./scheduleCad";

it("recognizes floor titles without treating elevation datums as plans",()=>{
  for (const title of ["Level 3: Floor Plan", "LEVEL 3 – FLOOR PLAN", "Level 3 Floor Plan"]) {
    expect(markedPlanFloor(title)).toBe("Level 3");
  }
  const elevation="Level 3 - floor plan  Elevation - North  Elevation - West";
  expect(markedPlanElevation(elevation)).toBe(true);
  expect(markedPlanFloor(elevation)).toBeNull();
  expect(markedPlanFloor("LEVEL 1 FLOOR PLAN LEVEL 2 FLOOR PLAN")).toBeNull();
  expect(markedPlanFloor("Main Level Dimension Plan")).toBe("Main level");
});

it("splits multiple labels, preserves addenda and rejects embedded notes",()=>{
  expect(parsePreviewOpeningMarks("#12A | #12B")).toEqual(["12A","12B"]);
  expect(parsePreviewOpeningMarks("3 - ADD, 7–A")).toEqual(["3-ADD","7-A"]);
  expect(parsePreviewOpeningMarks("integrate - 3")).toBeNull();
  expect(parsePreviewOpeningMarks("3-9")).toBeNull();
  const runs=["Level 2 - floor plan","11 11","3-ADD","12A / 12B","14"].map((text,i)=>({
    text,x:100*i,y:200,size:i?20:6,width:80,font:String(i),
  }));
  const marks=printedMarks(runs,1,1000,1000);
  expect(marks.map(m=>m.mark)).toEqual(["11","11","3-ADD","12A","12B","14"]);
  expect(marks[0].x).toBeLessThan(marks[1].x);
});

it("only joins tightly grouped runs below one rough opening label",()=>{
  const run=(text:string,x:number,runWidth:number,y=.125)=>({text,x,runWidth,runHeight:.03,y});
  const label=run("Rough Opening",.1,.1,.1);
  const width=run("84",.14,.015);
  const cross=run("×",.158,.007);
  const height=run("102",.169,.024);
  expect(roughOpening([label,height,cross,width])).toEqual({width:84,height:102});
  expect(roughOpening([label,width,run("x 102",.158,.035)])).toEqual({width:84,height:102});
  expect(roughOpening([label,width,cross,{...height,y:.14}])).toBeUndefined();
  expect(roughOpening([label,width,cross,{...height,x:.2}])).toBeUndefined();
  expect(roughOpening([label,width,cross,height,run("70 x 90",.2,.04,.4)])).toBeUndefined();
});

it("reports assigned counts even if the CAD quantity exists only in an image",()=>{
  const drafts=[{key:"a",quantity:null},{key:"b",quantity:2}];
  expect(reviewCounts(["a","b","a"],drafts,"b")).toEqual({
    a:{expected:null,found:2},b:{expected:2,found:0},
  });
});
