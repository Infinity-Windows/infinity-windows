import { expect, it } from "vitest";
import type { ProjectOpening } from "./types";
import { checkedFrames, currentMeasurement, matchesDrawingWidth, planEndsAgree, withinPlacementLimit } from "./placementTolerance";

it("compares unrounded millimetres and requires actual evidence", () => {
  expect(withinPlacementLimit(0)).toBe(true);
  expect(withinPlacementLimit(19.999)).toBe(true);
  expect(withinPlacementLimit(20)).toBe(true);
  expect(withinPlacementLimit(30)).toBe(true);
  expect(matchesDrawingWidth(19.99)).toBe(true);
  expect(matchesDrawingWidth(20)).toBe(false);
  expect(matchesDrawingWidth(29)).toBe(false);
  for (const n of [30.001, null, undefined, NaN, -1, Infinity]) expect(withinPlacementLimit(n)).toBe(false);
});

it("checks arc ends separately from straight jambs", () => {
  const frame = {x:.4,y:.3,angle:1,spanIn:44};
  expect(planEndsAgree(frame)).toBe(false);
  expect(planEndsAgree({...frame,jambErrorMm:19})).toBe(true);
  const arc = {innerMm:700,radiusMm:780,sweep:1.6,arcMm:1248,chordMm:1119,endDifferenceMm:31};
  expect(planEndsAgree({...frame,jambErrorMm:1,arc})).toBe(false);
  expect(planEndsAgree({...frame,arc:{...arc,endDifferenceMm:30}})).toBe(true);
});

it("keeps measured placements only while the saved pin and dimensions agree",()=>{
  const frame={x:.5,y:.4,angle:0,spanIn:44,jambErrorMm:14};
  const projection={title:"Front",edgeMm:24,centerMm:10,sillIn:28};
  const o={id:"unit",pin_x:.512,pin_y:.4,page_number:2,
    unit_details:{width:44,height:60,previewFrame:frame,previewProjection:projection}} as ProjectOpening;
  const saved=checkedFrames([o],2);
  expect(currentMeasurement(o,saved)?.projection).toEqual(projection);
  expect(currentMeasurement({...o,pin_x:.513},saved)).toBeUndefined();
  expect(currentMeasurement({...o,unit_details:{...o.unit_details,width:45}},saved)).toBeUndefined();
  expect(checkedFrames([o],1)).toEqual({});
  projection.centerMm = 10.000000000004;
  expect(checkedFrames([o],2).unit.projection?.centerMm).toBe(10);
  projection.edgeMm=30.000000001;
  expect(checkedFrames([o],2).unit.projection).toBeUndefined();
  frame.jambErrorMm=32;
  expect(checkedFrames([o],2)).toEqual({});
});
