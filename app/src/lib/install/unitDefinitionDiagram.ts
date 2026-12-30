import { unitSvg, type UnitConfig } from "../modelstudio/units";
import type { UnitDetails } from "./unitDetails";

// A curtain wall or a storefront has no preset: its bays are whatever the shop
// drawing says. It gets a picture only when its words place a door in it.
const framed = (kind: UnitDetails["kind"]): kind is "curtain_wall" | "storefront" =>
  kind === "curtain_wall" || kind === "storefront";

const presets = ["Fixed", "Two fixed panels", "Sliding + fixed", "Casement", "Swing door", "Sliding door", "Overhead door"];

export function unitDefinitionPresets(kind: UnitDetails["kind"]) {
  return kind && !framed(kind) ? presets.filter(label =>
    kind === "door" ? label.endsWith("door") : !label.endsWith("door")) : [];
}

const counts = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countOf = (word: string) => counts.indexOf(word) + 1 || Number(word) || 0;

type Pane = { mechanism: "fixed" | "slider" | "casement" | "bifold" | "awning"; hinge?: "left" | "right" };
/** `up` are full-width breaks and `overDoor` one over the door alone, as shares of the height from the sill. */
type Layout = { panes: Pane[]; up?: number[]; overDoor?: number; transom?: boolean };

/**
 * The panes a unit's configuration names, left to right from outside. The
 * words come from a shop drawing ("Sliding door with fixed sidelight and
 * transom"), so they are read part by part; one part nobody knows means no
 * picture, never a wrong one. Where the words leave the arrangement open, the
 * unit's proportions settle it the way the shop drawings do.
 */
function layoutOf(label: string, width: number, height: number, leansOver: boolean, side?: UnitDetails["side"]): Layout | null {
  // Five rows of glass in sections about four feet wide.
  if (/^overhead door$/i.test(label.trim())) return {
    panes: Array.from({ length: Math.max(1, Math.round(width / 48)) }, (): Pane => ({ mechanism: "fixed" })), up: [.2, .4, .6, .8],
  };
  const panes: Pane[] = [];
  let transom = false, bays = false, beside = false;
  for (const part of label.toLowerCase().split(/\s*(?:,|\+|\bwith\b|\band\b)\s*/)) {
    const fixed = /^(\w+) fixed panels?$/.exec(part), folding = /^(\w+)-panel (?:bifold|folding) door$/.exec(part);
    const many = countOf((fixed ?? folding)?.[1] ?? "");
    if (many) {
      panes.push(...Array.from({ length: many }, (): Pane => ({ mechanism: fixed ? "fixed" : "bifold" })));
      beside ||= !!fixed && many < panes.length;
    } else if (/^fixed( sidelight| panel)?$/.test(part)) panes.push({ mechanism: "fixed" });
    else if (part === "fixed panels") bays = true;
    else if (/^(fixed )?transom$/.test(part)) transom = true;
    else if (/^casement( window)?$/.test(part) || part === "swing door") panes.push({ mechanism: "casement" });
    else if (/^awning( window)?$/.test(part)) panes.push({ mechanism: "awning" });
    else if (part === "sliding") panes.push({ mechanism: "slider" });
    else if (part === "sliding door") {
      // Past twice as wide as tall it is two fixed ends with the pair meeting in the middle.
      if (width > height * 2) return { panes: [{ mechanism: "fixed" }, { mechanism: "slider", hinge: "left" }, { mechanism: "slider", hinge: "right" }, { mechanism: "fixed" }] };
      panes.push({ mechanism: "slider" }, { mechanism: "fixed" });
    } else if (!/^\w+ screen$/.test(part)) return null;
  }
  // A framed wall that only says "fixed panels": bays of about 40 inches, the door in the second.
  if (bays) {
    const more = Math.max(2, Math.round(width / 40)) - panes.length;
    panes.unshift({ mechanism: "fixed" });
    panes.push(...Array.from({ length: more - 1 }, (): Pane => ({ mechanism: "fixed" })));
  }
  if (!panes.length) return null;
  if (panes.length === 2 && panes.every(pane => pane.mechanism === "fixed")) {
    // Two lites in a leaning or a very narrow frame are stacked, not side by side.
    if (leansOver) return { panes: panes.slice(1), up: [.22] };
    if (height > width * 3) return { panes: panes.slice(1), up: [.73] };
  }
  // A slider moves over the pane beside it, so the side it moves to puts it across from that pane.
  const slider = panes.findIndex(pane => pane.mechanism === "slider");
  if (side && slider >= 0 && !panes[slider + (side === "left" ? -1 : 1)]) panes.splice(slider + (side === "left" ? 1 : -1), 0, ...panes.splice(slider, 1));
  for (const [i, pane] of panes.entries()) {
    if (pane.mechanism === "slider") pane.hinge = i ? "left" : "right"; // towards the pane it slides behind
    if (pane.mechanism === "casement") pane.hinge = i && i === panes.length - 1 ? "right" : "left";
  }
  const moving = panes.filter(pane => pane.mechanism === "slider" || pane.mechanism === "casement");
  if (side && moving.length === 1) moving[0].hinge = side;
  return { panes, ...(transom ? beside ? { overDoor: .73 } : { up: [.8], transom: true } : {}) };
}

