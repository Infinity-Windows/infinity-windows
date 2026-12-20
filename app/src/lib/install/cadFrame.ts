import type { CadText, CadUnitDraft } from "./cadUnitPreview";

// Only for the two-column supplier export recognized by building3CadDrafts.
// The text is horizontal even on a vertical dimension. Use the dimension
// chains, not the largest printed number (often a diagonal or a full jamb).
export function measureCadFrame(draft: CadUnitDraft, items: readonly CadText[]) {
  if (draft.kind !== "window" || draft.widthMm || draft.heightMm) return;
  const { left, right, top, bottom } = draft.crop;
  const dims = items.flatMap(({ text, x, y }) => {
    const match = /^(\d{2,5})\s*\(\s*\d/.exec(text);
    return match && x >= left && x < right && y >= top && y < bottom ? [{ mm: Number(match[1]), x, y }] : [];
  }).sort((a,b) => a.y - b.y);
  if (dims.length < 2) return;
  const foot = dims.at(-1)!;
  const head = dims[0];
  if (foot.y - head.y < .045) return;
  if (!draft.angles?.length) {
    const side = dims.filter(d => d.x > foot.x + .015 && d.y < foot.y - .04);
    if (side.length !== 1) return;
    const parts = dims.filter(d => d !== foot && d !== side[0]);
    if (parts.length && (parts.some(d => Math.abs(d.y - parts[0].y) > .004) ||
        Math.abs(parts.reduce((n,d) => n + d.mm, 0) - foot.mm) > 2)) return;
    draft.widthMm = foot.mm;
    draft.heightMm = side[0].mm;
    if (parts.length > 1) {
      parts.sort((a,b) => a.x - b.x);
      draft.divisions = { acrossMm: parts.slice(1).map((_,i) => parts.slice(0,i+1).reduce((n,d) => n+d.mm,0)) };
    }
    return;
  }
  const lean = draft.lean;
  if (!lean || foot.y - head.y < .11) return;
  const between = dims.slice(1,-1);
  if (lean[0] * lean[1] > 0) {
    // A parallelogram is dimensioned along the sill. Verify the full
    // perpendicular height against the inclined jamb and any stacked lites.
    if (lean[0] !== lean[1]) return;
    const height = [...between].sort((a,b) => b.x - a.x)[0];
    if (!height || height.x < foot.x + .025) return;
    const jamb = height.mm / Math.cos(lean[0] * Math.PI / 180);
    if (!between.some(d => d !== height && Math.abs(d.mm - jamb) < 6)) return;
    const stack = between.filter(d => d !== height && d.x > foot.x + .025 && d.mm < height.mm);
    if (stack.length && Math.abs(stack.reduce((sum,d) => sum+d.mm,0) - height.mm) > 2) return;
    draft.widthMm = foot.mm;
    draft.heightMm = height.mm;
    if (stack.length === 2) draft.divisions = { upMm: [stack[1].mm] };
    return;
  }
  if (lean[0] && lean[1]) return;
  // With one plumb jamb the explicit difference between head and foot
  // takes precedence over the rounded angle printed beside the frame.
  const change = head.mm - foot.mm;
  const slope = Math.tan((lean[1] - lean[0]) * Math.PI / 180);
  const heights = between.filter(d => Math.abs(change - d.mm * slope) <= 5);
  if (heights.length !== 1) return;
  const height = heights[0].mm;
  const angle = Math.atan(change / height) * 180 / Math.PI;
  draft.lean = lean[0] ? [-angle, 0] : [0, angle];
  draft.widthMm = Math.max(head.mm, foot.mm);
  draft.heightMm = height;
  // Some trapezoids dimension the two lights below the sill instead of above the head.
  const chain = between.filter(d => d !== heights[0] && d.y > foot.y - .045).sort((a,b)=>a.x-b.x);
  if (lean[1] && chain.length === 2 && Math.abs(chain[0].y-chain[1].y)<.004 &&
      Math.abs(chain[0].mm+chain[1].mm-foot.mm)<=2 && chain[0].mm < head.mm) {
    draft.divisions = { acrossMm: [chain[0].mm] };
    return;
  }
  const panel = between.filter(d => d !== heights[0] && d.mm < Math.min(head.mm,foot.mm) && d.y < head.y + .04);
  if (panel.length === 1 && lean[1]) draft.divisions = { acrossMm: [panel[0].mm] };
}
