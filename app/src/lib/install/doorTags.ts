import type { PDFPageProxy } from "pdfjs-dist";
import { findPlanOutlines, planScaleFeetPerInch, readPlanSegments, type PlanPoint, type PlanSegment } from "./planOutline";

type Page = { width: number; height: number; scale: number };
export type DoorTag = { mark: string; sheet: number; x: number; y: number; outside: boolean; /** The sheet's size in feet. */ feet: [number, number] };
type Claim = { sheet: number; x: number; y: number; kind?: string | null; widthMm?: number | null; heightMm?: number | null };

/** How far from an outside wall its door's number is printed, and a crew mark from the door it is for, in feet. */
const WALL = 3.2, CLAIM = 9;

/**
 * Door numbers as an architect prints them: a number in a ring or a capsule.
 * Wall types, windows and details sit in squares, hexagons and triangles, and
 * a room's number stands bare beside its name, so the ring tells them apart.
 */
export function doorTags(texts: readonly (PlanPoint & { text: string })[], lines: readonly PlanSegment[],
  outline: readonly PlanPoint[], sheet: number, page: Page): DoorTag[] {
  const w = page.width, h = page.height, foot = 72 / page.scale;
  const gap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const box = (points: number[][]) => {
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const left = Math.min(...xs), top = Math.min(...ys), wide = Math.max(...xs) - left, high = Math.max(...ys) - top;
    const short = Math.min(wide, high), long = Math.max(wide, high);
    return short >= 7 && short <= 32 && long <= short * 3.2 ? [{ x: left + wide / 2, y: top + high / 2, w: wide, h: high }] : [];
  };
  // A ring comes as one closed run of short strokes or curves, a capsule often as two half circles and two lines.
  const rings: { x: number; y: number; w: number; h: number }[] = [], caps: { points: number[][]; across: number }[] = [];
  for (let i = 0; i < lines.length;) {
    const points = [[lines[i].x1 * w, lines[i].y1 * h]];
    let curves = 0, count = 0;
    do {
      const to = [lines[i].x2 * w, lines[i].y2 * h];
      // Some drafting programs leave a stroke of no length where a curve starts or ends.
      if (gap(to, points[points.length - 1]) > .05) { points.push(to); curves += lines[i].curve ? 1 : 0; count++; }
      i++;
    }
    while (i < lines.length && gap([lines[i].x1 * w, lines[i].y1 * h], points[points.length - 1]) < .05);
    const first = points[0], last = points[points.length - 1], across = gap(first, last);
    if (across < .5 ? count >= 8 || curves >= 2 : false) rings.push(...box(points));
    else if (curves === count && across >= 7 && across <= 32) {
      const deep = Math.max(...points.map(p => Math.abs((last[0] - first[0]) * (p[1] - first[1]) - (last[1] - first[1]) * (p[0] - first[0])) / across));
      if (deep > across * .35 && deep < across * .65) caps.push({ points, across });
    }
  }
  caps.forEach((a, i) => caps.slice(i + 1).forEach(b => {
    if (Math.abs(a.across - b.across) > 1 || gap(a.points[0], b.points[0]) > 90) return;
    const [ring] = box([...a.points, ...b.points]);
    // Back to back, not two arcs that happen to be near: the pair is as narrow as each cap is wide.
    if (ring && Math.abs(Math.min(ring.w, ring.h) - a.across) < 1.5) rings.push(ring);
  }));
  return texts.flatMap(({ text, x, y }) => {
    const mark = text.trim().toUpperCase();
    if (!/^\d{1,4}[A-Z]?$/.test(mark) || !rings.some(r => Math.abs(r.x - x * w) < r.w * .3 && Math.abs(r.y - y * h) < r.h * .4)) return [];
    const wall = Math.min(...outline.map((a, k) => {
      const b = outline[(k + 1) % outline.length], dx = (b.x - a.x) * w, dy = (b.y - a.y) * h, px = (x - a.x) * w, py = (y - a.y) * h;
      const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(px - t * dx, py - t * dy);
    }));
    return [{ mark, sheet, x, y, outside: wall <= WALL * foot, feet: [w / foot, h / foot] as [number, number] }];
  });
}

// A window speaks for a door only when it is wide enough to hold it, or is the
// size of a door itself: a door's drawing is sometimes read as a window's.
const reachOf = ({ kind, widthMm, heightMm }: Claim) => kind !== "window" || !widthMm ? CLAIM
  : widthMm >= 860 && widthMm <= 1220 && heightMm && heightMm >= 2000 && heightMm <= 2500 ? CLAIM : widthMm / 609.6 + 1.5;

/** Outside doors no opening speaks for. Every tag competes for the marks, nearest first. */
export function missedDoors(tags: readonly DoorTag[], openings: readonly Claim[]) {
  const pairs = tags.flatMap(tag => openings.flatMap(opening => {
    const far = Math.hypot((opening.x - tag.x) * tag.feet[0], (opening.y - tag.y) * tag.feet[1]);
    return opening.sheet !== tag.sheet || far > Math.min(CLAIM, reachOf(opening)) ? [] : [{ tag, opening, far }];
  })).sort((a, b) => a.far - b.far);
  const spoken = new Set<unknown>();
  for (const { tag, opening } of pairs) if (!spoken.has(tag) && !spoken.has(opening)) { spoken.add(tag); spoken.add(opening); }
  return tags.filter(tag => tag.outside && !spoken.has(tag));
}

/** The door numbers printed on one floor sheet. None when the sheet states no scale or its walls cannot be traced. */
export async function readDoorTags(page: PDFPageProxy, marks: readonly PlanPoint[]): Promise<DoorTag[]> {
  const view = page.getViewport({ scale: 1 }), { width, height } = view;
  const items = (await page.getTextContent()).items.flatMap(item => "str" in item ? [item] : []);
  const scale = planScaleFeetPerInch(items.map(item => item.str).join(" "));
  if (!scale) return [];
  const lines = await readPlanSegments(page);
  const outline = findPlanOutlines(lines, marks, height / width)[0]?.shapes[0]?.points;
  if (!outline) return [];
  const texts = items.map(({ str, transform: [a, b, , , e, f], width: long, height: tall }) => {
    // The middle of the word, whichever way it is turned.
    const size = Math.hypot(a, b) || 1, ux = a / size, uy = b / size;
    const [x, y] = view.convertToViewportPoint(e + ux * long / 2 - uy * tall * .35, f + uy * long / 2 + ux * tall * .35);
    return { text: str, x: x / width, y: y / height };
  });
  return doorTags(texts, lines, outline, page.pageNumber, { width, height, scale });
}
