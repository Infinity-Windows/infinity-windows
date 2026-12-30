import { useEffect, useRef, useState } from "react";
import { unitNominalSize } from "../../lib/install/unitSize";
import { panelBreaks } from "../../lib/install/unitDefinitionDiagram";
import { unitMark } from "../../lib/install/mapPlacement";
import * as THREE from "three";
import { cutWall, wallCut, type WallPanel } from "./wallOpenings";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { fitviewCalibration, DEFAULT_LONG_SIDE_M, DEFAULT_WALL_HEIGHT_M } from "../../lib/fitview/adapter";
import { nearestPointOnOutline } from "../../lib/install/cad";
import { edgeFacing, faceU, type FaceDir, type FaceReading } from "../../lib/install/elevationRead";
import type { PlanOutline, ProjectOpening } from "../../lib/install/types";
import type { UnitStages } from "../../lib/install/unitStage";
import { onSheet, unitFrames, type Floor } from "../../lib/install/mapFloors";
export { floorsOf, onSheet } from "../../lib/install/mapFloors";

/**
 * The job as a building you can turn and tap, with the toolbox that says
 * what it was built from.
 *
 * Each floor sheet's outline becomes a storey of separate walls, so a wall can
 * be as tall as its elevation says; every pinned unit is set into the wall
 * nearest its plan mark at its real size and shape. It is drawn from what the
 * unit import and the elevation reading save, and nothing traced by hand.
 * WebGL through three.js, which the Studio already ships, so it runs the same
 * on an iPhone and an Android phone.
 */
const INCH = .0254;
const SILL = .9;
const COLORS = { open: 0x4f9dde, assigned: 0xe0a030, installed: 0x3fae6b, picked: 0xff6a2b };
/** [the other units, the picked one]: only a unit nobody has started turns orange. */
const STAGE_COLORS = { waiting: [0x8494a0, 0xff6a2b], started: [0xf2bd1d, 0xf2bd1d], done: [0x2fa463, 0x2fa463] };
/** A face's elevation, cut from its sheet: the picture and the part of the sheet (0 to 1) it shows. */
type Skin = { url: string; crop: { left: number; top: number; right: number; bottom: number } };
export type Skins = Partial<Record<FaceDir, Skin>>;

import { currentMeasurement, planEndsAgree, type Measurements } from "../../lib/install/placementTolerance";
import { currentCourtyard, type Courtyard } from "../../lib/install/courtyard";
import { insideWall } from "../../lib/install/wallLine";
type Fitview = { measured?:Measurements; estimates?:Measurements; divisions?: Record<string, { upMm?: number[]; acrossMm?: number[] }>; sillById?: Record<string, number>; sillsM?: Record<string, number>; along?: Record<string, number>; faces?: Partial<Record<FaceDir, FaceReading>>; inside?: string[] };
export const read = (outline: PlanOutline): Fitview & {courtyard?:Courtyard} => (outline.features as { fitview?: Fitview } | null)?.fitview ?? {};
export const markOf = (opening: ProjectOpening) => unitMark(opening.opening_code, opening.unit_details?.sourceMark).toUpperCase();
const heightOf = (outline: PlanOutline) => fitviewCalibration(outline.features).wallHeightM ?? DEFAULT_WALL_HEIGHT_M;
const standsOnFloor = (opening: ProjectOpening) => ["door", "curtain_wall", "storefront"].includes(opening.unit_details?.kind ?? "");

// Display-only estimate. Never feed an assumed sill back into the measured set.
export function peerSill(unit:ProjectOpening, outline:PlanOutline, openings:readonly ProjectOpening[]) {
  const d=unit.unit_details;
  if(standsOnFloor(unit) || !d?.height || !d.kind)return undefined;
  const fit=read(outline);
  const peers=openings.flatMap(o=>{
    if(o.id===unit.id || !onSheet(o,outline) || o.unit_details?.kind!==d.kind ||
      Math.abs(Number(o.unit_details?.height??0)-Number(d.height))>1)return [];
    const p=currentMeasurement(o,fit.measured)?.projection ?? o.unit_details?.previewProjection;
    if(!p || p.edgeMm==null || p.edgeMm>30 || !Number.isFinite(p.sillIn) || p.sillIn<0)return [];
    return [{sill:p.sillIn*INCH,clone:markOf(o)===markOf(unit)}];
  });
  const like=peers.some(p=>p.clone)?peers.filter(p=>p.clone):peers;
  if(!like.length || (like.length===1 && !like[0].clone))return undefined;
  const values=like.map(p=>p.sill).sort((a,b)=>a-b);
  if(values.at(-1)!-values[0]>.06)return undefined;
  return values[Math.floor(values.length/2)];
}

function storeyHeight(outline: PlanOutline, openings: readonly ProjectOpening[]) {
  const height = heightOf(outline);
  if (fitviewCalibration(outline.features).wallHeightM) return height;
  // Allow tall frames to set a minimum for an otherwise assumed storey.
  return openings.reduce((h, o) => onSheet(o, outline)
    ? Math.max(h, (unitNominalSize(o).heightIn ?? 0) * INCH + .1) : h, height);
}

// A per-unit fit supersedes the legacy mark table, including missing clones.
function sillEvidence(unit: ProjectOpening, outline: PlanOutline) {
  const fit = read(outline);
  const projection = unit.unit_details?.previewProjection ??
    (!fit.inside?.includes(unit.id) ? currentMeasurement(unit, fit.measured)?.projection : undefined);
  const fitted = fit.sillById ? fit.sillById[unit.id] : fit.sillsM?.[markOf(unit)];
  return { projection, fitted };
}

