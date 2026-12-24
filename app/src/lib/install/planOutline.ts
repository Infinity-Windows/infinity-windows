import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist";

/**
 * Find the building's outline on a floor-plan sheet from the sheet's own
 * linework, with no AI and no tracing by hand.
 *
 * Tried first on two real plansets (Black Desert and ESH 18, 2026-12-01),
 * and the obvious reading failed on both: taking everything drawn as
 * "building" returns the patios, the site contours and the legend along with
 * the house. What does separate a building is how its WALLS are drawn: a
 * heavier pen than anything else, or a grey fill. So the sheet is split into
 * pen weights and fill tones, each one is tried as "the walls", and the one
 * whose shape the opening marks sit along the edge of wins. Windows live in
 * exterior walls, which is what makes the marks a fair judge.
 *
 * Everything is in the sheet's normalized 0–1 space, the same space as an
 * opening's pin, so a result drops straight into project_plan_outlines.
 */
export type PlanSegment = {
  x1: number; y1: number; x2: number; y2: number;
  /** A filled shape's edge, or a pen stroke. */
  fill: boolean;
  /** Pen width in points on the page; 0 for a fill. */
  width: number;
  /** "#rrggbb" of the pen or the fill, when the sheet says. */
  color: string;
  /** A curve, taken as its chord. */
  curve?: boolean;
};
export type PlanPoint = { x: number; y: number };
export type PlanShape = {
  points: PlanPoint[];
  /** How well the opening marks sit along this shape's edge: one per mark
   * on the edge itself, falling to nothing a few percent of the sheet away. */
  anchors: number;
  /** Share of the sheet the shape covers, 0–1. */
  area: number;
};
export type PlanOutlineReading = {
  /** Which linework was taken as walls, e.g. "pen 1.58+" or "fill #bababa". */
  layer: string;
  /** The building's masses, the one with the most marks first. */
  shapes: PlanShape[];
  /** The shapes' mark scores together. */
  anchors: number;
};

