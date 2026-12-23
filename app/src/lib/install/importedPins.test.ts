import { it, expect } from "vitest";
import type { ProjectOpening } from "./types";
import { importedPins } from "./importedPins";

const pin = { key: "p", sheet: 2, mark: "#6", floor: "Level 2", x: .3114, y: .5902 };
const row = { id: "id", planset_id: "file", opening_code: "6-2", page_number: 2,
  pin_x: .311, pin_y: .59, unit_details: { floor: "2" }, status: "installed", flag_note: "Check" } as ProjectOpening;

it("restores the record from the correct pin instead of a twin", () => {
  const twin = { ...row, id: "other", opening_code: "6-3", pin_x: .323 };
  expect(importedPins("file", [pin], [twin, row])).toEqual({ p: row });
});
it("never transfers a status across a sheet, floor or plan", () => {
  expect(importedPins("other", [pin], [row])).toEqual({});
  expect(importedPins("file", [{ ...pin, sheet: 1 }], [row])).toEqual({});
  expect(importedPins("file", [{ ...pin, floor: "1" }], [row])).toEqual({});
});
it("leaves either kind of ambiguous correspondence unresolved", () => {
  expect(importedPins("file", [pin,{ ...pin, key:"q" }], [row])).toEqual({});
  expect(importedPins("file", [pin], [row,{ ...row, id:"other" }])).toEqual({});
});
