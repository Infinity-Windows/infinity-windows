import { expect, it } from "vitest";
import { frameSize, productBlocks, supplierMarks } from "./supplierCad";
import { cleanSheet } from "../../../../supabase/functions/_shared/cadReviewPrompt.mts";
import { prominentFloor, elevationTitle } from "./markedPlanFloor";
import { detailSheets, sheetDetails, readCadPack } from "./cadPack";
import { matchPlanOpening } from "./matchCadPlanOpening";
import type { PDFDocumentProxy } from "pdfjs-dist";

function product(mark:string, y:number) {
  return ["Position: "+mark,"Quantity: 1","System Type: Window","Type: Fixed","Rough Opening: 1100 x 1500 mm",
    "Frame Size: 1050 x 1450 mm","Panel Size: 500 x 1400 mm"].map((text,i)=>({text,x:.1,y:y+i*.02}));
}
const rows=productBlocks(1,[...product("8",.1),...product("9",.5)]).map(d=>({...d,sourceName:"Newco drawings.pdf"}));
it("reads multiple product blocks independently of text extraction order",()=>{
  const list=productBlocks(1,[...product("8",.1),...product("9",.5)].reverse());
  expect(list.map(d=>[d.itemNumber,d.kind,d.widthMm,d.heightMm])).toEqual([["8","window",1050,1450],["9","window",1050,1450]]);
  expect(list[0].roughWidthIn).toBeCloseTo(1100/25.4);
});
it("distinguishes inches from millimetres and rejects ambiguous sizes",()=>{
  expect(frameSize("36 1/2 W x 72 H")?.width).toBeCloseTo(927.1);
  expect(frameSize("1200 × 2100 mm")?.width).toBe(1200);
  for (const size of ["36 x 72", '36" x 700 mm', "12 1/0 W x 30 H","36 x ?"]) expect(frameSize(size)).toBeUndefined();
});
it("separates complete supplier groups without guessing on one mark or competing prefixes",()=>{
  const other=rows.map(d=>({...d,key:"other"+d.key,sourceName:"Western.pdf"}));
  const all=[...rows,...other];
  const marks=["N-8","N-9","8","9"];
  const mapped=supplierMarks(all,marks);
  expect(matchPlanOpening({x:0,y:0},[],mapped,"N-8")?.draft.sourceName).toBe("Newco drawings.pdf");
  expect(matchPlanOpening({x:0,y:0},[],mapped,"8")?.draft.sourceName).toBe("Western.pdf");
  expect(supplierMarks(all,["N-8"])).toEqual(all);
  expect(supplierMarks(all,[...marks,"N-8"])).toEqual(all);
  const conflict=all.map(d=>({...d,sourceName:d.sourceName==="Western.pdf"?"Norton.pdf":d.sourceName}));
  expect(supplierMarks(conflict,marks)).toEqual(conflict);
});
it("preserves tag matching alongside numbered schedules and rejects number collisions",()=>{
  const tag={...rows[0],numberedTable:false,label:"A",itemNumber:"3",key:"tag"};
  const labels=[{x:0,y:0,text:"A"}];
  expect(matchPlanOpening({x:0,y:0},labels,[tag,...rows],"3")?.draft).toEqual(tag);
  expect(matchPlanOpening({x:0,y:0},labels,[{...tag,itemNumber:"8"},...rows],"8")).toBeNull();
});
it("resolves conflicting schedule references only with a dominant floor title",()=>{
  const runs=[{text:"Level 0 - Floor Plan",size:22},{text:"Level 1 - Floor Plan",size:10}];
  const text=runs.map(r=>r.text).join(" ");
  expect(prominentFloor(text,runs)).toBe("Level 0");
  expect(prominentFloor(text,runs.map(r=>({...r,size:20})))).toBeNull();
  expect(prominentFloor(text+" Exterior Elevations ELEVATION - REAR 3",runs)).toBeNull();
  expect(elevationTitle("Elevation - Rear 3")).toBe("REAR ELEVATION 3");
  expect(elevationTitle("Elevation material legend")).toBeNull();
});
const row={itemNumber:"A-7",widthMm:920,heightMm:1800,kind:"door",quantity:2};
it("rejects repeated, missing and out-of-range AI readings",()=>{
  expect(cleanSheet({rows:[row,row]}).rows).toEqual([]);
  expect(cleanSheet({rows:[{...row,widthMm:0},{...row,itemNumber:null},{...row,kind:"hinge"}]}).rows).toEqual([]);
  expect(cleanSheet({rows:[row]}).rows).toHaveLength(1);
});
function fakePdf(name:string) {
  return {numPages:1,getPage:async()=>({name,getViewport:()=>({width:600,height:800}),getTextContent:async()=>({items:[]})})} as unknown as PDFDocumentProxy;
}
it("routes unrecognized scans through discovery and preserves original page links",async()=>{
  const sources=["Alpha","Beta"].map(name=>({name,url:name,pdf:fakePdf(name)}));
  const pack=await readCadPack(sources,async pdf=>({rows:[{...row,itemNumber:pdf===sources[0].pdf?"8":"9"}]}),()=>false);
  expect(pack?.drafts.map(d=>[d.itemNumber,d.sheet,d.sourceSheet])).toEqual([["8",1,1],["9",2,1]]);
  expect(pack?.sourceUrl(2)).toBe("Beta#page=1");
  expect(await pack?.pdf.getPage(2)).toMatchObject({name:"Beta"});
});
it("keeps known results and reports unavailable AI without inventing definitions",async()=>{
  const pack=await readCadPack([{name:"scan",url:"a",pdf:fakePdf("a")}],async()=>null,()=>false);
  expect(pack?.warnings.length).toBeGreaterThan(0);
  expect(pack?.drafts).toEqual([]);
});

