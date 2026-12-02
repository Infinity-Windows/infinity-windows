import { describe, expect, it } from "vitest";
import { cadSheetDrafts } from "./cadUnitPreview";

describe("shop CAD sheets from any job", () => {
  it("reads the template by its layout, taking the designation from the cell's lower left", () => {
    const drafts = cadSheetDrafts(1, [
      { text: "Sample Job CADs-1", x: .74, y: .90 },
      { text: "Entry", x: .086, y: .095 }, { text: "1384(54", x: .28, y: .34 }, { text: "A", x: .09, y: .36 },
      { text: "Entry", x: .511, y: .095 }, { text: "1358(53", x: .69, y: .33 }, { text: "B", x: .52, y: .36 },
      { text: "Hall", x: .085, y: .466 }, { text: "2425(95", x: .26, y: .71 },
      { text: "Final Audit Report", x: .51, y: .47 },
    ]);
    expect(drafts.map(draft => [draft.label, draft.room, draft.kind, draft.dimensions])).toEqual([
      ["A", "Entry", "", [1384]], ["B", "Entry", "", [1358]], ["Hall", "Hall", "", [2425]],
    ]);
  });

  it("hands over a sheet it cannot place as one drawing, and skips a page with no drawing", () => {
    expect(cadSheetDrafts(3, [{ text: "914(36", x: .3, y: .3 }])[0]).toMatchObject({ label: "Sheet 3", crop: { left: 0, right: 1 } });
    expect(cadSheetDrafts(4, [])).toHaveLength(1);
    expect(cadSheetDrafts(5, [{ text: "Signed by the customer", x: .1, y: .1 }])).toEqual([]);
  });
});
