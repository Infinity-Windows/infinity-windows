import { expect, it, vi } from "vitest";
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector2, Vector3 } from "three";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Measurements } from "../src/lib/install/placementTolerance";
import type { ImportUnit } from "../src/lib/install/unitImportFinish";
import type { Courtyard } from "../src/lib/install/courtyard";
import { mapGeometryPins } from "../src/lib/install/mapPlacement";
import type { PlanPin } from "../src/pages/install/automaticModel";
import { cutWall, wallCut } from "../src/pages/install/wallOpenings";

// Plan metres, x right and y down. First centre, axis, pitch, width and count.
// The same landmarks check the PDF replay and exercise actual wall meshes without PDFs.
const runs = [
  { job: "Richardson", sheet: 1, mark: "41A", x: 37.540, y: 27.985, deg: 38, pitch: 1.270, width: .749, count: 5 },
  { job: "Richardson", sheet: 2, mark: "21", x: 37.557, y: 27.682, deg: 38, pitch: 1.270, width: .749, count: 5 },
  { job: "Dunes", sheet: 1, mark: "15", x: 9.821, y: 25.815, deg: 0, pitch: 0, width: 1.206, count: 1 },
  { job: "Dunes", sheet: 2, mark: "14", x: 33.048, y: 27.953, deg: -25.1, pitch: -3.027, width: 1.511, count: 2 },
  { job: "Majestic", sheet: 1, mark: "11", x: 40.897, y: 10.763, deg: 90, pitch: 3.587, width: .596, count: 4 },
];

it.each(runs)("$job sheet $sheet • clear glazing, solid jambs", run => {
  const { x, y, deg, count, width, pitch } = run;
  const axis = new Vector2(1, 0).rotateAround(new Vector2(), deg * Math.PI / 180);
  const at = (d: number) => new Vector2(x, y).addScaledVector(axis, d);
  const end = (count - 1) * pitch;
  const wall = { a: at(Math.min(0, end) - 1), b: at(Math.max(0, end) + 1), height: 3 };
  const cuts = Array.from({ length: count }, (_, i) => wallCut([wall], at(i * pitch), axis, width, .5, 1)!.cut);
  const mesh = new Mesh(cutWall(wall, 0, cuts), new MeshBasicMaterial({ side: DoubleSide }));
  const normal = new Vector3(-axis.y, 0, axis.x);
  function solid(d: number) {
    const p = at(d);
    const origin = new Vector3(p.x, 1, p.y).sub(normal);
    return new Raycaster(origin, normal).intersectObject(mesh).length > 0;
  }
  for (let i = 0; i < count; i++) {
    expect(solid(i * pitch)).toBe(false);
    expect(solid(i * pitch + width / 2 + .05)).toBe(true);
  }
  mesh.geometry.dispose();
  mesh.material.dispose();
});

function panels(points: Vector2[]) {
  return points.map((a, i) => ({ a, b: points[(i + 1) % points.length], height: 5 }));
}

const office = [17.523, 13.307, 9.078];
it("Mad Moose • office assemblies must not open the exterior", () => {
  const walls = panels([new Vector2(4.66,7.17), new Vector2(36.36,7.17), new Vector2(36.36,31.55), new Vector2(4.66,31.55)]);
  office.forEach((y, i) => {
    expect(wallCut(walls, new Vector2(25.868,y), new Vector2(0,1), [3.288,4.457,3.416][i], 0, 2.425)).toBeUndefined();
  });
});

const root = process.env.FORGE_GEOMETRY_PACK;
const cases = [
  { job: "Richardson", hash: "c9ef5d3971ea9e21bb6adbd40e3400b80d13b149a8e2f1785459828a0c6de191",
    sheets: [{ area: 257.5, measured: 15, close: 13, projections: 0 }, { area: 529.2, measured: 38, close: 27, projections: 14 }] },
  { job: "Dunes", hash: "36929d31860c784558174ae100c83a010d621aedaaf7e4b02761f656f279a170",
    sheets: [{ area: 326.9, measured: 6, close: 3, projections: 0 }, { area: 448.5, measured: 13, close: 12, projections: 4 }] },
  { job: "Majestic", hash: "80c549328887995ffb75d6eabe59255140c11d138d8f86712491769d6d739daf",
    sheets: [{ area: 520.7, measured: 11, close: 9, projections: 2 }] },
  { job: "Mad Moose", hash: "bf0a1dd9b1a12fb9f30a4751f1ecd54a4dd55306a85430338fecb148eaba3b88",
    sheets: [{ area: 772.8, measured: 1, close: 0, projections: 0 }] },
];
type Row = PlanPin & Pick<ImportUnit, "mark" | "arc" | "roughWidthIn" | "courtyard"> & { width: number; height: number };
type Pack = { units: Row[]; extraPins: PlanPin[]; review: unknown; sha256: string };
type Features = { fitview: { measured: Measurements; estimates?: Measurements; courtyard?: Courtyard } };
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