type Transform = [number, number, number, number, number, number];
const compose = ([a, b, c, d, e, f]: Transform, [g, h, i, j, k, l]: Transform): Transform =>
  [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

/** Every straight run of a sheet's vector linework, with the pen that drew it. */
export async function readPlanSegments(page: PDFPageProxy): Promise<PlanSegment[]> {
  const viewport = page.getViewport({ scale: 1 });
  const { fnArray, argsArray } = await page.getOperatorList();
  type State = { transform: Transform; width: number; stroke: string; fillColor: string };
  let state: State = { transform: [1, 0, 0, 1, 0, 0], width: 1, stroke: "#000000", fillColor: "#000000" };
  const stack: State[] = [];
  const segments: PlanSegment[] = [];
  for (let index = 0; index < fnArray.length; index++) {
    const op = fnArray[index];
    const args = argsArray[index];
    if (op === OPS.save) stack.push(state);
    else if (op === OPS.restore) state = stack.pop() ?? state;
    else if (op === OPS.transform) state = { ...state, transform: compose(state.transform, args as Transform) };
    else if (op === OPS.setLineWidth) state = { ...state, width: Number(args[0]) || 0 };
    else if (op === OPS.setStrokeRGBColor) state = { ...state, stroke: String(args[0]) };
    else if (op === OPS.setFillRGBColor) state = { ...state, fillColor: String(args[0]) };
    else if (op === OPS.constructPath && args[0] !== OPS.endPath) {
      const data = args[1]?.[0] as ArrayLike<number> | undefined;
      if (!data) continue;
      const [a, b, c, d, e, f] = state.transform;
      const point = (x: number, y: number) => {
        const [vx, vy] = viewport.convertToViewportPoint(a * x + c * y + e, b * x + d * y + f);
        return { x: vx / viewport.width, y: vy / viewport.height };
      };
      const fill = args[0] !== OPS.stroke && args[0] !== OPS.closeStroke;
      const paint = {
        fill, color: fill ? state.fillColor : state.stroke,
        width: fill ? 0 : state.width * Math.sqrt(Math.abs(a * d - b * c)),
      };
      let at: PlanPoint | undefined, start: PlanPoint | undefined;
      const lineTo = (to: PlanPoint, curve = false) => {
        if (at) segments.push({ x1: at.x, y1: at.y, x2: to.x, y2: to.y, ...paint, ...(curve ? { curve } : {}) });
        at = to;
      };
      // pdfjs packs a path as op codes followed by their numbers: 0 move,
      // 1 line, 2 cubic, 3 quadratic, 4 close. A curve is taken as its chord;
      // walls are straight and the grid is coarse.
      for (let i = 0; i < data.length;) {
        const code = data[i++];
        if (code === 0) { at = start = point(data[i], data[i + 1]); i += 2; }
        else if (code === 1) { lineTo(point(data[i], data[i + 1])); i += 2; }
        else if (code === 2) { lineTo(point(data[i + 4], data[i + 5]), true); i += 6; }
        else if (code === 3) { lineTo(point(data[i + 2], data[i + 3]), true); i += 4; }
        else if (code === 4 && start) lineTo(start);
      }
    }
  }
  return segments;
}

/** Cells along the sheet's long side. */
const GRID = 480;
/** How far walls are thickened to bridge the gaps windows and doors leave:
 * twice this, about a tenth of the sheet. */
const BRIDGE = 24;
/** How far from a shape's edge a mark may sit and still speak for it. On the
 * Building 3 plan the tags stand off the wall by a few percent of the sheet,
 * so nearness is scored on a slope out to this many cells, not as a cut-off. */
const NEAR = 18;

/** Thicken every inked cell into a square of side 2r+1 (two running-count passes). */
function grow(src: Uint8Array, w: number, h: number, r: number) {
  const pass = (from: Uint8Array, stride: number, lines: number, length: number, lineStep: number) => {
    const to = new Uint8Array(from.length);
    for (let line = 0; line < lines; line++) {
      const base = line * lineStep;
      let count = 0;
      for (let i = -r; i < length; i++) {
        if (i + r < length) count += from[base + (i + r) * stride];
        if (i - r - 1 >= 0) count -= from[base + (i - r - 1) * stride];
        if (i >= 0) to[base + i * stride] = count > 0 ? 1 : 0;
      }
    }
    return to;
  };
  return pass(pass(src, 1, h, w, w), w, w, h, 1);
}
const flip = (src: Uint8Array) => src.map(cell => 1 - cell);
/** Wear r cells off every edge: thickening the empty paper instead. */
const shrink = (src: Uint8Array, w: number, h: number, r: number) => flip(grow(flip(src), w, h, r));

/** Walk the outer edge of one labelled shape. */
function contour(labels: Int32Array, w: number, h: number, label: number, start: number): PlanPoint[] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === label;
  // Moore neighbourhood, clockwise from west.
  const dx = [-1, -1, 0, 1, 1, 1, 0, -1], dy = [0, -1, -1, -1, 0, 1, 1, 1];
  const sx = start % w, sy = Math.floor(start / w);
  const points: PlanPoint[] = [];
  let x = sx, y = sy, dir = 0;
  for (let guard = 0; guard < w * h * 4; guard++) {
    points.push({ x, y });
    let found = -1;
    for (let turn = 0; turn < 8; turn++) {
      const d = (dir + turn) % 8;
      if (at(x + dx[d], y + dy[d])) { found = d; break; }
    }
    if (found < 0) break;
    x += dx[found]; y += dy[found];
    // Start the next look just past the cell we came from.
    dir = (found + 5) % 8;
    if (x === sx && y === sy) break;
  }
  return points;
}

/** Douglas–Peucker on a closed ring. */
function simplify(ring: PlanPoint[], tolerance: number): PlanPoint[] {
  if (ring.length < 4) return ring;
  // Split at the point farthest from the start so neither half is degenerate.
  let far = 0, best = -1;
  for (let i = 1; i < ring.length; i++) {
    const d = (ring[i].x - ring[0].x) ** 2 + (ring[i].y - ring[0].y) ** 2;
    if (d > best) { best = d; far = i; }
  }
  const run = (points: PlanPoint[]): PlanPoint[] => {
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    const stack: [number, number][] = [[0, points.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      const ax = points[a].x, ay = points[a].y, bx = points[b].x - ax, by = points[b].y - ay;
      const length = Math.hypot(bx, by) || 1;
      let worst = 0, index = -1;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs((points[i].x - ax) * by - (points[i].y - ay) * bx) / length;
        if (d > worst) { worst = d; index = i; }
      }
      if (worst > tolerance && index > 0) { keep[index] = 1; stack.push([a, index], [index, b]); }
    }
    return points.filter((_, i) => keep[i]);
  };
  const first = run(ring.slice(0, far + 1));
  const second = run([...ring.slice(far), ring[0]]);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

/**
 * Plans are drawn square. Walls that come out a cell off true are pulled
 * onto the axis they nearly follow; a wall drawn at an angle is left alone.
 */
function squareUp(ring: PlanPoint[]): PlanPoint[] {
  const n = ring.length;
  if (n < 4) return ring;
  const kind = ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    const angle = Math.abs(Math.atan2(b.y - a.y, b.x - a.x));
    return Math.min(angle, Math.PI - angle) < .14 ? "h" : Math.abs(angle - Math.PI / 2) < .14 ? "v" : "free";
  });
  const level = ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    return kind[i] === "h" ? (a.y + b.y) / 2 : kind[i] === "v" ? (a.x + b.x) / 2 : 0;
  });
  const out = ring.map((point, i) => {
    const next = { ...point };
    for (const edge of [(i + n - 1) % n, i]) {
      if (kind[edge] === "h") next.y = level[edge];
      if (kind[edge] === "v") next.x = level[edge];
    }
    return next;
  });
  // Squaring can leave a point on the straight line between its neighbours.
  return out.filter((point, i) => {
    const a = out[(i + n - 1) % n], b = out[(i + 1) % n];
    return Math.abs((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)) > 1e-6;
  });
}

