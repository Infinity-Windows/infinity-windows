// The size every screen shows and measures a unit against. Sand Hollow 20's
// 1-1 is 54 1/2 x 107 1/2 on its own CAD, but it was linked to a "Mark #1"
// type a July job made at 71 1/2 x 23 1/2, and the opening sheet read the
// type first (2026-12-01).

import { describe, expect, it } from "vitest";
import { unitNominalSize, unitSizeFacts } from "./unitSize";

const otherJobsMark1 = { width_in: 71.5, height_in: 23.5 };
const thisJobsSpec = { width_in: 54.5, height_in: 107.5 };

describe("unitNominalSize", () => {
  it("takes the size recorded on the unit over the spec and the catalog", () => {
    const opening = {
      unit_details: { width: 54.5, height: 107.5, basis: "drawing" as const },
      window_types: otherJobsMark1,
    };
    expect(unitNominalSize(opening, { width_in: 40.157, height_in: 107.48 })).toEqual({
      widthIn: 54.5, heightIn: 107.5, source: "unit",
    });
  });

  it("takes this job's spec over a catalog type shared with other jobs", () => {
    const opening = { unit_details: null, window_types: otherJobsMark1 };
    expect(unitNominalSize(opening, thisJobsSpec)).toEqual({
      widthIn: 54.5, heightIn: 107.5, source: "spec",
    });
  });

  it("falls back to the catalog type when nothing else knows", () => {
    expect(unitNominalSize({ unit_details: null, window_types: otherJobsMark1 })).toEqual({
      widthIn: 71.5, heightIn: 23.5, source: "catalog",
    });
  });

  it("does not take a rough opening recorded on the unit as the unit's size", () => {
    const opening = {
      unit_details: { width: 56, height: 109, basis: "rough" as const },
      window_types: null,
    };
    expect(unitNominalSize(opening, thisJobsSpec).source).toBe("spec");
  });

  it("does not take a size with no basis as the unit's size", () => {
    const opening = { unit_details: { width: 56, height: 109 }, window_types: null };
    expect(unitNominalSize(opening, thisJobsSpec).source).toBe("spec");
  });

  it("takes the first source that has both dimensions", () => {
    const opening = { unit_details: { width: 54.5, height: null, basis: "drawing" as const }, window_types: otherJobsMark1 };
    expect(unitNominalSize(opening, thisJobsSpec)).toEqual({ widthIn: 54.5, heightIn: 107.5, source: "spec" });
  });

  it("fills each dimension on its own when no source has both", () => {
    const opening = { unit_details: { width: 54.5, height: null, basis: "drawing" as const }, window_types: { width_in: null, height_in: 23.5 } };
    expect(unitNominalSize(opening)).toEqual({ widthIn: 54.5, heightIn: 23.5, source: "unit" });
  });

  it("treats a zero as an unread drawing, not a size", () => {
    const opening = { unit_details: { width: 0, height: 0, basis: "drawing" as const }, window_types: null };
    expect(unitNominalSize(opening, { width_in: 0, height_in: 0 })).toEqual({
      widthIn: null, heightIn: null, source: null,
    });
  });

  it("knows nothing about a missing opening", () => {
    expect(unitNominalSize(null)).toEqual({ widthIn: null, heightIn: null, source: null });
  });
});

describe("unitSizeFacts", () => {
  it("starts a service unit from the unit's own size", () => {
    expect(unitSizeFacts({
      unit_details: { width: 44.625, height: 96.5, basis: "drawing" },
      window_types: otherJobsMark1,
    })).toEqual({ width_in: 44.625, height_in: 96.5 });
  });

  it("leaves out what is not known", () => {
    expect(unitSizeFacts({ unit_details: null, window_types: null })).toEqual({});
  });
});
