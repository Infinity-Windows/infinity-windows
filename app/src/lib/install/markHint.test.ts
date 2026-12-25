import { expect, it } from "vitest";
import { labelClashes, labelOf, possibleSameOpening } from "./markHint";
import { parseSpecRow } from "./specs";
import type { ProjectOpening } from "./types";

const loose = {id:"a",opening_code:"7B",unit_details:{}} as ProjectOpening;
const placed = {id:"b",opening_code:"7-B-1",pin_x:.4,pin_y:.2,
  unit_details:{width:60,height:48,kind:"window",configuration:"Two fixed panels",floor:"2"}} as ProjectOpening;
const spec = parseSpecRow({mark_code:"7B",style:"Aluminum Fixed Window",operation:"Fixed",width_in:60.03,height_in:48.01})!;
const check = (...others:ProjectOpening[]) => possibleSameOpening(loose,[loose,...others],[spec]);

it("suggests punctuation and swapped label groups when the spec supports a single placed unit",()=>{
  expect(check(placed)).toBe("7-B-1");
  expect(check({...placed,opening_code:"B7-1"})).toBe("B7-1");
  expect(check({...placed,opening_code:"B17-1"})).toBeUndefined();
});
it("stays silent for exact clones, competing candidates and conflicting evidence",()=>{
  expect(check({...placed,opening_code:"7B-2"})).toBeUndefined();
  expect(check(placed,{...placed,id:"c",opening_code:"7-B-2"})).toBeUndefined();
  expect(check({...placed,pin_x:null})).toBeUndefined();
  expect(possibleSameOpening(loose,[placed],[])).toBeUndefined();
  for(const change of [{width:59},{height:50},{kind:"door"},{configuration:"Sliding"}]){
    expect(check({...placed,unit_details:{...placed.unit_details,...change}} as ProjectOpening)).toBeUndefined();
  }
  expect(possibleSameOpening({...loose,unit_details:{floor:"1"}},[placed],[spec])).toBeUndefined();
});

const row = (code: string, mark?: string, more = {}) => ({ code, mark: labelOf(code, mark), floor: "Level 2", ...more });
it("asks about a duplicate like 1A and a possible wrong label like A-1, with the labels as written",()=>{
  expect(labelClashes([row("1A"),row("1-A-1"),row("1-1","1")]).map(c=>c.codes)).toEqual([[["1-A-1"],["1A"]]]);
  expect(labelClashes([row("A-1"),row("1-A-1")])).toHaveLength(1);
  // Counts that agree do not quiet it: a wrong label leaves the count right.
  expect(labelClashes([row("A-1",undefined,{drawing:"x"}),row("1-A-1",undefined,{drawing:"y"})],new Map([["x",1],["y",1]]))).toHaveLength(1);
});
it("asks when two marks share a drawing that is for fewer, and stays quiet otherwise",()=>{
  const pair=[row("5-1","5",{drawing:"x"}),row("7-1","7",{drawing:"x"})];
  expect(labelClashes(pair,new Map([["x",1]]))).toMatchObject([{why:"drawing",codes:[["5-1"],["7-1"]]}]);
  expect(labelClashes(pair,new Map([["x",2]]))).toEqual([]);
  expect(labelClashes([row("41-1","41"),row("41A-1","41A"),row("41A-2","41A"),row("A-1","A"),row("A-2","A")])).toEqual([]);
  expect(labelClashes([row("1A"),{...row("1-A-1"),floor:"Level 1"}])).toEqual([]);
});