it("keeps the shared number prefix for unlabelled room cells and falls back on a partial sheet",async()=>{
  const items=[["Office",10,10],["920(36",20,20],["Kitchen",52,10],["920(36",65,20]]
    .map(([str,x,y])=>({str,transform:[0,0,0,0,x,y],width:3,height:1}));
  const pdf={numPages:1,getPage:async()=>({
    getViewport:()=>({width:100,height:100,convertToViewportPoint:(x:number,y:number)=>[x,y]}),
    getTextContent:async()=>({items})
  })} as unknown as PDFDocumentProxy;
  const read=(rows:unknown[])=>readCadPack([{pdf,name:"rooms",url:"x"}],async()=>({rows}),()=>false);
  expect((await read([row,{...row,itemNumber:"A-8"}]))?.drafts.map(d=>d.itemNumber)).toEqual(["A-7","A-8"]);
  expect((await read([row]))?.drafts.map(d=>d.room)).toEqual(["Office","Kitchen"]);
});

it("separates a generic product type from operation and frame material", () => {
  const named = product("8", .1);
  const lines = ["Style: Thermal Break Aluminum Fixed Window", "Hardware: Steel", "Color: Bronze"];
  const [first, second] = productBlocks(1, [...named, ...lines.map((text,i) => ({ text, x: .1, y: .26 + i*.02 })),
    ...product("9", .5)]);
  expect(first).toMatchObject({ configuration: "Fixed", material: "Aluminum" });
  expect(second).toMatchObject({ configuration: "Fixed", material: "" });
});

it("shares a page review, honours the remaining allowance and only fills corroborated blanks", () => {
  const [first, second] = rows;
  const group = detailSheets([...rows, { ...first, sheet: 2 }], 1);
  expect(group).toEqual([rows]);
  expect(detailSheets(rows, 0)).toEqual([]);
  const result = { itemNumber: "8", kind: "window", widthMm: 1050, heightMm: 1450,
    material: "Thermal break aluminium", configuration: "Casement" };
  const read = (...products: unknown[]) => sheetDetails(group[0], { rows: products });
  expect(read(result)).toEqual({ [first.key]: { material: "Aluminum" } });
  expect(read(result, result)).toEqual({});
  expect(read({ ...result, itemNumber: "EXT-8" })).toEqual({});
  expect(read({ ...result, widthMm: 1060 })).toEqual({});
  expect(read({ ...result, kind: "door" })).toEqual({});
  expect(sheetDetails([first, { ...second, itemNumber: "8" }], { rows: [result] })).toEqual({});
  expect(sheetDetails([{ ...first, configuration: "", material: "Wood" }], { rows: [result] }))
    .toEqual({ [first.key]: { configuration: "Casement" } });
});

it("accepts a verified arc length for metadata without replacing the chord", () => {
  const arc = { radiusMm: 1000, innerMm: 920, sweep: Math.PI / 2, chordMm: 1414, arcMm: 1571 };
  const item = { ...rows[0], configuration: "", arc, widthMm: arc.chordMm };
  const answer = { itemNumber: item.itemNumber, kind: "window", heightMm: item.heightMm,
    widthMm: arc.arcMm, configuration: "Curved fixed", material: "Wood" };
  const read = (draft = item, widthMm = arc.arcMm) =>
    sheetDetails([draft], {rows:[{...answer, widthMm}]});
  expect(read()).toEqual({[item.key]: {configuration:"Curved fixed", material:"Wood"}});
  expect(read({...item, widthMm: 1400})).toEqual({});
  expect(read({...item, heightMm: 1000})).toEqual({});
  expect(read(item, 1575)).toEqual({});
  expect(sheetDetails([rows[0]], {rows:[answer]})).toEqual({});
});

it("keeps a batch available for numbered products after discovery and exposes extra sheets", async () => {
  const pack = await readCadPack([{name:"scan",url:"a",pdf:fakePdf("a")}], async()=>null, ()=>false);
  const many = Array.from({length:30}, (_,i) => ({...rows[0],sheet:i+1}));
  const limit = pack!.detailLimit;
  expect(limit).toBe(23);
  expect(detailSheets(many,limit)).toHaveLength(limit);
  expect(detailSheets(many,Infinity).slice(limit).flat().map(x=>x.sheet)).toEqual([24,25,26,27,28,29,30]);
});