const channels = (color: string) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  return hex ? [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) : null;
};
/** Pen and poché are black or grey. A coloured line is somebody's markup. */
const neutral = (color: string) => {
  const rgb = channels(color);
  return !rgb || Math.max(...rgb) - Math.min(...rgb) < 40;
};
const tone = (color: string) => {
  const rgb = channels(color);
  return rgb ? (rgb[0] + rgb[1] + rgb[2]) / 3 : 0;
};

/** The ways this sheet might have drawn its walls, as [name, segments]. */
function wallLayers(segments: readonly PlanSegment[]) {
  const length = (s: PlanSegment) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  const layers: [string, PlanSegment[]][] = [];
  const fills = new Map<string, PlanSegment[]>();
  const pens = new Map<number, number>();
  for (const s of segments) {
    if (!neutral(s.color)) continue;
    if (s.fill) {
      // White fills are masks laid under text, not walls.
      if (tone(s.color) < 236) fills.set(s.color, [...(fills.get(s.color) ?? []), s]);
    } else if (tone(s.color) < 110) {
      const width = Math.round(s.width * 100) / 100;
      pens.set(width, (pens.get(width) ?? 0) + length(s));
    }
  }
  for (const [color, rows] of fills) {
    if (rows.reduce((sum, s) => sum + length(s), 0) > .5) layers.push([`fill ${color}`, rows]);
  }
  // The heaviest few pens that drew a real amount of line, each tried as
  // "this weight and heavier".
  const heavy = [...pens].filter(([, total]) => total > .5).map(([width]) => width).sort((a, b) => b - a).slice(0, 5);
  for (const width of heavy) {
    layers.push([`pen ${width}+`, segments.filter(s => !s.fill && neutral(s.color) && tone(s.color) < 110 && s.width >= width - .005)]);
  }
  return layers;
}

