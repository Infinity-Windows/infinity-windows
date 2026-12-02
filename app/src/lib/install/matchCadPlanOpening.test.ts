import { describe, expect, it } from "vitest";
import { cadSheetDrafts } from "./cadUnitPreview";
import { matchPlanOpening } from "./matchCadPlanOpening";

const origin = { x: 0, y: 0 };
const drafts = [
  ...cadSheetDrafts(1, [
    { text: "Tech Ridge Building #3 CADs-1", x: .74, y: .90 },
    { text: "A", x: .09, y: .10 },
    { text: "A (spandrel)", x: .51, y: .10 },
  ]),
  ...cadSheetDrafts(8, [
    { text: "Tech Ridge Building #3 CADs-8", x: .74, y: .90 },
    { text: "A-1", x: .09, y: .10 },
  ]),
];

describe("CAD item matching", () => {
  it("uses the verified item number to disambiguate visually similar configurations", () => {
    const labels = [{ ...origin, text: "A", linework: true }];
    expect(matchPlanOpening(origin, labels, drafts, "2", true)?.draft.label).toBe("A (spandrel)");
    expect(matchPlanOpening(origin, labels, drafts, "2", false)).toBeNull();
  });

  it("matches a plan mark to the drawing whose item number it is, and a long letter tag to its drawing", () => {
    const sheet = cadSheetDrafts(9, [
      { text: "Lounge", x: .09, y: .10 }, { text: "914(36", x: .2, y: .3 }, { text: "AAA", x: .09, y: .36 },
      { text: "Lounge", x: .51, y: .10 }, { text: "610(24", x: .7, y: .3 }, { text: "BBB", x: .51, y: .36 },
    ]).map((draft, index) => ({ ...draft, itemNumber: String(40 + index) }));
    expect(matchPlanOpening(origin, [], sheet, "#041", true)?.draft.label).toBe("BBB");
    const lettered = sheet.map((draft, index) => ({ ...draft, itemNumber: index ? "41-A" : "41" }));
    expect(matchPlanOpening(origin, [], lettered, "41A", true)?.draft.label).toBe("BBB");
    expect(matchPlanOpening(origin, [{ ...origin, text: "AAA" }], sheet, "99", true)?.draft.label).toBe("AAA");
  });

  it("leaves the base and suffixed marks open when the exact variant is unresolved", () => {
    expect(drafts[0].quantity).toBe(18);
    expect(matchPlanOpening(origin, [], drafts, "1", true)).toBeNull();
    expect(matchPlanOpening(origin, [], drafts, "1-A", true)).toBeNull();
  });
});
