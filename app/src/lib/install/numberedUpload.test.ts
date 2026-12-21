import { describe, expect, it } from "vitest";
import { printedMarks } from "./printedMarks";
import { planFrames, jambErrorMm, suggestedFrame } from "./planFrames";
import { reviewSize } from "./reviewPanels";
import { matchPlanOpening } from "./matchCadPlanOpening";
import { scheduleDrafts } from "./scheduleCad";
import type { CadUnitDraft } from "./cadUnitPreview";

const draft: CadUnitDraft = {
  label: "#12", key: "cell", itemNumber: "12", numberedTable: true, sheet: 2,
  widthMm: null, heightMm: 2000, kind: "window", configuration: "", material: "",
  quantity: null, dimensions: [900, 2000, 1900], roughWidthIn: 36,
  crop: { left: 0, top: 0, right: 1, bottom: 1 },
};

describe("numbered drawing imports", () => {
  it("keeps repeated flattened callouts and rejects ordinary dimension text", () => {
    const runs = ["12", "12", "41A", "7", "MAIN LEVEL PLAN"].map((text, i) =>
      ({ text, x: i * 50, y: 100, size: i === 4 ? 5 : 20, width: 20, font: String(i) }));
    expect(printedMarks(runs, 2, 1000, 1000).map(m => m.mark)).toEqual(["12", "12", "41A", "7"]);
    expect(printedMarks(runs.map(r => ({ ...r, font: "1" })), 2, 1000, 1000)).toEqual([]);
    expect(printedMarks(runs.slice(0, 4), 2, 1000, 1000)).toEqual([]);
  });
  it("requires one exact CAD number and keeps unmatched numbers separate", () => {
    const match = (mark: string, rows = [draft]) => matchPlanOpening({ x: 0, y: 0 }, [], rows, mark);
    expect(match("12")?.draft).toBe(draft);
    expect(match("12A")).toBeNull();
    expect(match("12", [draft, draft])).toBeNull();
    expect(scheduleDrafts(1, [{ text: "Rough Opening", x: .2, y: .2 }], [], 1)).toEqual([]);
  });
  it("holds arcs, rough-opening conflicts and unsupported AI dimensions for review", () => {
    expect(reviewSize(draft, { widthMm: 900 }).patch).toEqual({ widthMm: 900 });
    expect(reviewSize({ ...draft, curved: true }, { widthMm: 900 }).patch).toBeUndefined();
    expect(reviewSize(draft, { widthMm: 1900 }).patch).toBeUndefined();
    expect(reviewSize(draft, { widthMm: 901 }).patch).toBeUndefined();
    expect(reviewSize(draft, { widthMm: 900, itemNumber: "13" }).patch).toBeUndefined();
  });
  it("keeps conflicting panel totals out of approved dimensions", () => {
    const proposal = {widthMm:1900,heightMm:2000,panelWidthsMm:[900,1000]};
    expect(reviewSize(draft,proposal).conflictingSize).toBeUndefined();
    const checked = reviewSize({...draft,dimensions:[...draft.dimensions,1000]},proposal);
    expect(checked.conflictingSize).toEqual({widthMm:1900,heightMm:2000});
    expect(checked.patch).toBeUndefined();
  });
  it("measures angled parallel spans in sheet units and refuses double assignments", () => {
    const lines = [0, 5].map(d => ({
      x1: (30 - .8*d)/200, y1: (10 + .6*d)/100, x2: (60 - .8*d)/200, y2: (50 + .6*d)/100,
      color: "#000000", width: 1, fill: false,
    }));
    const t = { id: "a", x: .22, y: .35, widthIn: 50 };
    const frame = planFrames(lines, [t], 200, 100, 6).get("a");
    expect(frame?.angle).toBeCloseTo(Math.atan2(40, 30));
    expect(frame?.x).toBeCloseTo(43/200);
    expect(planFrames(lines, [t, { ...t, id: "b" }], 200, 100, 6).size).toBe(0);
    expect(planFrames(lines.slice(1), [t], 200, 100, 6).size).toBe(0);
  });
});

it("reads panel evidence inside one schedule cell without borrowing footer or finish text", () => {
  const segment = (x: number, y: number, dy = 0) => ({
    x1:x, y1:y, x2:x-.001, y2:y+dy, fill:false, width:1, color:"#000",
  });
  const cell = [segment(.173,.384,.005),segment(.174,.384,.005),segment(.175,.386),segment(.175,.387),segment(.175,.389)];
  const read = (...labels: string[]) => scheduleDrafts(1,
    ["Strata Windows & Doors", "Rough Opening", "36 x 24", "901(35", "596(23", "Color: Aluminum",
      ...labels].map((text,i) => ({text,x:.25,y:text==="F" ? .37 : .1+i*.01})), cell, 1)[0];
  expect(read("F")).toMatchObject({ configuration: "", material: "" });
  expect(read("Fixed")).toMatchObject({ configuration: "Fixed", material: "" });
  expect(read("Awning Glass Window", "Frame material: Vinyl"))
    .toMatchObject({ configuration: "Awning", material: "Vinyl" });
  expect(read("Casement Glass Window","Awning Glass Window").configuration).toBe("");
});

describe("placement evidence", () => {
  const stroke = (x1:number,y1:number,x2:number,y2:number,color="#000000",width=.86) =>
    ({x1,y1,x2,y2,color,width,fill:false});
  const lines = [
    stroke(.25,.46,.75,.46,"#646464",.58), stroke(.25,.54,.75,.54,"#646464",.58),
    stroke(.25,.48,.75,.48), stroke(.25,.52,.75,.52),
    stroke(.25,.48,.25,.52), stroke(.75,.48,.75,.52),
  ];
  const page = { lines, width:100, height:100, scale:6 };
  const target = {id:"a",x:.5,y:.25,widthIn:50};
  const crop = {left:0,top:0,right:1,bottom:1};
  const hint = {shape:"straight",endpoints:[245,494,749,497]};
  it("keeps like pens together and checks CAD ends with separate perpendicular strokes", () => {
    const frame = planFrames(lines,[target],100,100,6).get("a")!;
    expect(frame.y).toBeCloseTo(.5);
    expect(jambErrorMm(lines,frame,49,page)).toBeCloseTo(12.7);
    expect(jambErrorMm(lines,frame,47,page)).toBeCloseTo(38.1);
    expect(jambErrorMm(lines.slice(0,-1),frame,50,page)).toBeUndefined();
    expect(planFrames([lines[0],lines[3]],[target],100,100,6).size).toBe(0);
  });
  it("uses image data only to select a measured axis and rejects unsupported hints", () => {
    expect(suggestedFrame(page,crop,hint,50)?.spanIn).toBeCloseTo(50);
    expect(suggestedFrame(page,crop,{...hint,shape:"curved"},50)).toBeUndefined();
    expect(suggestedFrame(page,crop,hint,48)).toBeUndefined();
    expect(suggestedFrame({...page,lines:[]},crop,hint,50)).toBeUndefined();
    expect(suggestedFrame(page,crop,{...hint,endpoints:[0,0,1001,0]},50)).toBeUndefined();
  });
});
