import {expect,it} from "vitest";
import type {ProjectOpening,PlanOutline} from "../../lib/install/types";
import { peerSill, sillPlacement } from "./UnitModel";
const outline={planset_id:"p",page_number:2} as PlanOutline;
const windowAt=(code:string,sillIn=36)=>({id:code,opening_code:code,planset_id:"p",page_number:2,pin_x:.1,pin_y:.2,
  unit_details:{kind:"window",height:48,previewProjection:{sillIn,edgeMm:10}}} as ProjectOpening);
it("borrows only a checked clone or a consistent same-floor group",()=>{
  const u=windowAt("5-1");
  expect(peerSill(u,outline,[windowAt("5-2")])).toBeCloseTo(.9144);
  expect(peerSill(u,outline,[windowAt("6-1")])).toBeUndefined();
  expect(peerSill(u,outline,[windowAt("6-1"),windowAt("7-1")])).toBeCloseTo(.9144);
  expect(peerSill(u,outline,[windowAt("6-1"),windowAt("7-1",18)])).toBeUndefined();
  expect(peerSill(u,outline,[{...windowAt("5-2"),page_number:3}])).toBeUndefined();
});

it("reports the rendered sill after clearance, ignoring a stale mark fallback", () => {
  const unit = windowAt("5-1");
  const floor = { ...outline, features: { fitview: { sillById: {}, sillsM: { "5": 1.3 } } } };
  const p = sillPlacement(unit, floor, [], 2);
  expect(p.source).toBe("projection");
  expect(p.clipped).toBe(true);
  expect(p.sill + p.height).toBeCloseTo(1.9);
  delete unit.unit_details!.previewProjection;
  expect(sillPlacement(unit, floor, [windowAt("5-2")], 3).source).toBe("peer");
  expect(sillPlacement(unit, floor, [], 3).source).toBe("assumed");
  expect(sillPlacement(unit, { ...outline, features: { fitview: { sillsM: { "5": .4 } } } }, [], 3))
    .toMatchObject({ sill: .4, source: "fitted" });
});