/** Which side question a unit has: only one swinging or one sliding panel leaves it open. */
export function askedSide(details: UnitDetails | undefined): "hinge" | "slide" | null {
  if (!details?.configuration) return null;
  const moving = layoutOf(details.configuration, details.width ?? 40, details.height ?? 40, false)?.panes
    .filter(pane => pane.mechanism === "slider" || pane.mechanism === "casement") ?? [];
  return moving.length !== 1 ? null : moving[0].mechanism === "slider" ? "slide" : "hinge";
}

/** How many panels stand side by side, when the words say; 1 when they are stacked or it is one piece. */
export function panelCount(details: UnitDetails | undefined): number {
  if (!details?.configuration || !details.width || /^overhead door$/i.test(details.configuration.trim())) return 1;
  const [left, right] = details.lean ?? [0, 0];
  return layoutOf(details.configuration, details.width, details.height ?? 40, left * right > 0)?.panes.length ?? 1;
}

/** Inches from the unit's left end to each break, when its panel widths fit it. */
export function panelBreaks(details: UnitDetails | undefined): number[] | null {
  const widths = details?.panels, width = details?.width;
  if (!widths?.length || !width || widths.length !== panelCount(details) || Math.abs(widths.reduce((sum, n) => sum + n, 0) - width) > 1) return null;
  let at = 0;
  return widths.slice(0, -1).map(n => at += n);
}

