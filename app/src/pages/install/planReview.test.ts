import { expect, it, vi } from "vitest";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { planAnswer, planRequest } from "../../../../supabase/functions/_shared/planReview.mts";
import { reviewPlan } from "./planReview";
import { askCadAi } from "./aiCadReview";

vi.mock("./aiCadReview",()=>({askCadAi:vi.fn()}));
vi.mock("../../lib/install/pdf",()=>({renderPageCanvas:async()=>({toDataURL:()=>"data:image/jpeg;base64,AAAA"})}));
const floor={page:1,perimeter:[[0,0],[0,1],[1,1]]};
it("limits Astra to perimeters on submitted sheets and drops ambiguous pages",()=>{
  const packet=planRequest(["data:image/jpeg;base64,AAAA"]);
  expect(packet).toMatchObject({store:false,max_output_tokens:8000,model:"gpt-6.3-astra"});
  expect(planAnswer({floors:[{...floor,units:["bad"]}]},1)).toEqual([floor]);
  expect(planAnswer({floors:[floor,{...floor}]},2)).toEqual([]);
  expect(planAnswer({floors:[{...floor,page:3}]},2)).toEqual([]);
  expect(planAnswer({floors:[{...floor,perimeter:[[0,0],[1,1],[-1,1]]}]},1)).toEqual([]);
});
it("shares one review between preview and submit and maps packet indexes back to page numbers",async()=>{
  const pdf={numPages:8,getData:async()=>new Uint8Array([1,2,3])} as unknown as PDFDocumentProxy;
  vi.mocked(askCadAi).mockResolvedValueOnce({floors:[floor]});
  const [a,b]=await Promise.all([reviewPlan(pdf,"job",[5,3]),reviewPlan(pdf,"job",[3,5])]);
  expect(askCadAi).toHaveBeenCalledTimes(1);
  expect(a).toBe(b);
  expect(a.get(3)).toEqual([floor.perimeter]);
  vi.mocked(askCadAi).mockRejectedValueOnce(Error("offline"));
  expect((await reviewPlan(pdf,"other",[3])).size).toBe(0);
});