function shapesOf(segments: readonly PlanSegment[], anchors: readonly PlanPoint[], w: number, h: number, bridge = BRIDGE): PlanShape[] {
  const ink = new Uint8Array(w * h);
  for (const { x1, y1, x2, y2 } of segments) {
    // A rule that runs most of the sheet is its border or title block,
    // never a wall.
    if (Math.abs(x2 - x1) > .8 || Math.abs(y2 - y1) > .8) continue;
    const ax = x1 * (w - 1), ay = y1 * (h - 1), bx = x2 * (w - 1), by = y2 * (h - 1);
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(ax + (bx - ax) * i / steps), y = Math.round(ay + (by - ay) * i / steps);
      if (x >= 0 && y >= 0 && x < w && y < h) ink[y * w + x] = 1;
    }
  }
  const sealed = grow(ink, w, h, bridge);

  // Empty paper, reached from the sheet's edge.
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0, tail = 0;
  const seed = (i: number) => { if (!sealed[i] && !outside[i]) { outside[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (head < tail) {
    const i = queue[head++], x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < w * (h - 1)) seed(i + w);
  }
  // Take the thickening back off so the edge lands on the wall again, then
  // wear away what was only ever a line (a section mark, a stray rule).
  const solid = grow(shrink(flip(outside), w, h, bridge + 2), w, h, 2);

  const labels = new Int32Array(w * h);
  const found: { label: number; start: number; cells: number }[] = [];
  for (let i = 0; i < solid.length; i++) {
    if (!solid[i] || labels[i]) continue;
    const label = found.length + 1;
    let cells = 0;
    head = tail = 0;
    labels[i] = label; queue[tail++] = i;
    while (head < tail) {
      const j = queue[head++], x = j % w;
      cells++;
      for (const k of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) {
        if (k >= 0 && k < solid.length && solid[k] && !labels[k]) { labels[k] = label; queue[tail++] = k; }
      }
    }
    found.push({ label, start: i, cells });
  }

  // A mark speaks for a shape by how near the shape's EDGE passes: from a
  // mark on paper, the nearest cell of the shape; from one inside a shape,
  // the nearest paper. One deep inside, or far off, says nothing.
  const hits = new Map<number, number>();
  for (const anchor of anchors) {
    const cx = Math.round(anchor.x * (w - 1)), cy = Math.round(anchor.y * (h - 1));
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
    const own = labels[cy * w + cx];
    const nearest = new Map<number, number>();
    for (let y = Math.max(0, cy - NEAR); y <= Math.min(h - 1, cy + NEAR); y++) {
      for (let x = Math.max(0, cx - NEAR); x <= Math.min(w - 1, cx + NEAR); x++) {
        const label = labels[y * w + x];
        if (label === own) continue;
        const key = own || label, distance = Math.hypot(x - cx, y - cy);
        if (distance < (nearest.get(key) ?? Infinity)) nearest.set(key, distance);
      }
    }
    for (const [label, distance] of nearest) hits.set(label, (hits.get(label) ?? 0) + Math.max(0, 1 - distance / NEAR));
  }

  return found
    .filter(shape => shape.cells > w * h * .003)
    .map(shape => {
      const ring = squareUp(simplify(contour(labels, w, h, shape.label, shape.start), 1.6));
      return {
        points: ring.map(point => ({ x: point.x / (w - 1), y: point.y / (h - 1) })),
        anchors: hits.get(shape.label) ?? 0,
        area: shape.cells / (w * h),
      };
    })
    .filter(shape => shape.points.length >= 3 && shape.anchors > 0)
    .map(shape => ({ ...shape, anchors: Math.round(shape.anchors * 10) / 10 }))
    .sort((a, b) => b.anchors - a.anchors || b.area - a.area);
}

/**
 * Every reading of the sheet that puts opening marks along a building's
 * edge, best first. `anchors` are where the plan's opening marks sit;
 * `pageAspect` is the sheet's height over its width. An empty list means the
 * sheet has no linework that reads as walls (a scan, or no marks on it).
 */
export function findPlanOutlines(
  segments: readonly PlanSegment[],
  anchors: readonly PlanPoint[],
  pageAspect: number,
): PlanOutlineReading[] {
  const w = pageAspect <= 1 ? GRID : Math.max(8, Math.round(GRID / pageAspect));
  const h = pageAspect <= 1 ? Math.max(8, Math.round(GRID * pageAspect)) : GRID;
  return wallLayers(segments)
    .map(([layer, rows]) => {
      const all = shapesOf(rows, anchors, w, h);
      // A corner of the legend with one stray number beside it is not a
      // second building.
      const shapes = all.filter(shape => shape.anchors >= Math.max(1.5, all[0].anchors * .15));
      return { layer, shapes, anchors: shapes.reduce((sum, shape) => sum + shape.anchors, 0) };
    })
    .filter(reading => reading.shapes.length > 0)
    // Most marks on an edge wins; between equals, the tighter shape, since
    // a looser one has swallowed something that is not building.
    .sort((a, b) => b.anchors - a.anchors ||
      a.shapes.reduce((sum, s) => sum + s.area, 0) - b.shapes.reduce((sum, s) => sum + s.area, 0));
}

// The first pass seals gaps in all directions. That also seals recesses
// across diagonal walls. Retry on the same layer with measured glazing and
// collinear wall returns supplying the missing ink instead.
export function refinePerimeter(
  page: {lines: readonly PlanSegment[]; width:number; height:number; scale:number},
  reading: PlanOutlineReading, pins: readonly PlanPoint[],
  frames: readonly import("./planFrames").PlanFrame[],
) {
  const original = reading.shapes[0];
  const straight = frames.filter(f => !f.arc);
  if (straight.length < 3 || reading.shapes.length !== 1) return original;
  const ink = wallLayers(page.lines).find(([key]) => key === reading.layer)?.[1].slice();
  if (!ink) return original;
  const w = page.width * page.scale / 6, h = page.height * page.scale / 6;
  const segment = (x:number,y:number,X:number,Y:number) => ({
    x1:x/w, y1:y/h, x2:X/w, y2:Y/h, fill:false, color:"#000000", width:0,
  });
  for (const f of straight) {
    const dx=Math.cos(f.angle)*f.spanIn/2, dy=Math.sin(f.angle)*f.spanIn/2;
    ink.push(segment(f.x*w-dx,f.y*h-dy,f.x*w+dx,f.y*h+dy));
  }
  const withGlass=ink.slice();
  // Group parallel strokes by their signed offset in physical inches.
  const runs = new Map<string,{lo:number;hi:number;c:number;s:number;offset:number}[]>();
  for (const edge of ink) {
    const x=edge.x1*w, y=edge.y1*h, X=edge.x2*w, Y=edge.y2*h;
    if (Math.hypot(X-x,Y-y)<8) continue;
    const angle=(Math.atan2(Y-y,X-x)+2.25*Math.PI)%Math.PI-Math.PI/4;
    const c=Math.cos(angle), s=Math.sin(angle), offset=c*y-s*x;
    const key=Math.round(angle*500)+"/"+Math.round(offset/2);
    const group=runs.get(key) ?? [];
    const a=c*x+s*y, b=c*X+s*Y;
    group.push({lo:Math.min(a,b), hi:Math.max(a,b), c,s,offset});
    runs.set(key,group);
  }
  for (const group of runs.values()) {
    group.sort((a,b)=>a.lo-b.lo);
    let last=group[0];
    for (const next of group.slice(1)) {
      const {hi,c,s,offset}=last;
      if (next.lo-hi>5 && next.lo-hi<300)
        ink.push(segment(c*hi-s*offset,s*hi+c*offset,c*next.lo-s*offset,s*next.lo+c*offset));
      if (next.hi>hi) last=next;
    }
  }
  const cols=Math.round(GRID*Math.min(1,w/h)), rows=Math.round(GRID*Math.min(1,h/w));
  // Reject partial traces (e.g. a missing garage wing), even if they put
  // more labels on the boundary. Never pull a measured frame to a wall.
  function distance(shape:PlanShape, f:PlanPoint, width=w, height=h) {
    return Math.min(...shape.points.map((a,i)=>{
      const b=shape.points[(i+1)%shape.points.length];
      const dx=(b.x-a.x)*width,dy=(b.y-a.y)*height,x=(f.x-a.x)*width,y=(f.y-a.y)*height;
      const t=Math.max(0,Math.min(1,(x*dx+y*dy)/(dx*dx+dy*dy||1)));
      return Math.hypot(x-t*dx,y-t*dy);
    }));
  }
  const baseline=straight.map(f=>distance(original,f));
  let best=original, gain=0;
  // Compare the evidence alone too. Two aligned walls can flank a genuine recess.
  for (const [layer,radius] of [[withGlass,18],[withGlass,5],[ink,11],[ink,9],[ink,5]] as const) {
    const candidate=shapesOf(layer,pins,cols,rows,radius)[0];
    if (!candidate || candidate.area<original.area*.88 || candidate.area>original.area*1.08 ||
        candidate.anchors<original.anchors*.9) continue;
    // A smaller seal may leak into an entire room without changing the
    // total area much. Limit local corrections to the first seal's radius.
    if (candidate.points.some(p=>distance(original,p,cols,rows)>BRIDGE)) continue;
    const gaps=straight.map(f=>distance(candidate,f));
    if (gaps.some((g,i)=>g>baseline[i]+24)) continue;
    const improvement=gaps.reduce((sum,g,i)=>sum+Math.min(48,baseline[i])-Math.min(48,g),0);
    if (improvement>gain && improvement>straight.length) {
      gain=improvement;
      best=candidate;
    }
  }
  return best;
}

/**
 * Feet on the ground for one inch on paper, read from a sheet's scale note
 * ("1/8" = 1'-0""). When a sheet names several, the plan is the smallest:
 * Building 3's floor-plan sheets carry an enlarged restroom plan at 1/4"
 * beside the 1/8" plan, and it is always the detail that is drawn larger.
 * Null when the sheet names none.
 */
export function planScaleFeetPerInch(text: string): number | null {
  const found = new Set<number>();
  for (const match of text.matchAll(/(\d+)(?:\s*\/\s*(\d+))?\s*(?:"|”|''|IN\.?)\s*=\s*1\s*['’]\s*-?\s*0?\s*(?:"|”)?/gi)) {
    const inches = Number(match[1]) / (match[2] ? Number(match[2]) : 1);
    if (inches > 0 && inches <= 3) found.add(Math.round(1 / inches * 1000) / 1000);
  }
  return found.size ? Math.max(...found) : null;
}

/**
 * The outline's longer side in metres, which is the calibration the 3D map
 * takes (`features.fitview.longSideM`). Measured the way the map measures
 * it: x across the sheet, y stretched by the sheet's aspect.
 */
export function planLongSideMetres(points: readonly PlanPoint[], pageAspect: number, pageWidthPt: number, feetPerInch: number) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y * pageAspect);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return span * pageWidthPt / 72 * feetPerInch * .3048;
}
