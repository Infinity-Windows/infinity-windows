import { expect,it } from "vitest";
import { cleanCadDefinition } from "../../../../supabase/functions/_shared/cadReviewPrompt.mts";
import { reviewPanels } from "./reviewPanels";
import type { CadUnitDraft } from "./cadUnitPreview";
const draft:CadUnitDraft={key:"d",sheet:1,label:"Test",kind:"window",widthMm:3000,heightMm:2100,
  crop:{left:0,top:0,right:1,bottom:1},dimensions:[3000,2100,2000,1000,600,1500],quantity:1,configuration:"",material:""};
const result=(parts:unknown)=>cleanCadDefinition({kind:"window",widthMm:3000,heightMm:2100,panelWidthsMm:parts});
it("uses complete corroborated chains in outside order",()=>{
 expect(reviewPanels(draft,result([2000,1000])).divisions).toEqual({acrossMm:[2000]});
 expect(reviewPanels(draft,{panelHeightsMm:[600,1500]}).divisions).toEqual({upMm:[600]});
});
it("discards invalid or unsupported proposal dimensions",()=>{
 for(const parts of [[3001,-1],[2100,1000],["2000",1000],[1000],Array(30).fill(100)]) expect(result(parts).panelWidthsMm).toBeNull();
 expect(reviewPanels(draft,result([1800,1200])).divisions).toBeUndefined();
 expect(reviewPanels(draft,{...result([2000,1000]),heightMm:2200}).note).toMatch(/conflict/);
});
it("preserves measured divisions and requires confirmation of corner order",()=>{
 expect(reviewPanels({...draft,divisions:{acrossMm:[1000]}},result([2000,1000])).divisions).toBeUndefined();
 const d=cleanCadDefinition({kind:"curtain_wall",widthMm:3000,cornerLegsMm:[1000,2000]});
 expect(reviewPanels(draft,d).note).toContain("orientation");
 expect(reviewPanels(draft,d).divisions).toBeUndefined();
});
