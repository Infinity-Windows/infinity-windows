import { expect, it } from "vitest";
import { askedSide, panelCount, unitDefinitionDiagram, unitPicture } from "./unitDefinitionDiagram";
import type { UnitDetails } from "./unitDetails";

const draw = (configuration: string, width: number, height: number, more: Partial<UnitDetails> = {}) =>
  unitDefinitionDiagram({ kind: /door/i.test(configuration) ? "door" : "window", configuration, width, height, ...more }, 108, 108);
const frame = (svg: string | null) => /<polygon points="([^"]+)"/.exec(svg!)![1].split(" ").map(point => point.split(",").map(Number));
const lines = (svg: string | null) => [...svg!.matchAll(/<polyline points="([^"]+)"/g)].map(match => match[1].split(" ").map(point => point.split(",").map(Number)));

it("leans the way the shop drawing does, with the pair stacked", () => {
  const svg = draw("Two fixed panels", 88.8, 107, { lean: [-20, -20] });
  const [footLeft, footRight, topRight, topLeft] = frame(svg);
  expect(topLeft[0]).toBeLessThan(footLeft[0]);
  expect(topRight[0]).toBeLessThan(footRight[0]);
  const [[a, b]] = lines(svg);
  expect(a[1]).toBe(b[1]);
});

it("cuts a mullion short under a raked jamb and uses the measured break", () => {
  const svg = draw("Two fixed panels", 92.5, 83, { lean: [0, -20], drawingSource: { plansetId: "p", sheet: 1, x: 0, y: 0, divisions: { acrossMm: [1900] } } });
  const [[foot, head]] = lines(svg);
  expect(foot[0]).toBe(head[0]);
  expect(head[1]).toBeGreaterThan(frame(svg)[2][1]);
});

it("draws the panels the words name", () => {
  expect(lines(draw("Six fixed panels", 342, 107))).toHaveLength(5);
  expect(lines(draw("Five-panel bifold door", 180, 108))).toHaveLength(9);
  expect(draw("Sliding door", 291, 120)!.match(/<path/g)).toHaveLength(2);
  expect(draw("Sliding door", 72, 96)!.match(/<path/g)).toHaveLength(1);
  // Glass above everything, beside one sliding pair.
  expect(lines(draw("Sliding door with fixed sidelight and transom", 107, 149))).toHaveLength(4);
  for (const words of ["Casement, fixed, casement", "Awning window with casement screen", "Swing door with fixed transom and two fixed panels"]) expect(draw(words, 90, 70)).toContain("<svg");
  expect(draw("Rotating oculus", 90, 90)).toBeNull();
});

it("moves the sliding panel and the hinge to the side a person set", () => {
  const arrow = (configuration: string, width: number, side?: "left" | "right") => {
    const svg = draw(configuration, width, 108, { side });
    const x = Number(/<path d="M ([\d.]+)/.exec(svg!)![1]), [a, b] = [frame(svg)[0][0], frame(svg)[1][0]];
    return { at: (x - a) / (b - a), left: / l 6 /.test(svg!) };
  };
  expect(arrow("Sliding + fixed", 71.5)).toEqual(arrow("Sliding + fixed", 71.5, "right"));
  expect(arrow("Sliding + fixed", 71.5, "left").left).toBe(true);
  expect(arrow("Sliding + fixed", 71.5, "left").at).toBeGreaterThan(.5);
  // A pair beside a sidelight: the middle panel slides left over the first.
  const middle = arrow("Sliding door with fixed sidelight and transom", 107.5, "left");
  expect(middle.left && middle.at > .33 && middle.at < .67).toBe(true);
  const hinge = (side?: "left" | "right") => lines(draw("Swing door with fixed transom and two fixed panels", 109.5, 117.6, { side })).find(points => points.length === 3)!;
  expect(hinge("right")[1][0]).toBeGreaterThan(hinge("right")[0][0]);
  expect(hinge()).toEqual(hinge("left"));
});

it("asks for a side only when one panel leaves it open", () => {
  const asked = (configuration: string, width = 72, height = 96) => askedSide({ kind: "door", configuration, width, height });
  expect([asked("Swing door"), asked("Casement"), asked("Fixed panels with swing door")]).toEqual(["hinge", "hinge", "hinge"]);
  expect([asked("Sliding door"), asked("Sliding + fixed")]).toEqual(["slide", "slide"]);
  expect([asked("Sliding door", 291, 120), asked("Casement, fixed, casement"), asked("Overhead door"), asked("Fixed"), askedSide({ kind: "door" })]).toEqual([null, null, null, null, null]);
  expect(lines(draw("Overhead door", 96, 120))).toHaveLength(5);
});

it("leaves a measured spec in charge of panels it knows better", () => {
  const spec = { kind: "window" as const, heightMm: 2000, panels: [300, 900, 300].map(widthMm => ({ widthMm, mechanism: "fixed" as const })) };
  expect(unitPicture({ kind: "window", configuration: "Three fixed panels", width: 59, height: 79 }, spec, 100, 80)).toContain("<rect");
});

it("draws the panel widths somebody set, and even ones when they do not fit", () => {
  const breakAt = (panels?: number[]) => { const svg = draw("Two fixed panels", 109.5, 83, { panels }), [a, b] = frame(svg); return (lines(svg)[0][0][0] - a[0]) / (b[0] - a[0]); };
  expect(breakAt([41.75, 67.75])).toBeCloseTo(41.75 / 109.5, 2);
  expect(breakAt([41.75, 90])).toBeCloseTo(.5, 2);
  expect(panelCount({ kind: "curtain_wall", configuration: "Fixed panels with swing door", width: 203.5, height: 117.6 })).toBe(5);
});