// Use the same evidence and clearance for the mesh and selected unit.
export function sillPlacement(unit: ProjectOpening, outline: PlanOutline, openings: readonly ProjectOpening[],
  storey = storeyHeight(outline, openings)) {
  const { projection, fitted } = sillEvidence(unit, outline);
  const floor = standsOnFloor(unit);
  const peer = !projection && fitted == null && !floor ? peerSill(unit, outline, openings) : undefined;
  const requested = projection ? projection.sillIn * INCH : fitted ?? (floor ? 0 : peer ?? SILL);
  const height = Math.min(storey - .1, Math.max(.3, (unitNominalSize(unit).heightIn ?? 48) * INCH));
  const sill = Math.max(0, Math.min(requested, storey - height - .1));
  const source = projection ? "projection" : fitted != null ? "fitted" : floor ? "floor" : peer != null ? "peer" : "assumed";
  return { height, sill, source, projection, clipped: Math.abs(requested - sill) > .0005 };
}

const tone = (opening: ProjectOpening) =>
  opening.status === "installed" ? COLORS.installed : opening.status === "assigned" || opening.assigned_to ? COLORS.assigned : COLORS.open;

export type Placed = (floor: number, at: { x: number; y: number }, inside: boolean) => void;

export function Model({ floors, openings, skins, pickedId, onPick, placing, onPlace, level, focus, card, stages, onFailed }: {
  floors: readonly Floor[];
  /** The elevation each face wears, once drawn. */
  skins: Skins;
  openings: readonly ProjectOpening[];
  pickedId?: string;
  focus?: { id: string };
  onPick: (id: string | undefined) => void;
  /** A unit waiting for a tap on a wall (or a floor) to say where it goes. */
  placing: boolean;
  onPlace: Placed;
  /** One storey shown alone, by index, so its inside can be seen and tapped. */
  level: number | null;
  /** Drawn for one unit's card: the level shown is see-through with the picked
   * unit lit, the levels beside it are faint, and a tap only looks. */
  card?: boolean;
  /** A card's colors: how far along each unit is. */
  stages?: UnitStages;
  onFailed?: () => void;
}) {
  const aim = useRef<(id?: string) => void>(undefined);
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const meshes = useRef(new Map<string, THREE.Mesh[]>());
  const groups = useRef<THREE.Group[]>([]);
  const whole = useRef<THREE.Object3D[]>([]);
  // The view is kept through a rebuild, so placing a unit does not throw the camera back.
  const view = useRef<{ position: THREE.Vector3; target: THREE.Vector3 }>(undefined);
  const live = useRef({ placing, onPlace, onPick, level, pickedId });
  live.current = { placing, onPlace, onPick, level, pickedId };
  // A card stays open all day on a phone, so it is only redrawn when something changed.
  const stale = useRef(true);
  const aimed = useRef<{ id: string }>(undefined);
  const frameFloor = useRef<() => void>(undefined);
  useEffect(() => { stale.current = true; });

  useEffect(() => {
    const node = host.current;
    if (!node || !floors.length) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      onFailed?.();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.style.cssText = "display:block;width:100%;height:100%";
    node.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c9db, 2.05));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(30, 60, 20);
    scene.add(sun);

    // Every floor shares the ground floor's scale and origin: sheets of one
    // set are plotted in the same place, so the storeys stack as drawn.
    const base = floors[0].outline;
    const aspect = base.page_aspect || 1;
    const xs = base.points.map(point => point.x), ys = base.points.map(point => point.y);
    const box = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
    const span = Math.max(box.maxX - box.minX, (box.maxY - box.minY) * aspect) || 1;
    const reach = fitviewCalibration(base.features).longSideM ?? DEFAULT_LONG_SIDE_M;
    const scale = reach / span;
    const cx = (box.maxX + box.minX) / 2, cz = (box.maxY + box.minY) * aspect / 2;
    const place = (point: { x: number; y: number }, sheetAspect: number) =>
      new THREE.Vector2((point.x - cx) * scale, (point.y * sheetAspect - cz) * scale);
    const heights = floors.map(({ outline }) => storeyHeight(outline, openings));
    const total = heights.reduce((sum, height) => sum + height, 0);
    const faces = read(base).faces ?? {};

    const ghost = openings.some(o => o.planset_id === "local-preview" && o.unit_details?.previewFrame);
    const wall = new THREE.MeshStandardMaterial({ color: 0xd9dde3, roughness: .9, side: THREE.DoubleSide });
    // A face with its elevation drawn wears it: the drawing is to scale, so
    // it is laid on by measure (along the face, and up from the lowest level).
    const worn = new Map<FaceDir, { material: THREE.Material; uv: (u: number, height: number) => [number, number] }>();
    for (const dir of Object.keys(skins) as FaceDir[]) {
      const skin = skins[dir]!, sheet = faces[dir]?.sheet;
      if (!sheet) continue;
      const map = new THREE.TextureLoader().load(skin.url);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      const { crop } = skin;
      worn.set(dir, {
        material: new THREE.MeshStandardMaterial({ map, roughness: .9, side: THREE.DoubleSide }),
        uv: (u, height) => [
          (sheet.left + u * (sheet.right - sheet.left) - crop.left) / (crop.right - crop.left),
          1 - (sheet.base - height * sheet.perM - crop.top) / (crop.bottom - crop.top),
        ],
      });
    }
    const plate = new THREE.MeshStandardMaterial({ color: 0xc3c9d2, roughness: 1, side: THREE.DoubleSide });
    const line = new THREE.LineBasicMaterial({ color: 0x4b5563, transparent:ghost, opacity:ghost ? .23 : 1, depthWrite:!ghost });
    if (ghost) {
      wall.transparent=plate.transparent=true;
      wall.depthWrite=plate.depthWrite=false;
      wall.opacity=.12;
      plate.opacity=.15;
    }
    // Where the roof steps. A face whose parapet is drawn at two heights side
    // by side, with no taller mass showing behind a lower one, says the
    // building is two heights along that face: the roof is cut there into
    // strips, each at its own height. Strips run across model x or z.
    const topBase = total - heights[heights.length - 1];
    const stepped = (() => {
      for (const [axis, dirs] of [["x", ["down", "up"]], ["y", ["right", "left"]]] as const) for (const dir of dirs) {
        const runs = (faces[dir]?.roofline ?? []).filter(run => run[2] > topBase + heights[heights.length - 1] * .6).sort((left, right) => left[0] - right[0]);
        if (runs.length < 2 || new Set(runs.map(run => run[2])).size < 2 || runs.some((run, i) => i > 0 && run[0] < runs[i - 1][1] - .02)) continue;
        const at = (u: number) => axis === "x"
          ? place({ x: dir === "down" ? box.minX + u * (box.maxX - box.minX) : box.maxX - u * (box.maxX - box.minX), y: 0 }, aspect).x
          : place({ x: 0, y: dir === "left" ? box.minY + u * (box.maxY - box.minY) : box.maxY - u * (box.maxY - box.minY) }, aspect).y;
        const cuts = runs.slice(1).map((run, i) => (at(runs[i][1]) + at(run[0])) / 2);
        const strips = runs.map((run, i) => {
          const ends = [i ? cuts[i - 1] : at(0) < at(1) ? -Infinity : Infinity, i < cuts.length ? cuts[i] : at(0) < at(1) ? Infinity : -Infinity];
          return { from: Math.min(...ends), to: Math.max(...ends), top: run[2] };
        }).sort((left, right) => left.from - right.from);
        return { axis, strips };
      }
    })();
    const along = (point: THREE.Vector2) => stepped?.axis === "y" ? point.y : point.x;

    const units = meshes.current;
    units.clear();
    groups.current = [];
    whole.current = [];
    const pickable: THREE.Mesh[] = [];

    const frames = unitFrames(floors, openings);
    floors.forEach(({ outline }, index) => {
      const sheetAspect = outline.page_aspect || aspect;
      const ring = outline.points.map(point => place(point, sheetAspect));
      const count = ring.length;
      const storey = heights[index];
      const y0 = heights.slice(0, index).reduce((sum, height) => sum + height, 0);
      const top = index === floors.length - 1;
      const group = new THREE.Group();
      scene.add(group);
      groups.current.push(group);
      // A card fades each level by itself, so each needs its own paint.
      const paint = card ? { wall: wall.clone(), plate: plate.clone(), line: line.clone() } : { wall, plate, line };
      if (card) { paint.wall.opacity = .2; paint.plate.opacity = .3; paint.line.color.setHex(0x9fb0bd); paint.line.opacity = .75; }
      const inside = new Set(read(outline).inside ?? []);
      const court = currentCourtyard(read(outline).courtyard,openings.filter(o=>onSheet(o,outline)),[...inside]);
      const drawnAt = read(outline).along ?? {};

      // Walls, one stretch at a time. The top storey's walls rise to the
      // roofline their elevation gives, so a parapet steps where it steps.
      const panels:WallPanel[]=[];
      const quad = (a: THREE.Vector2, b: THREE.Vector2, to: number, dir: FaceDir, ua: number, ub: number, cut?: THREE.BufferGeometry) => {
        const shape = cut ?? new THREE.BufferGeometry();
        if (!cut) shape.setAttribute("position", new THREE.Float32BufferAttribute([a.x, y0, a.y, b.x, y0, b.y, b.x, to, b.y, a.x, to, a.y], 3));
        const skin = worn.get(dir);
        if (skin) shape.setAttribute("uv", new THREE.Float32BufferAttribute([...skin.uv(ua, y0), ...skin.uv(ub, y0), ...skin.uv(ub, to), ...skin.uv(ua, to)], 2));
        if (!cut) shape.setIndex([0, 1, 2, 0, 2, 3]);
        shape.computeVertexNormals();
        const mesh = new THREE.Mesh(shape, skin?.material ?? paint.wall);
        mesh.userData = { floor: index, wall: true };
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(shape), paint.line));
        group.add(mesh);
        pickable.push(mesh);
      };
      let lowest = y0 + storey;
      for (let edge = 0; edge < count; edge++) {
        const a = ring[edge], b = ring[(edge + 1) % count];
        const dir = edgeFacing(outline.points, sheetAspect, edge);
        const ua = faceU(dir, box, outline.points[edge]), ub = faceU(dir, box, outline.points[(edge + 1) % count]);
        // The wall in stretches, each [from, to] as a share of its length and the height it rises to.
        const stretches: [number, number, number][] = [];
        if (top && stepped) {
          // A stepped roof decides every wall's top: the strip it stands in.
          const ca = along(a), cb = along(b);
          const marks = [0, 1, ...stepped.strips.slice(1).map(strip => (strip.from - ca) / (cb - ca || 1)).filter(t => Math.abs(cb - ca) > .2 && t > .001 && t < .999)].sort((left, right) => left - right);
          for (let i = 0; i + 1 < marks.length; i++) {
            const middle = ca + (cb - ca) * (marks[i] + marks[i + 1]) / 2;
            stretches.push([marks[i], marks[i + 1], (stepped.strips.find(strip => middle >= strip.from && middle <= strip.to) ?? stepped.strips[0]).top]);
          }
        } else {
          const low = Math.min(ua, ub), high = Math.max(ua, ub);
          // A run that ends below this storey's windows is a canopy or a low
          // wing seen past the building's end, not the top of this wall.
          // A sliver of wall (a jog the tracer left) has no parapet of its own to find.
          const runs = top && a.distanceTo(b) > 1 ? (faces[dir]?.roofline ?? []).filter(run => run[2] > y0 + storey * .6 && run[1] > low && run[0] < high) : [];
          // A parapet line that stops a hand short of the wall's end (the
          // tracer's corner is not the drawn one) does not cut a sliver off it.
          const hand = (high - low) / Math.max(1, a.distanceTo(b));
          const cuts = [...new Set([low, high, ...runs.flatMap(run => [run[0], run[1]]).filter(mark => mark > low + hand && mark < high - hand)])].sort((left, right) => left - right);
          for (let i = 0; i + 1 < cuts.length; i++) {
            const middle = (cuts[i] + cuts[i + 1]) / 2;
            // An elevation shows every parapet in sight, the taller mass behind
            // included, and a wall is hidden by nothing lower: the lowest top
            // drawn over a stretch is this wall's. A stretch with none drawn
            // (a fin crosses it) runs on at its neighbour's height.
            const over = runs.filter(candidate => middle >= candidate[0] && middle <= candidate[1]).sort((left, right) => left[2] - right[2])[0]
              ?? [...runs].sort((left, right) => Math.min(Math.abs(left[0] - middle), Math.abs(left[1] - middle)) - Math.min(Math.abs(right[0] - middle), Math.abs(right[1] - middle)))[0];
            const share = (u: number) => Math.abs(ub - ua) < 1e-6 ? 0 : (u - ua) / (ub - ua);
            stretches.push([share(cuts[i]), share(cuts[i + 1]), over ? Math.min(y0 + storey + 8, over[2]) : y0 + storey]);
          }
        }
        for (const [from, to, height] of stretches) {
          lowest = Math.min(lowest, height);
          const start=a.clone().lerp(b,from), end=a.clone().lerp(b,to);
          const draw=(cut?:THREE.BufferGeometry)=>quad(start,end,height,dir,ua+(ub-ua)*from,ua+(ub-ua)*to,cut);
          if (worn.has(dir)) draw();
          else panels.push({a:start,b:end,height:height-y0,cuts:[],draw});
        }
      }
      // The floor underfoot, and over the top storey a roof set down inside
      // its parapet: one slab, or one per strip with a wall at each step.
      // A flat, unmeasured roof has no evidence for a recessed parapet.
      // Recessing it 600 mm cuts through tall glass on the top floor.
      const DROP = stepped ? .6 : .02;
      const slab = (height: number, kind: "floor" | "roof", shape: THREE.Vector2[] = ring) => {
        if (shape.length < 3) return;
        const slabShape = new THREE.Shape(shape.map(point => new THREE.Vector2(point.x, -point.y)));
        if (kind==="roof" && !stepped && court) {
          const hole=court.points.map(p=>place(p,sheetAspect));
          if (hole.every(p=>within(p.x,p.y)))
            slabShape.holes.push(new THREE.Path(hole.map(p=>new THREE.Vector2(p.x,-p.y))));
        }
        const flat = new THREE.ShapeGeometry(slabShape);
        flat.rotateX(-Math.PI / 2);
        flat.translate(0, height, 0);
        const mesh = new THREE.Mesh(flat, paint.plate);
        mesh.userData = { floor: index };
        if (kind === "floor") { group.add(mesh); pickable.push(mesh); } else { scene.add(mesh); whole.current.push(mesh); }
      };
      slab(y0 + .02, "floor");
      if (top && stepped) {
        // The outline kept to one side of a cut line.
        const keep = (shape: THREE.Vector2[], line: number, above: boolean) => {
          const out: THREE.Vector2[] = [];
          shape.forEach((point, i) => {
            const next = shape[(i + 1) % shape.length];
            const inA = above ? along(point) >= line : along(point) <= line, inB = above ? along(next) >= line : along(next) <= line;
            if (inA) out.push(point);
            if (inA !== inB) out.push(point.clone().lerp(next, (line - along(point)) / (along(next) - along(point))));
          });
          return out;
        };
        stepped.strips.forEach((strip, i) => {
          let shape = ring;
          if (Number.isFinite(strip.from)) shape = keep(shape, strip.from, true);
          if (Number.isFinite(strip.to)) shape = keep(shape, strip.to, false);
          slab(strip.top - DROP, "roof", shape);
          const next = stepped.strips[i + 1];
          if (!next || next.top === strip.top) return;
          // The step itself: a wall along the cut wherever the cut is inside the building.
          const crossings = ring.flatMap((point, j) => {
            const other = ring[(j + 1) % count];
            return (along(point) > strip.to) !== (along(other) > strip.to) ? [point.clone().lerp(other, (strip.to - along(point)) / (along(other) - along(point)))] : [];
          }).sort((left, right) => stepped.axis === "y" ? left.x - right.x : left.y - right.y);
          for (let j = 0; j + 1 < crossings.length; j += 2) {
            const face = new THREE.BufferGeometry();
            const [a, b] = [crossings[j], crossings[j + 1]], low = Math.min(strip.top, next.top) - DROP, high = Math.max(strip.top, next.top);
            face.setAttribute("position", new THREE.Float32BufferAttribute([a.x, low, a.y, b.x, low, b.y, b.x, high, b.y, a.x, high, a.y], 3));
            face.setIndex([0, 1, 2, 0, 2, 3]);
            face.computeVertexNormals();
            const mesh = new THREE.Mesh(face, paint.wall);
            mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(face), paint.line));
            scene.add(mesh);
            whole.current.push(mesh);
          }
        });
      } else if (top) slab(lowest - DROP, "roof");

      function within(x: number, z: number) {
        let odd = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[i], b = ring[j];
          if ((a.y > z) !== (b.y > z) && x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x) odd = !odd;
        }
        return odd;
      }
      const lengthOf = (edge: number) => ring[edge].distanceTo(ring[(edge + 1) % count]);
      const dirOf = (edge: number) => ring[(edge + 1) % count].clone().sub(ring[edge]).normalize();
      // One face of a unit: `metres` along the wall to its middle. A unit can
      // have two (a corner), and they are picked as one.
      const addFace = (opening: ProjectOpening, edge: number, metres: number, width: number, lean: [number, number] | null, flagged: boolean, free?: THREE.Vector2) => {
        const frame = opening.unit_details?.previewFrame;
        const along = frame ? new THREE.Vector2(Math.cos(frame.angle), Math.sin(frame.angle)) : dirOf(edge);
        const at = free ?? ring[edge].clone().addScaledVector(along, metres);
        // Of the wall's two faces, the unit shows on the one facing out.
        let out = new THREE.Vector2(along.y, -along.x);
        if (within(at.x + out.x * .3, at.y + out.y * .3) && (!free || frame)) out = out.negate();
        const { height, sill } = sillPlacement(opening, outline, openings, storey);
        // The drawing is the view from outside. Where the wall runs right to
        // left for someone standing outside it, the shape is turned over.
        if (frame && !frame.arc && !frame.suggested && !lean && !inside.has(opening.id) &&
          !court?.members[opening.id] && !opening.unit_details?.previewConflict && planEndsAgree(frame)) {
          const match=wallCut(panels,at,along,width,sill,height);
          if (match) {
            const {i,cut}=match;
            const occupied=panels[i].cuts.some(c=>c.left<=cut.right && c.right>=cut.left &&
              c.bottom<=cut.top && c.top>=cut.bottom);
            if (!occupied) panels[i].cuts.push(cut);
          }
        }
        const mirrored = out.y * along.x - out.x * along.y < 0;
        const [left, right] = !lean ? [0, 0] : mirrored ? [-lean[1], -lean[0]] : lean;
        const topLeft = height * Math.tan(left * Math.PI / 180), topRight = height * Math.tan(right * Math.PI / 180);
        // Both jambs raked the same way: the drawing's width is the sill's own
        // length, and the unit reaches further by its lean. One jamb raked:
        // the width is the long edge, and the other edge is shorter.
        const slanted = left !== 0 && right !== 0 && Math.sign(left) === Math.sign(right);
        const footLeft = slanted ? 0 : -Math.min(0, topLeft), footRight = slanted ? width : width - Math.max(0, topRight);
        let geometry: THREE.BufferGeometry;
        if (frame?.arc) {
          const {innerMm,radiusMm,sweep} = frame.arc;
          const shape = new THREE.Shape();
          shape.absarc(0,0,radiusMm/1000,Math.PI/2-sweep/2,Math.PI/2+sweep/2,false);
          shape.absarc(0,0,innerMm/1000,Math.PI/2+sweep/2,Math.PI/2-sweep/2,true);
          shape.closePath();
          geometry = new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false,curveSegments:32});
          geometry.rotateX(-Math.PI/2).translate(0,-height/2,0);
          out = new THREE.Vector2(along.y,-along.x);
        } else if (lean && footRight - footLeft > .15) {
          const face = new THREE.Shape([
            new THREE.Vector2(footLeft, 0), new THREE.Vector2(footRight, 0),
            new THREE.Vector2(footRight + topRight, height), new THREE.Vector2(footLeft + topLeft, height),
          ]);
          geometry = new THREE.ExtrudeGeometry(face, { depth: .16, bevelEnabled: false });
          const from = Math.min(footLeft, footLeft + topLeft), to = Math.max(footRight, footRight + topRight);
          geometry.translate(-(from + to) / 2, -height / 2, -.08);
        } else geometry = new THREE.BoxGeometry(width, height, .16);
        // On a wall that wears its elevation the unit is tinted glass over the drawing, so its drawn frame shows through.
        const glass = !free && worn.has(edgeFacing(outline.points, sheetAspect, edge));
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: tone(opening), roughness: .35, emissive: 0x000000, transparent: glass, opacity: glass ? .55 : 1 }));
        mesh.position.set(at.x + (free ? 0 : out.x * .06), y0 + sill + height / 2, at.y + (free ? 0 : out.y * .06));
        mesh.rotation.y = Math.atan2(-along.y, along.x);
        mesh.userData = { id: opening.id, floor: index, out: new THREE.Vector3(out.x, 0, out.y) };
        // Amber edges: this face is where the plan suggests, not where a drawing says.
        mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, frame?.arc ? 10 : 1), new THREE.LineBasicMaterial({ color: flagged ? 0xf59e0b : 0x1f2937 })));
        const breaks = opening.unit_details?.cornerDeg ? null : panelBreaks(opening.unit_details);
        const measured = breaks ? { acrossMm: breaks.map(n => n * 25.4), upMm: undefined } : read(outline).divisions?.[opening.id];
        if (measured && !frame?.arc && (!free || frame) && !flagged) {
          const frame = new THREE.MeshStandardMaterial({ color: 0x233749 });
          for (const n of measured.upMm ?? []) {
            const rise = n / 1000;
            if (rise <= 0 || rise >= height) continue;
            const l = footLeft + topLeft * rise / height, r = footRight + topRight * rise / height;
            if (r <= l) continue;
            const bar = new THREE.Mesh(new THREE.BoxGeometry(r-l,.045,.18), frame);
            const center = (Math.min(footLeft, footLeft+topLeft) + Math.max(footRight, footRight+topRight)) / 2;
            bar.position.set((r+l)/2-center, rise-height/2, 0);
            mesh.add(bar);
          }
          for (const n of measured.acrossMm ?? []) {
            const x = mirrored ? width - n/1000 : n/1000;
            if (x <= Math.max(footLeft,footLeft+topLeft) || x >= Math.min(footRight,footRight+topRight)) continue;
            const bar = new THREE.Mesh(new THREE.BoxGeometry(.045,height,.18), frame);
            bar.position.x = x-width/2;
            mesh.add(bar);
          }
        }
        // Presets describe the panel count. Equal divisions are schematic.
        if (opening.unit_details?.previewFrame?.arc) {
          const arc = opening.unit_details.previewFrame.arc;
          const radius = (arc.radiusMm+arc.innerMm)/2000;
          const trim = new THREE.MeshStandardMaterial({color:0x233749});
          for (const side of [-1,1]) {
            const rail = geometry.clone();
            rail.scale(1,.05/height,1);
            rail.translate(0,side*(height-.048)/2,0);
            const rim = new THREE.Mesh(rail, trim);
            rim.scale.set(1.002,1,1.002);
            mesh.add(rim);
          }
          for (const n of [0,...(measured?.acrossMm ?? []),arc.arcMm]) {
            const angle = (n/arc.arcMm-.5)*arc.sweep;
            const bar = new THREE.Mesh(new THREE.BoxGeometry(.048,height,(arc.radiusMm-arc.innerMm)/1000+.01),trim);
            bar.position.set(Math.sin(angle)*radius,0,-Math.cos(angle)*radius);
            bar.rotation.y=-angle;
            mesh.add(bar);
          }
        } else if (!lean && !opening.unit_details?.cornerDeg && !flagged) {
          const frame = new THREE.MeshStandardMaterial({ color: 0x233749 });
          const bar = (x: number, y: number, w: number, h: number) => {
            const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, .18), frame);
            part.position.set(x, y, 0);
            mesh.add(part);
          };
          for (const side of [-1, 1]) {
            bar(side * (width - .05) / 2, 0, .05, height);
            bar(0, side * (height - .05) / 2, width, .05);
          }
          if (!measured && ["Two fixed panels", "Sliding + fixed", "Sliding door"].includes(opening.unit_details?.configuration ?? "")) {
            bar(0, 0, .055, height);
          }
        }
        group.add(mesh);
        units.set(opening.id, [...(units.get(opening.id) ?? []), mesh]);
      };

      // Where each unit sits along its wall, in metres from the wall's start.
      type Spot = { opening: ProjectOpening; edge: number; at: number; width: number };
      const spots: Spot[] = [];
      // Wall ends already taken by a unit that turns the corner there.
      const taken = ring.map(() => ({ start: 0, end: 0 }));
      for (const opening of openings) {
        if (!onSheet(opening, outline)) continue;
        const pin = { x: Number(opening.pin_x), y: Number(opening.pin_y) };
        const hit = nearestPointOnOutline(outline.points, pin, sheetAspect);
        if (!hit) continue;
        const details = opening.unit_details;
        const width = Math.max(.3, (unitNominalSize(opening).widthIn ?? 36) * INCH);
        const measured = currentMeasurement(opening,read(outline).measured) ?? court?.members[opening.id] ?? currentMeasurement(opening,read(outline).estimates);
        if (measured && !inside.has(opening.id)) {
          const placed = {...opening,unit_details:{...details,previewFrame:measured.frame,previewProjection:measured.projection}};
          addFace(placed,hit.edge,0,width,details?.lean ?? null,false,place(measured.frame,sheetAspect));
          continue;
        }
        if (details?.previewFrame) {
          addFace(opening, hit.edge, 0, width, details.lean ?? null, false, place(details.previewFrame, sheetAspect));
          continue;
        }
        // A unit placed inside stands in the wall the plan draws there. With
        // none read, where it was put, square to the nearest outside wall.
        const own = insideWall(opening, outline);
        if (own) {
          addFace({ ...opening, unit_details: { ...details, previewFrame: { x: own.x, y: own.y, angle: own.angle, spanIn: width / INCH, suggested: true } } },
            hit.edge, 0, width, null, false, place(own, sheetAspect));
          continue;
        }
        if (inside.has(opening.id)) { addFace(opening, hit.edge, 0, width, null, true, place(pin, sheetAspect)); continue; }
        // A curved corner between two frames that stand inside the building.
        const joined = frames.get(opening.id);
        if (joined) { addFace({ ...opening, unit_details: { ...details, previewFrame: joined } }, hit.edge, 0, width, null, false, place(joined, sheetAspect)); continue; }
        const length = lengthOf(hit.edge), at = hit.t * length;
        // A unit turns a corner when its drawing says so, or, failing that,
        // when it is pinned so near a wall's end that a quarter of it or
        // more would hang past. The second is a reading of the plan and is
        // shown as one.
        const atStart = at < length / 2;
        const toEnd = atStart ? at : length - at;
        const over = width / 2 - toEnd;
        const other = atStart ? (hit.edge + count - 1) % count : (hit.edge + 1) % count;
        const turns = Math.abs(dirOf(hit.edge).cross(dirOf(other))) > .5;
        const stated = Boolean(details?.cornerDeg);
        if (turns && (stated || (drawnAt[opening.id] == null && !details?.lean && over > width * .25))) {
          // Stated corners have no leg lengths read yet, so they are halved.
          const own = Math.min(length, stated ? width / 2 : width - over);
          const far = Math.min(lengthOf(other), width - own);
          addFace(opening, hit.edge, atStart ? own / 2 : length - own / 2, own, null, !stated);
          addFace(opening, other, atStart ? lengthOf(other) - far / 2 : far / 2, far, null, !stated);
          const ownEnd = atStart ? "start" : "end", farEnd = atStart ? "end" : "start";
          taken[hit.edge][ownEnd] = Math.max(taken[hit.edge][ownEnd], own);
          taken[other][farEnd] = Math.max(taken[other][farEnd], far);
          continue;
        }
        // Where the elevation draws this unit along its side of the building,
        // on the wall of that side it reaches (the nearest, if several do).
        const u = drawnAt[opening.id];
        if (u !== undefined) {
          const dir = edgeFacing(outline.points, sheetAspect, hit.edge);
          let best: { edge: number; t: number; far: number } | undefined;
          for (let edge = 0; edge < count; edge++) {
            if (edgeFacing(outline.points, sheetAspect, edge) !== dir) continue;
            const ua = faceU(dir, box, outline.points[edge]), ub = faceU(dir, box, outline.points[(edge + 1) % count]);
            if (u < Math.min(ua, ub) - .01 || u > Math.max(ua, ub) + .01 || Math.abs(ub - ua) < 1e-6) continue;
            const t = Math.max(0, Math.min(1, (u - ua) / (ub - ua)));
            const far = ring[edge].clone().lerp(ring[(edge + 1) % count], t).distanceTo(place(pin, sheetAspect));
            if (!best || far < best.far) best = { edge, t, far };
          }
          if (best) {
            const room = lengthOf(best.edge);
            addFace(opening, best.edge, Math.max(Math.min(width, room) / 2, Math.min(room - Math.min(width, room) / 2, best.t * room)), width, details?.lean ?? null, false);
            continue;
          }
        }
        spots.push({ opening, edge: hit.edge, at, width });
      }
      // Plan marks stand closer together than the units are wide, so units
      // on one wall are eased apart until they clear each other, as far as
      // the wall's length allows.
      for (const edge of new Set(spots.map(spot => spot.edge))) {
        const row = spots.filter(spot => spot.edge === edge).sort((left, right) => left.at - right.at);
        const from = taken[edge].start, to = lengthOf(edge) - taken[edge].end;
        const gap = Math.max(0, Math.min(.15, (to - from - row.reduce((sum, spot) => sum + spot.width, 0)) / (row.length + 1)));
        row.forEach((spot, i) => { spot.at = Math.max(spot.at, (i ? row[i - 1].at + row[i - 1].width / 2 : from) + gap + spot.width / 2); });
        for (let i = row.length - 1; i >= 0; i--) {
          row[i].at = Math.min(row[i].at, (i < row.length - 1 ? row[i + 1].at - row[i + 1].width / 2 : to) - gap - row[i].width / 2);
        }
      }
      for (const { opening, edge, at, width } of spots) addFace(opening, edge, at, width, opening.unit_details?.lean ?? null, false);
      for (const panel of panels) panel.draw(panel.cuts.length ? cutWall(panel,y0,panel.cuts) : undefined);
    });

    const camera = new THREE.PerspectiveCamera(42, 1, .1, reach * 20);
    const controls = new OrbitControls(camera, renderer.domElement);
    camera.position.copy(view.current?.position ?? new THREE.Vector3(reach * .68, reach * .38 + total, reach * 1.16));
    controls.target.copy(view.current?.target ?? new THREE.Vector3(0, total / 2, 0));
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - .02;
    controls.minDistance = reach * .2;
    controls.maxDistance = reach * 4;

    const size = () => {
      const width = node.clientWidth || 320, height = node.clientHeight || 320;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      // Keep the full facade visible on a portrait screen.
      camera.zoom = Math.min(1, camera.aspect / 1.32);
      camera.updateProjectionMatrix();
    };
    size();
    frameFloor.current = () => {
      // Step back or in until the floor shown fills the frame, from
      // whichever side it is being looked at. The floors beside it stay in view, faint.
      const box = new THREE.Box3();
      const floor = groups.current[live.current.level ?? 0];
      if (floor) box.expandByObject(floor);
      if (box.isEmpty()) return;
      controls.minDistance = 0;
      controls.maxDistance = Infinity;
      const side = camera.position.clone().sub(controls.target);
      box.getCenter(controls.target);
      camera.position.copy(controls.target).add(side);
      controls.update();
      for (let pass = 0; pass < 5; pass++) {
        camera.updateMatrixWorld();
        let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
        for (let corner = 0; corner < 8; corner++) {
          const spot = new THREE.Vector3(corner & 1 ? box.max.x : box.min.x, corner & 2 ? box.max.y : box.min.y, corner & 4 ? box.max.z : box.min.z).project(camera);
          left = Math.min(left, spot.x); right = Math.max(right, spot.x); low = Math.min(low, spot.y); high = Math.max(high, spot.y);
        }
        const away = camera.position.clone().sub(controls.target);
        const half = away.length() * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / camera.zoom;
        controls.target.add(new THREE.Vector3((left + right) / 2 * half * camera.aspect, (low + high) / 2 * half, 0).applyQuaternion(camera.quaternion));
        camera.position.copy(controls.target).addScaledVector(away, Math.max(right - left, high - low) / 2 / .88);
        controls.update();
      }
      // Then lean in towards the picked unit, with most of its floor still around it.
      const own = units.get(live.current.pickedId ?? "")?.[0];
      if (!own || own.userData.floor !== (live.current.level ?? 0)) return;
      own.geometry.computeBoundingSphere();
      const away = camera.position.clone().sub(controls.target);
      // A small unit on a long building needs a closer look than a big one on a small building.
      const spot = own.getWorldPosition(new THREE.Vector3());
      const near = THREE.MathUtils.clamp(own.geometry.boundingSphere!.radius * 14 / away.length(), .42, .76);
      controls.target.lerp(spot, Math.min(.85, (1 - near) * 1.6));
      camera.position.copy(controls.target).addScaledVector(away, near);
      controls.update();
    };
    aim.current = id => {
      const mesh = id ? units.get(id)?.[0] : undefined;
      if (card) {
        // The whole level, from the side the unit is on.
        const from = ((mesh?.userData.out as THREE.Vector3 | undefined) ?? new THREE.Vector3(0, 0, 1)).clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), .5);
        controls.target.set(0, total / 2, 0);
        camera.position.copy(controls.target).addScaledVector(from, reach * 1.02);
        camera.position.y += reach * .72;
        controls.update();
        frameFloor.current?.();
        return;
      }
      controls.reset();
      size();
      if (ghost) {
        for (const [key,parts] of units) for (const part of parts) part.visible = !mesh || key===id;
        for (const surface of pickable) surface.visible = !mesh;
      }
      if (mesh) {
        const box = new THREE.Box3().setFromObject(mesh);
        box.getCenter(controls.target);
        const distance = box.getSize(new THREE.Vector3()).length() * (ghost ? 1.55 : 1.9) * camera.zoom / Math.min(1, camera.aspect);
        controls.minDistance = .5;
        camera.position.copy(controls.target).addScaledVector(mesh.userData.out, distance);
        camera.position.y += distance * (ghost ? .32 : .12);
      } else {
        controls.minDistance = reach * .2;
        camera.position.set(reach * .68, reach * .38 + total, reach * 1.16);
        controls.target.set(0, total / 2, 0);
      }
      controls.update();
    };
    const watch = new ResizeObserver(() => { size(); if (card) aim.current?.(aimed.current?.id); stale.current = true; });
    watch.observe(node);

    // A tap picks; a drag turns the model. Told apart by how far the finger moved.
    const ray = new THREE.Raycaster();
    let down: { x: number; y: number } | undefined;
    const onDown = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY }; };
    const onUp = (event: PointerEvent) => {
      if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return;
      const frame = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2((event.clientX - frame.left) / frame.width * 2 - 1, -(event.clientY - frame.top) / frame.height * 2 + 1), camera);
      const shown = (object: THREE.Object3D) => object.visible && groups.current[object.userData.floor as number]?.visible !== false;
      if (live.current.placing) {
        // A wall takes the unit; a floor does too, but only with that storey
        // shown alone, so a tap on the roof never puts a unit indoors.
        const hit = ray.intersectObjects(pickable.filter(mesh => shown(mesh) && (mesh.userData.wall || live.current.level !== null)), false)[0];
        if (!hit) return;
        const floor = hit.object.userData.floor as number;
        const sheetAspect = floors[floor].outline.page_aspect || aspect;
        live.current.onPlace(floor, { x: hit.point.x / scale + cx, y: (hit.point.z / scale + cz) / sheetAspect }, !hit.object.userData.wall);
        return;
      }
      if (card) {
        // A small window is hard to hit with a finger: the nearest one wins.
        let best: string | undefined, near = 30;
        for (const [id, parts] of units) for (const part of parts) {
          if (part.userData.floor !== live.current.level) continue;
          const spot = part.getWorldPosition(new THREE.Vector3()).project(camera);
          const gap = Math.hypot((spot.x + 1) / 2 * frame.width + frame.left - event.clientX, (1 - spot.y) / 2 * frame.height + frame.top - event.clientY);
          if (gap < near) { near = gap; best = id; }
        }
        if (best) live.current.onPick(best);
        return;
      }
      // The nearest wall or roof blocks a hit on the far side.
      const first = ray.intersectObjects([
        ...[...units.values()].flat().filter(shown), ...(ghost ? [] : pickable.filter(shown)),
        ...whole.current.filter(object => object.visible),
      ], false)[0];
      live.current.onPick(first?.object.userData.id as string | undefined);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);

    if (card) {
      // A finger moving up or down scrolls the card; sideways turns the building.
      renderer.domElement.style.touchAction = "pan-y";
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.addEventListener("change", () => { stale.current = true; });
    }
    const fade = () => groups.current.forEach((group, index) => {
      const level = live.current.level ?? 0, here = index === level;
      group.visible = Math.abs(index - level) <= 1;
      group.traverse(object => {
        const { material, userData } = object as THREE.Mesh;
        for (const paint of material ? [material].flat() : []) {
          const full = paint.userData.full ??= paint.opacity;
          paint.transparent = true;
          const picked = !!userData.id && userData.id === live.current.pickedId;
          paint.opacity = userData.id ? (picked ? (here ? 1 : .75) : here ? .6 : .22) : full * (here ? 1 : .22);
          paint.depthWrite = here && !!userData.id;
        }
      });
    });
    let frame = 0;
    const draw = () => {
      if (card) {
        controls.update();
        if (stale.current) { stale.current = false; fade(); renderer.render(scene, camera); }
        frame = requestAnimationFrame(draw);
        return;
      }
      groups.current.forEach((group, index) => { group.visible = live.current.level === null || live.current.level === index; });
      for (const object of whole.current) object.visible = !ghost && live.current.level === null;
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(draw);
    };
    stale.current = true;
    draw();
    return () => {
      view.current = { position: camera.position.clone(), target: controls.target.clone() };
      cancelAnimationFrame(frame);
      watch.disconnect();
      aim.current = undefined;
      frameFloor.current = undefined;
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const material of [mesh.material].flat()) {
          (material as THREE.MeshStandardMaterial | undefined)?.map?.dispose();
          (material as THREE.Material | undefined)?.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      units.clear();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a card never becomes a map
  }, [floors, openings, skins]);

  useEffect(() => {
    if (focus && !(card && aimed.current === focus)) aim.current?.(focus.id);
    aimed.current = focus;
  }, [focus, floors, openings, skins, card]);
  useEffect(() => { if (card) frameFloor.current?.(); }, [card, level]);

  // The picked unit glows; done outside the build so a tap never rebuilds the scene.
  useEffect(() => {
    for (const [id, faces] of meshes.current) {
      const opening = openings.find(row => row.id === id);
      for (const mesh of faces) {
        const material = mesh.material as THREE.MeshStandardMaterial;
        if (card) {
          // The fill says how far along it is; the orange edge says it is the
          // picked one, drawn over whatever stands in front. A lighter shade of
          // the same color was easy to miss (Matt, 2026-12-24).
          const picked = id === pickedId;
          material.color.setHex(STAGE_COLORS[stages?.get(id) ?? "waiting"][picked ? 1 : 0]);
          material.emissive.copy(material.color).multiplyScalar(picked ? .3 : 0);
          const old = mesh.getObjectByName("edge") as THREE.Mesh | undefined;
          if (old) { mesh.remove(old); (old.material as THREE.Material).dispose(); }
          mesh.traverse(part => {
            part.renderOrder = picked ? part === mesh ? 6 : 7 : 0;
            for (const paint of [(part as THREE.Mesh).material ?? []].flat()) paint.depthTest = !picked;
          });
          if (picked) {
            const size = new THREE.Vector3();
            mesh.geometry.computeBoundingBox();
            mesh.geometry.boundingBox!.getSize(size);
            const edge = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: COLORS.picked, depthTest: false, side: THREE.DoubleSide }));
            edge.name = "edge";
            edge.renderOrder = 5;
            edge.scale.set(1 + .7 / Math.max(.3, size.x), 1 + .7 / Math.max(.3, size.y), 1);
            mesh.add(edge);
          }
          continue;
        }
        material.color.setHex(id === pickedId ? COLORS.picked : opening ? tone(opening) : COLORS.open);
        material.emissive.setHex(id === pickedId ? 0x662200 : 0x000000);
      }
    }
    stale.current = true;
  }, [pickedId, openings, floors, skins, card, stages]);

  if (failed) return <p className="muted">This device could not draw the 3D model.</p>;
  return <div ref={host} data-testid="job-model-3d" data-placing={placing || undefined}
    style={{ height: card ? "100%" : "clamp(260px, 46svh, 540px)", borderRadius: card ? 0 : 12, overflow: "hidden", background: card ? undefined : "linear-gradient(#e9eef5, #c9d1dc)", touchAction: card ? "pan-y" : "none", cursor: placing ? "crosshair" : undefined }}/>;
}
