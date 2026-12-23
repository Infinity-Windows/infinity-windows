import { expect, it } from "vitest";
import { measureCadFrame } from "./cadFrame";
import type { CadUnitDraft } from "./cadUnitPreview";

const read = (dims: number[][], lean?: [number,number]) => {
  const d: CadUnitDraft = { kind:"window", label:"sample", key:"k", sheet:1, widthMm:null, heightMm:null,
    material:"", configuration:"", quantity:null, dimensions:[], lean, angles: lean ? [70] : [],
    crop:{left:0,top:0,right:1,bottom:1} };
  measureCadFrame(d,dims.map(([mm,x,y])=>({text:mm+" (1",x:x/1000,y:y/1000})));
  return d;
};
it("distinguishes the sill, diagonal and stacked lites of a raked unit",()=>{
  const dims = [[2111,356,110],[609,361,185],[2720,376,127],[2256,214,212],[2120,281,22],[2895,164,119]];
  expect(read(dims,[20,20])).toMatchObject({widthMm:2256,heightMm:2720,divisions:{upMm:[609]}});
  expect(read(dims.slice(0,-1),[20,20]).widthMm).toBeNull();
});
it("uses the explicit narrow head instead of rounding the jamb",()=>{
  const d = read([[2111,273,108],[267,279,28],[1038,215,178]],[20,0]);
  expect(d.widthMm).toBe(1038);
  expect(1038 - 2111*Math.tan(d.lean![0]*Math.PI/180)).toBeCloseTo(267);
});
it("rejects inconsistent trapezoid dimensions",()=>{
  expect(read([[978,246,13],[210,274,173],[1700,194,102]],[0,20]).heightMm).toBeNull();
});
it("sums repeated dimensions before using a three-panel overall",()=>{
  expect(read([[4470,232,218],[1490,144,200],[1490,318,200],[2111,391,132],[1490,229,200]]))
    .toMatchObject({widthMm:4470,heightMm:2111,divisions:{acrossMm:[1490,2980]}});
});

it("reads a split below a trapezoid sill without assigning the diagonal",()=>{
 const dims=[[1505,682,653],[844,740,653],[2349,702,674],[2111,629,571],[1581,684,475]];
 expect(read(dims,[0,-20]).divisions).toEqual({acrossMm:[1505]});
 dims[1][0]=900;
 expect(read(dims,[0,-20]).divisions).toBeUndefined();
});
