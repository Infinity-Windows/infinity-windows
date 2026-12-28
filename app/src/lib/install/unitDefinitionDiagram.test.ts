import { expect, it } from "vitest";
import { unitDefinitionDiagram, unitPicture } from "./unitDefinitionDiagram";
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

it("leaves a measured spec in charge of panels it knows better", () => {
  const spec = { kind: "window" as const, heightMm: 2000, panels: [300, 900, 300].map(widthMm => ({ widthMm, mechanism: "fixed" as const })) };
  expect(unitPicture({ kind: "window", configuration: "Three fixed panels", width: 59, height: 79 }, spec, 100, 80)).toContain("<rect");
});
