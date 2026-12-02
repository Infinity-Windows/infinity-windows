import { describe, expect, it } from "vitest";
import { isProvisional, realCatalogTypes, typeCodeLabel } from "./catalogTypes";

const types = [
  { id: "1", type_code: "SH3252", provisional: false },
  { id: "2", type_code: "MARK1", provisional: true },
  { id: "3", type_code: "SL7248" },
];

describe("keeping planset leftovers out of the catalog", () => {
  it("spots a provisional row", () => {
    expect(isProvisional({ provisional: true })).toBe(true);
    expect(isProvisional({ provisional: false })).toBe(false);
    expect(isProvisional({})).toBe(false);
  });

  it("hides them from browsing without deleting anything", () => {
    expect(realCatalogTypes(types).map((t) => t.id)).toEqual(["1", "3"]);
  });

  it("still shows one that is already assigned, so nothing looks blank", () => {
    expect(realCatalogTypes(types, "2").map((t) => t.id)).toEqual(["1", "2", "3"]);
  });
});

describe("the code a type shows", () => {
  it("shows a job's own mark type as its mark, not the job-scoped code", () => {
    expect(typeCodeLabel({ type_code: "RICHARDSON-14", name: "Mark #14", provisional: true })).toBe("14");
    expect(typeCodeLabel({
      type_code: "RICHARDSON-46", provisional: true,
      name: 'THERMAL BREAK ALUMINUM FRENCH DOOR (THRESHOLD SAME AS PICTURE)(1 3/8" NAIL FINS) (OUTSIDE VIEW) (#46)',
    })).toBe("46");
    expect(typeCodeLabel({ type_code: "MADMOOSE-ADD-1", name: "Mark #Add-1", provisional: true })).toBe("Add-1");
  });

  it("shows older shared mark types exactly as before", () => {
    expect(typeCodeLabel({ type_code: "1", name: "Mark #1", provisional: true })).toBe("1");
  });

  it("shows a catalog product's code, and falls back to the code", () => {
    expect(typeCodeLabel({ type_code: "PIC3672", name: "Picture 36x72", provisional: false })).toBe("PIC3672");
    expect(typeCodeLabel({ type_code: "BLACK22-9", name: "Renamed by hand", provisional: true })).toBe("BLACK22-9");
    expect(typeCodeLabel(null)).toBeNull();
  });
});