const replays = [
  ...cases.map(c => ({ ...c, variant: "original" })),
  { ...cases[0], variant: "alternate" },
];
it.skipIf(!root).each(replays)("$job • $variant perimeter", async ({ job, hash, sheets, variant }) => {
  const file = join(root!, job);
  const json = readFileSync(file + ".json");
  const bytes = readFileSync(file + ".pdf");
  expect(digest(json)).toBe(hash);
  const { sha256, units, review, extraPins }: Pack = JSON.parse(json.toString());
  expect(digest(bytes)).toBe(sha256);
  const { createCanvas } = await import("@napi-rs/canvas");
  const { GlobalWorkerOptions } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { loadPdfTask } = await import("../src/lib/install/pdf");
  const { prominentFloor } = await import("../src/lib/install/markedPlanFloor");
  const { assembleModel, drawingGeometry } = await import("../src/pages/install/automaticModel");
  const { planAnswer } = await import("../../supabase/functions/_shared/planReview.mts");
  const worker = GlobalWorkerOptions.workerSrc;
  GlobalWorkerOptions.workerSrc = "pdfjs-dist/legacy/build/pdf.worker.mjs";
  const task = loadPdfTask(new Uint8Array(bytes).buffer);
  try {
    const pdf = await task.promise;
    let answer = review;
    if (variant === "alternate") {
      const alternate = readFileSync(file + ".alternate.json");
      expect(digest(alternate)).toBe("52b893e1d4151525deeded35cff6e29a2bafe47caeab524654d1c0e7664dcdc2");
      answer = JSON.parse(alternate.toString());
    }
    const guides = new Map(planAnswer(answer, pdf.numPages).map(f => [f.page, [f.perimeter]]));
    vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
    const pins = [...units, ...extraPins];
    const geometry = await drawingGeometry(pdf, pins);
    expect(geometry.missing).toEqual([]);
    const levels = new Map<number, string | null>();
    for (const sheet of geometry.sheets.keys()) {
      const page = await pdf.getPage(sheet);
      const runs = (await page.getTextContent()).items.flatMap(i => "str" in i ? [{ text: i.str, size: i.height }] : []);
      levels.set(sheet, prominentFloor(runs.map(r => r.text).join(" "), runs));
    }
    const defs: ImportUnit[] = units.map(u => ({ ...u, code: u.key, floor: null, reason: "",
      details: { width: u.width, height: u.height, planFloor: levels.get(u.sheet) ?? undefined, basis: "drawing" } }));
    const ids = new Map(units.map(u => [u.key, u.key]));
    const model = assembleModel(geometry, pins, defs, ids, guides);
    expect(model.openings).toHaveLength(units.length);
    expect(model.floors).toHaveLength(sheets.length);
    const restored = defs.map(({ arc, courtyard, ...u }) => ({ ...u,
      details: { ...u.details, drawingSource: { arc, courtyard } } })).reverse();
    const callouts = pins.map(p => ({ sheet: p.sheet, x: p.x, y: p.y, mark: p.mark ?? "", floor: null }));
    const matches = units.map((u, i) => ({
      at: callouts[i], unit: { id: u.key, code: u.key, mark: u.mark, floor: null },
    }));
    const delayedPins = mapGeometryPins(matches.reverse(), callouts);
    const later = assembleModel(await drawingGeometry(pdf, delayedPins), delayedPins,
      JSON.parse(JSON.stringify(restored)), ids, guides);
    expect(later.floors).toEqual(model.floors);

    for (const { outline } of model.floors) {
      const sheet = outline.page_number;
      const baseline = sheets[sheet - 1];
      const page = geometry.sheets.get(sheet)!;
      const metres = page.scale * .0254 / 6;
      const point = (p: { x: number; y: number }) => new Vector2(p.x * page.width * metres, p.y * page.height * metres);
      const walls = panels(outline.points.map(point));
      const area = Math.abs(walls.reduce((sum, w) => sum + w.a.cross(w.b), 0)) / 2;
      expect(Math.abs(area / baseline.area - 1)).toBeLessThan(.05);
      const { measured, estimates, courtyard } = (outline.features as Features).fitview;
      const hits = new Map<string, NonNullable<ReturnType<typeof wallCut>>>();
      for (const [key, m] of Object.entries(measured)) {
        expect(m.frame.suggested).toBeFalsy();
        if (m.frame.arc || courtyard?.members[key]) continue;
        const axis = new Vector2(Math.cos(m.frame.angle), Math.sin(m.frame.angle));
        const hit = wallCut(walls, point(m.frame), axis, m.width * .0254, 0, m.height * .0254);
        if (hit && hit.score <= .1) hits.set(key, hit);
      }
      const projections = Object.values(measured).filter(m => m.projection && m.projection.edgeMm! <= 30);
      const label = `${job} ${variant} sheet ${sheet}`;
      console.info(label, { areaM2: Math.round(area), measured: Object.keys(measured).length,
        within100mm: hits.size, elevations: projections.length });
      expect(Object.keys(measured).length, label).toBeGreaterThanOrEqual(baseline.measured);
      expect(hits.size, label).toBeGreaterThanOrEqual(baseline.close);
      expect(projections.length, label).toBeGreaterThanOrEqual(baseline.projections);
      const run = runs.find(r => r.job === job && r.sheet === sheet);
      if (run) {
        const angle = run.deg * Math.PI / 180;
        const axis = new Vector2(Math.cos(angle), Math.sin(angle));
        const first = new Vector2(run.x, run.y);
        const cuts = Array.from({ length: run.count }, (_, i) => {
          const key = run.mark + "-" + (i + 1);
          const frame = measured[key].frame;
          expect(point(frame).distanceTo(first.clone().addScaledVector(axis, i * run.pitch)), key).toBeLessThan(.05);
          expect(Math.abs(Math.sin(frame.angle - angle)), key).toBeLessThan(.03);
          expect(hits.has(key), key).toBe(true);
          return hits.get(key)!;
        }).sort((a, b) => a.cut.left - b.cut.left);
        for (let i = 1; i < cuts.length; i++) {
          expect(cuts[i].i).toBe(cuts[0].i);
          expect(cuts[i].cut.left).toBeGreaterThan(cuts[i-1].cut.right);
        }
      }
      if (job === "Richardson" && sheet === 2) {
        expect(Object.keys(courtyard!.members).sort()).toEqual(["28-1","29-1","30-1","31-1","32-1","33-1"]);
        expect(Object.values(courtyard!.members).filter(m => m.frame.arc)).toHaveLength(3);
        expect(measured["21-5"].projection?.title).toBe("SOUTHWEST ELEVATION");
        expect(measured["9-1"].projection?.title).toBe("EAST ELEVATION");
      }
      if (job === "Dunes" && sheet === 1) {
        // Adjacent diagonals. Getting the frame right does not guarantee a matching wall.
        for (const [id, x, y, angle] of [["18-1", 6.975, 10.081, -45], ["19-1", 9.498, 10.387, 45]] as const) {
          const { frame } = measured[id];
          expect(point(frame).distanceTo(new Vector2(x, y))).toBeLessThan(.05);
          expect(Math.abs(Math.sin(frame.angle - angle * Math.PI / 180))).toBeLessThan(.03);
        }
      }
      if (job === "Dunes" && sheet === 2) expect(measured["5-1"].projection?.title).toBe("LEFT ELEVATION");
      if (job === "Majestic") {
        expect(measured["2-1"].projection?.title).toBe("FRONT ELEVATION");
        // Doors drawn open must stand in their wall, not along the open panel.
        for (const [key, vertical] of [["14-1", true], ["15-1", false]] as const) {
          expect(measured[key], key).toBeUndefined();
          const { frame, width } = estimates![key];
          expect(Math.abs(Math.sin(frame.angle)) > .99, key).toBe(vertical);
          const axis = new Vector2(Math.cos(frame.angle), Math.sin(frame.angle));
          expect(wallCut(walls, point(frame), axis, width * .0254, 0, 2.4), key).toBeDefined();
        }
      }
      if (job === "Mad Moose") {
        expect(walls).toHaveLength(4);
        const spans = walls.map(w => w.a.distanceTo(w.b)).sort((a,b) => a-b);
        expect(spans.map(m => Math.round(m / .3048))).toEqual([80,80,104,104]);
        office.forEach((y, i) => {
          const key = "ADD-" + (i+1) + "-1";
          const { frame } = measured[key] ?? estimates![key];
          expect(point(frame).distanceTo(new Vector2(25.868, y))).toBeLessThan(.05);
          expect(Math.abs(Math.cos(frame.angle))).toBeLessThan(.03);
          const axis = new Vector2(Math.cos(frame.angle), Math.sin(frame.angle));
          expect(wallCut(walls, point(frame), axis, (measured[key] ?? estimates![key]).width * .0254, 0, 2.425)).toBeUndefined();
        });
      }
    }
  } finally {
    vi.unstubAllGlobals();
    GlobalWorkerOptions.workerSrc = worker;
    await task.destroy();
  }
}, 120000);
