import { expect, it } from "vitest";
import * as vision from "../../../../supabase/functions/_shared/cadReviewPrompt.mts";
import { markedPlanFloor, markedPlanElevation } from "./markedPlanFloor";
import { printedMarks } from "./printedMarks";
import { numberedLabel } from "./openingLabel";

it("uses the same strict schema and ordered attachments for every API task",()=>{
  const pairs = [
    [vision.CROSS_INSTRUCTIONS,vision.CROSS_SCHEMA],
    [vision.PLAN_INSTRUCTIONS,vision.PLAN_SCHEMA],
    [vision.SHEET_INSTRUCTIONS,vision.SHEET_SCHEMA],
    [vision.CAD_DEFINITION_INSTRUCTIONS,vision.CAD_DEFINITION_SCHEMA],
    [vision.CAD_REVIEW_INSTRUCTIONS,vision.CAD_REVIEW_SCHEMA],
    [vision.PLACEMENT_INSTRUCTIONS,vision.PLACEMENT_SCHEMA],
    [vision.ELEVATION_INSTRUCTIONS,vision.ELEVATION_SCHEMA],
  ] as const;
  function check(node:Record<string,any>) {
    if(node.properties) {
      expect(node.additionalProperties).toBe(false);
      expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
      Object.values(node.properties).forEach(v=>check(v as Record<string,unknown>));
    }
    if(node.items) check(node.items);
  }
  for(const [prompt,schema] of pairs) {
    const body=vision.visionRequest(prompt,{mark:"B-17"},["first","second"]);
    expect(body.model).toBe("gpt-6.1-terra");
    expect(body.store).toBe(false);
    expect(body.text.format).toMatchObject({type:"json_schema",strict:true,schema});
    expect(body.input[0].content.slice(1)).toEqual(["first","second"].map(image_url=>({type:"input_image",image_url,detail:"high"})));
    check(schema);
  }
});
it("keeps distinct occurrences and rejects invented coordinates, repeats and prose",()=>{
  const a={x:50,y:100,mark:"EXT-#2"};
  expect(vision.cleanPlan({floor:"Level 3",marks:[a,a,{...a,x:80},{...a,y:1001},{...a,x:1.2},{...a,mark:"header 2"}]}))
    .toEqual({floor:"Level 3",marks:[{...a,mark:"EXT-2"},{...a,x:80,mark:"EXT-2"}]});
});
it("keeps qualified marks distinct from bare numbers",()=>{
  const rows=[{itemNumber:"7",printedDesignation:"East Wing EXT-#7",kind:"door",widthMm:2400,heightMm:2100}];
  expect(vision.cleanSheet(vision.cleanSheet({rows})).rows[0]?.itemNumber).toBe("EXT-7");
  // A sheet that also letters its units: the printed number wins over the letter.
  expect(vision.cleanSheet({rows:[{...rows[0],itemNumber:"L",printedDesignation:"Sand Hollow 20 -#9"}]}).rows[0]?.itemNumber).toBe("9");
  expect(numberedLabel("EXT-#7 7")).toEqual(["EXT-7","7"]);
  expect(vision.cleanCadDefinition({itemNumber:"East Wing EXT-#7"}).itemNumber).toBe("EXT-7");
});
it("requires a trusted size for sparse flattened labels on a titled plan",()=>{
  expect(markedPlanFloor("FLOOR PLAN – 3RD")).toBe("Level 3");
  expect(markedPlanFloor("FOURTH FLOOR PLAN")).toBe("Level 4");
  expect(markedPlanElevation("BACK ELEVATION")).toBe(true);
  const run={text:"17",size:20,font:"D",x:300,y:400,width:25};
  const runs=[run,{...run,text:"Fifth floor plan",size:50}];
  expect(printedMarks(runs,2,1200,1000)).toEqual([]);
  expect(printedMarks(runs,2,1200,1000,new Set([200]))).toMatchObject([{mark:"17"}]);
  expect(printedMarks([run],2,1200,1000,new Set([200]))).toEqual([]);
});