export function unitDefinitionDiagram(details: UnitDetails | undefined, boxW = 220, boxH = 140) {
  const label = details?.configuration;
  if (!details?.kind || !label || (framed(details.kind) && !/door/i.test(label))) return null;
  const w = details.width ?? 40, h = details.height ?? 40;
  // The same frame the map builds (UnitModel): one jamb raked shortens an edge,
  // both raked the same way keeps the sill's own length and reaches further.
  const [topLeft, topRight] = (details.lean ?? [0, 0]).map(angle => h * Math.tan(angle * Math.PI / 180));
  const leansOver = topLeft * topRight > 0;
  const layout = layoutOf(label, w, h, leansOver, details.side);
  if (!layout) return null;
  const footLeft = leansOver ? 0 : -Math.min(0, topLeft), footRight = leansOver ? w : w - Math.max(0, topRight);
  const from = Math.min(footLeft, footLeft + topLeft), wide = Math.max(footRight, footRight + topRight) - from;
  const scale = Math.min((boxW - 8) / wide, (boxH - 8) / h);
  const x0 = (boxW - wide * scale) / 2, y0 = (boxH + h * scale) / 2;
  const at = (x: number, up: number) => `${(x0 + (x - from) * scale).toFixed(1)},${(y0 - up * h * scale).toFixed(1)}`;
  const left = (up: number) => footLeft + topLeft * up, right = (up: number) => footRight + topRight * up;
  const parts: string[] = [];
  const line = (points: string[], thick: number, more = "") =>
    parts.push(`<polyline points="${points.join(" ")}" fill="none" stroke="currentColor" stroke-width="${thick}" ${more}/>`);
  parts.push(`<polygon points="${[at(footLeft, 0), at(footRight, 0), at(right(1), 1), at(left(1), 1)].join(" ")}" fill="none" stroke="currentColor" stroke-width="2.5"/>`);

  // Measured breaks where the drawing gave them, equal ones otherwise.
  const drawn = details.drawingSource?.divisions;
  const count = layout.panes.length;
  const set = panelBreaks(details);
  const across = set ? set.map(n => from + n) : drawn?.acrossMm?.length === count - 1 ? drawn.acrossMm.map(mm => from + mm / 25.4)
    : Array.from({ length: count - 1 }, (_, i) => from + wide * (i + 1) / count);
  const up = drawn?.upMm?.length ? drawn.upMm.map(mm => mm / 25.4 / h) : layout.up ?? [];
  for (const x of across) {
    // A raked jamb cuts the mullion short, and so does one long light above.
    const inside = Array.from({ length: 101 }, (_, i) => i / 100).filter(share => left(share) <= x && right(share) >= x && (!layout.transom || share <= up[up.length - 1]));
    if (inside.length > 1) line([at(x, inside[0]), at(x, inside[inside.length - 1])], 1.8);
  }
  for (const share of up) line([at(left(share), share), at(right(share), share)], 1.8);

  const edges = [from, ...across, from + wide];
  for (const [i, { mechanism, hinge }] of layout.panes.entries()) {
    if (mechanism === "fixed") continue;
    const a = edges[i], b = edges[i + 1], head = layout.overDoor ?? up[up.length - 1] ?? 1, middle = (a + b) / 2;
    if (layout.overDoor) line([at(a, head), at(b, head)], 1.8);
    const [near, far] = hinge === "right" ? [b, a] : [a, b];
    if (mechanism === "casement") line([at(far, head), at(near, head / 2), at(far, 0)], 1.3, `stroke-dasharray="4 3"`);
    if (mechanism === "awning") line([at(a, 0), at(middle, head), at(b, 0)], 1.3, `stroke-dasharray="4 3"`);
    if (mechanism === "bifold") line([at(a + (b - a) * .15, head * .2), at(middle, head * .45), at(b - (b - a) * .15, head * .2)], 1.6);
    if (mechanism === "slider") {
      const reach = (b - a) * .28 * (hinge === "left" ? -1 : 1), tip = middle + reach;
      line([at(middle - reach, head / 2), at(tip, head / 2)], 2);
      const [x, y] = at(tip, head / 2).split(",").map(Number), back = reach < 0 ? 6 : -6;
      parts.push(`<path d="M ${x} ${y} l ${back} -4 v 8 z" fill="currentColor"/>`);
    }
  }
  return `<svg viewBox="0 0 ${boxW} ${boxH}" xmlns="http://www.w3.org/2000/svg">${parts.join("")}</svg>`;
}

// One picture rule for every place a unit is drawn (details panel, Workday
// tiles, Plan tiles): the definition saved on the unit wins, then the spec's
// drawing when it is the same kind of unit. A unit retyped from window to door
// must not keep showing the window its mark resolves to. Null means the caller
// shows the door/window icon instead.
export function unitPicture(details: UnitDetails | undefined, resolved: UnitConfig | null | undefined, width: number, height: number) {
  const config = resolved && (!details?.kind || details.kind === resolved.kind) ? resolved : null;
  const own = unitDefinitionDiagram(details, width, height);
  // A spec that measured every panel beats equal ones worked out from the words.
  if (config && config.panels.length > 1 && !details?.lean && !presets.includes(details?.configuration ?? "")) return unitSvg(config, width, height);
  return own ?? (config ? unitSvg(config, width, height) : null);
}
