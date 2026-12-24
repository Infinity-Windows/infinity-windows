import { beforeEach,expect,it,vi } from "vitest";
import { buildJobMap } from "./jobMapBuild";

const calls=vi.hoisted(()=>({
  geometry:vi.fn(async (_pdf: unknown, _pins: unknown, stage: string) => ({
    views: { named: stage === "outline" ? [] : [{}], views: [] },
  })),
  pin:vi.fn(),outline:vi.fn(),assemble:vi.fn(),review:vi.fn(),saved:vi.fn(),write:vi.fn(),destroy:vi.fn(),
}));
vi.mock("./api",()=>({
  listPlansets:async()=>[{id:"pdf",kind:"building"}],plansetIsViewable:()=>true,
  downloadPlanset:async()=>new ArrayBuffer(1),listPlanOutlines:calls.saved,savePlanOutline:calls.write,
  listOpenings:async()=>[
    {id:"legacy",opening_code:"5-1",pin_x:null,pin_y:null,unit_details:{width:42,height:36,basis:"unit"}},
    {id:"manual",opening_code:"6-1",planset_id:"pdf",page_number:1,pin_x:.8,pin_y:.8},
    {id:"prior",opening_code:"7-1",planset_id:"pdf",page_number:1,pin_x:.3,pin_y:.4},
  ],
}));
vi.mock("./pdf",()=>({
  loadPdfTask:()=>({promise:Promise.resolve({}),destroy:calls.destroy}),
  extractDrawingPages:async()=>[{pageNumber:1,text:"First floor plan",floor:"1"}],
  extractPlanMarkCallouts:async()=>[5,6,7].map((mark,i)=>({mark:String(mark),pageNumber:1,x:.1+i*.1,y:.4})),
}));
vi.mock("./unitImportMap",()=>({pinImportedUnit:calls.pin,outlineImportSheets:calls.outline}));
vi.mock("../../pages/install/automaticModel",()=>({
  drawingGeometry:calls.geometry,assembleModel:calls.assemble,
}));
vi.mock("../../pages/install/planReview",()=>({reviewPlan:calls.review}));
beforeEach(()=>{
  vi.clearAllMocks();
  calls.saved.mockResolvedValue([]);
  calls.pin.mockResolvedValue(undefined);
  calls.outline.mockResolvedValue([]);
  calls.assemble.mockReturnValue({floors:[{outline:{page_number:1}}]});
});
it("places only the unpinned existing unit without tracing or requesting review",async()=>{
  calls.saved.mockResolvedValue([{id:"floor",planset_id:"pdf",page_number:1,features:{fitview:{inside:[]}}}]);
  expect(await buildJobMap("job","place")).toMatchObject({placed:1,alreadyPlaced:2});
  expect(calls.pin).toHaveBeenCalledExactlyOnceWith("legacy","pdf",expect.objectContaining({mark:"5"}));
  // It may read the floors, to turn units standing inside. With none inside it writes nothing.
  expect(calls.write).not.toHaveBeenCalled();
  expect(calls.outline).not.toHaveBeenCalled();
  expect(calls.review).not.toHaveBeenCalled();
});
it("reads legacy dimensions for walls without writing pins or fitting elevations",async()=>{
  expect(await buildJobMap("job","outline")).toMatchObject({placed:0,outlined:[1]});
  expect(calls.pin).not.toHaveBeenCalled();
  expect(calls.assemble).toHaveBeenCalledTimes(1);
  const [geometry,pins,units]=calls.assemble.mock.calls[0];
  expect(calls.geometry).toHaveBeenCalledExactlyOnceWith(expect.anything(), pins, "outline");
  expect(geometry.views.named).toEqual([]);
  expect(pins.map((p:{key:string})=>p.key)).toEqual(["legacy","anchor-1","prior"]);
  expect(pins[1]).toMatchObject({ x: .2, y: .4 }); // Printed mark, never the moved pin.
  expect(units.map((u:{key:string})=>u.key)).toEqual(["legacy","prior"]);
  expect(units[0].details.width).toBe(42);
});
it("keeps existing traces and skips paid review when no floor needs walls",async()=>{
  calls.saved.mockResolvedValue([{page_number:1}]);
  expect(await buildJobMap("job","outline")).toMatchObject({outlined:[]});
  expect(calls.pin).not.toHaveBeenCalled();
  expect(calls.outline.mock.calls[0][3].size).toBe(0);
  expect(calls.review).not.toHaveBeenCalled();
});
it("runs the normal geometry pass even without new-import metadata",async()=>{
  expect(await buildJobMap("job")).toMatchObject({placed:1,outlined:[1]});
  expect(calls.assemble.mock.calls[0][0].views.named).toHaveLength(1);
  expect(calls.destroy).toHaveBeenCalledTimes(1);
});
