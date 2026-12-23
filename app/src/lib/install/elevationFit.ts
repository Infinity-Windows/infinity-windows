import type { PlanSegment } from "./planOutline";

/**
 * Measure an elevation from its own linework, in feet, with no AI.
 *
 * A CAD elevation is drawn to the scale printed under it, so every wall
 * corner, parapet and window jamb is already on the sheet to the inch (Matt,
 * 2026-12-01: "things need to stay to scale"). The AI reading this replaced
 * placed openings to within a foot or two and took two minutes; this takes
 * the straight lines of one view and answers three questions exactly: where
 * the building starts along the view, how high each wall runs, and where an
 * opening of a known size is drawn.
 *
 * Everything here is in feet on the sheet: x to the right, y DOWN, as drawn.
 */
export type Run = { at: number; from: number; to: number };
export type Box = { left: number; top: number; right: number; bottom: number };

const dark = (color: string) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  return !hex || (parseInt(hex.slice(0, 2), 16) + parseInt(hex.slice(2, 4), 16) + parseInt(hex.slice(4, 6), 16)) / 3 < 96;
};

/**
 * The upright or level lines inside one view, joined end to end. Only what a
 * drafter draws an object with counts: a dark pen of some weight. Hatching is
 * grey, and leaders and dimension lines are hairlines.
 *
 * `tan` asks for lines leaning that much from upright (a raked jamb): going
 * up a foot they move `tan` feet right. A leaning run's `at` is where it
 * would cross y 0, so the line is x = at - y * tan and two parallel jambs
 * are still a fixed `at` apart.
 */
export function straightRuns(segments: readonly PlanSegment[], crop: Box, sheetFt: { wide: number; tall: number }, upright: boolean, tan = 0): Run[] {
  const lines = new Map<number, [number, number][]>();
  for (const s of segments) {
    if (s.fill || s.width < .4 || !dark(s.color)) continue;
    if (Math.min(s.x1, s.x2) < crop.left || Math.max(s.x1, s.x2) > crop.right || Math.min(s.y1, s.y2) < crop.top || Math.max(s.y1, s.y2) > crop.bottom) continue;
    const x1 = s.x1 * sheetFt.wide, x2 = s.x2 * sheetFt.wide, y1 = s.y1 * sheetFt.tall, y2 = s.y2 * sheetFt.tall;
    // How far the line strays from the lean asked for, over its own length.
    const stray = upright ? Math.abs((y1 > y2 ? x2 - x1 : x1 - x2) - Math.abs(y1 - y2) * tan) : Math.abs(y1 - y2);
    const [a, b, at] = upright ? [y1, y2, (x1 + x2) / 2 + (y1 + y2) / 2 * tan] : [x1, x2, y1];
    if (stray > Math.max(.03, Math.abs(a - b) * .02) || Math.abs(a - b) < .25) continue;
    const key = Math.round(at * 20);
    lines.set(key, [...(lines.get(key) ?? []), [Math.min(a, b), Math.max(a, b)]]);
  }
  const runs: Run[] = [];
  for (const [key, spans] of lines) {
    spans.sort((a, b) => a[0] - b[0]);
    let [from, to] = spans[0];
    for (const [a, b] of spans.slice(1)) {
      if (a <= to + .08) to = Math.max(to, b);
      else { runs.push({ at: key / 20, from, to }); [from, to] = [a, b]; }
    }
    runs.push({ at: key / 20, from, to });
  }
  return runs;
}

/**
 * How far right of a face's own left end the view draws it: `drawn x = along
 * the face + this`. The unit marks give a rough answer (each sits by its
 * opening); the building's corners give the exact one, because a corner on
 * the plan is a full-height line on the elevation. Of the shifts near the
 * rough answer, the one that lands the most corner on tall lines wins.
 */
export function fitFace(cornersFt: readonly number[], uprights: readonly Run[], roughFt: number) {
  const tall = uprights.filter(run => run.to - run.from >= 8);
  const landed = (shift: number) => cornersFt.reduce((sum, corner) =>
    sum + Math.max(0, ...tall.filter(run => Math.abs(run.at - corner - shift) <= .6).map(run => run.to - run.from)), 0);
  let best = { shift: roughFt, score: 0 };
  for (const corner of cornersFt) for (const run of tall) {
    const shift = run.at - corner;
    if (Math.abs(shift - roughFt) > 5) continue;
    const score = landed(shift);
    if (score > best.score + .01 || (Math.abs(score - best.score) <= .01 && Math.abs(shift - roughFt) < Math.abs(best.shift - roughFt))) best = { shift, score };
  }
  // The outline is traced on a coarse grid, so one corner is not the truth:
  // settle on the middle of what every landed corner says.
  const says = cornersFt.flatMap(corner => {
    const hit = tall.filter(run => Math.abs(run.at - corner - best.shift) <= .6).sort((a, b) => (b.to - b.from) - (a.to - a.from))[0];
    return hit ? [hit.at - corner] : [];
  }).sort((a, b) => a - b);
  return { shift: says.length ? says[Math.floor(says.length / 2)] : best.shift, corners: says.length };
}

/**
 * The opening of a known size drawn nearest a mark: two jamb lines the unit's
 * width apart that run together for the unit's height, inside its storey.
 * `floor` is the storey's own line, for a unit that stands on it.
 *
 * A raked unit is found the same way from lines at its jambs' own leans
 * (`lean`, degrees from upright, positive leaning right, left jamb then
 * right). Its width is measured as its shop drawing states it: along the sill
 * when both jambs lean the same way, else along the longer of sill and head.
 * What comes back is the box around the whole unit.
 */
export function findOpening(
  lefts: readonly Run[], rights: readonly Run[], lean: readonly [number, number],
  want: { x: number; wide: number; tall: number; top: number; floor: number; onFloor: boolean },
  taken: readonly { left: number; right: number; head: number; sill: number }[] = [],
) {
  const [ta, tb] = lean.map(degrees => Math.tan(degrees * Math.PI / 180));
  const slack = Math.max(.17, want.wide * .02), height = Math.max(.35, want.tall * .06);
  const reach = 2 + want.tall * Math.max(Math.abs(ta), Math.abs(tb));
  const inBand = (run: Run) => run.to > want.top - 1 && run.from < want.floor + 1 && run.to - run.from >= Math.min(1.5, want.tall * .5);
  const near = rights.filter(inBand);
  let best: { left: number; right: number; head: number; sill: number; cost: number } | null = null;
  for (const left of lefts.filter(inBand)) {
    const about = left.at - (want.floor - want.tall / 2) * ta;
    if (about < want.x - want.wide - reach || about > want.x + reach) continue;
    for (const right of near) {
      const from = Math.max(left.from, right.from), to = Math.min(left.to, right.to);
      let sill: number, short = Math.abs(to - from - want.tall);
      if (short <= height) sill = to;
      // Jambs that run on past the unit (a door under a transom, glass
      // stacked on glass) still hold a unit that stands on its floor.
      else if (want.onFloor && from <= want.floor - want.tall + height && to >= want.floor - height) { sill = Math.min(to, want.floor); short = height; }
      else continue;
      const footLeft = left.at - sill * ta, footRight = right.at - sill * tb;
      const atSill = footRight - footLeft, atHead = atSill + want.tall * (tb - ta);
      const off = Math.abs((ta * tb > 0 ? atSill : Math.max(atSill, atHead)) - want.wide);
      if (off > slack || Math.min(atSill, atHead) < 0) continue;
      const spot = {
        left: Math.min(footLeft, footLeft + want.tall * ta), right: Math.max(footRight, footRight + want.tall * tb),
        head: sill - want.tall, sill,
      };
      if (taken.some(other => spot.left < other.right - .1 && spot.right > other.left + .1 && spot.head < other.sill - .1 && spot.sill > other.head + .1)) continue;
      const cost = off * 10 + short + Math.abs((spot.left + spot.right) / 2 - want.x) * .1;
      if (!best || cost < best.cost) best = { ...spot, cost };
    }
  }
  return best;
}

/** Where the wall's top edge is drawn at each stated parapet height: [from, to, feet above datum], clipped to the building. */
export function parapetRuns(flats: readonly Run[], parapets: readonly { y: number; feet: number }[], left: number, right: number) {
  const runs: [number, number, number][] = [];
  for (const feet of new Set(parapets.map(parapet => parapet.feet))) {
    const y = parapets.find(parapet => parapet.feet === feet)!.y;
    // A parapet cap is drawn as two lines a hair apart: one run, not two.
    const spans = flats.filter(run => Math.abs(run.at - y) <= .25 && Math.min(run.to, right) - Math.max(run.from, left) >= 2)
      .map(run => [Math.max(run.from, left), Math.min(run.to, right)]).sort((a, b) => a[0] - b[0]);
    for (const [from, to] of spans) {
      const last = runs[runs.length - 1];
      if (last && last[2] === feet && from <= last[1] + .5) last[1] = Math.max(last[1], to);
      else runs.push([from, to, feet]);
    }
  }
  return runs;
}

/** The y of the line a level's name sits on: the heaviest level line just under the text. */
export function levelLineY(flats: readonly Run[], textY: number) {
  const under = flats.filter(run => run.at >= textY - .1 && run.at <= textY + .8);
  const weight = new Map<number, number>();
  for (const run of under) weight.set(run.at, (weight.get(run.at) ?? 0) + run.to - run.from);
  return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export type ViewUnit = {
  id: string; mark: string; level: number; alongFt: number; wideFt: number; tallFt: number; onFloor: boolean;
  /** Raked jambs, as the shop drawing gives them: degrees from upright, left then right. */
  lean?: readonly [number, number];
};
export type ViewReading = {
  /** Drawn x of the face's own left end, in feet on the sheet. */
  shift: number;
  /** How many plan corners landed on a full-height line: none means the shift rests on the marks alone. */
  corners: number;
  /** Sheet y (feet, down) of the lowest level's line, and that level's stated height. */
  datumY: number; datumFeet: number;
  /** Units found drawn: centre along the face and sill above their own floor, in feet. */
  spots: { id: string; alongFt: number; sillFt: number }[];
  missed: string[];
  /** [from, to] along the face and the top above the datum, in feet. */
  roofline: [number, number, number][];
};

// Some vector exports mask the siding behind a window with a closed
// rectangle. A mask alone isn't a window. Require a nearby matching label,
// the CAD envelope, the right level, and both actual jambs at the CAD slope.
function frameBoxes(segments: readonly PlanSegment[], crop: Box, sheet: {wide:number; tall:number}) {
  const result = [];
  for (let i = 0; i + 3 < segments.length; i++) {
    const b = segments[i];
    if (!b.fill || b.color !== "#ffffff" || b.x1 >= b.x2 || b.y1 !== b.y2 ||
        b.x1 < crop.left || b.x2 > crop.right || b.y1 > crop.bottom) continue;
    const ring = segments.slice(i, i+4);
    const [, r, t, l] = ring;
    if (r.x1 !== r.x2 || r.y1 <= r.y2 || l.x1 !== l.x2 || t.y1 !== t.y2 || t.y1 < crop.top) continue;
    if (!ring.every((line,j) => line.fill && line.color === b.color &&
        line.x2 === ring[(j+1)%4].x1 && line.y2 === ring[(j+1)%4].y1)) continue;
    result.push({left:b.x1*sheet.wide, right:b.x2*sheet.wide, head:t.y1*sheet.tall, sill:b.y1*sheet.tall});
  }
  return result;
}

/** Read one elevation view against the face of the plan it shows. Null when the view cannot be tied to the plan. */
export function readElevationView(args: {
  levels: readonly { name: string; feet: number; y: number }[];
  marks: readonly { mark: string; x: number; y: number }[];
  segments: readonly PlanSegment[]; crop: Box; sheetFt: { wide: number; tall: number };
  previewInferred?: string[];
  cornersFt: readonly number[]; spanFt: number; units: readonly ViewUnit[];
}): ViewReading | null {
  const { sheetFt } = args;
  const flats = straightRuns(args.segments, args.crop, sheetFt, false);
  const leaning = new Map<number, Run[]>();
  const runsAt = (degrees: number) => {
    if (!leaning.has(degrees)) leaning.set(degrees, straightRuns(args.segments, args.crop, sheetFt, true, Math.tan(degrees * Math.PI / 180)));
    return leaning.get(degrees)!;
  };
  const uprights = runsAt(0);
  const floors = args.levels.flatMap(level => {
    const number = /^LEVEL (\d+)$/.exec(level.name)?.[1];
    return number ? [{ number: Number(number), feet: level.feet, y: level.y * sheetFt.tall }] : [];
  }).sort((a, b) => a.feet - b.feet);
  if (!floors.length) return null;
  // A level's name sits on its line; how far above it is the same for every level of a view.
  const drop = (levelLineY(flats, floors[0].y) ?? floors[0].y + .2) - floors[0].y;
  const datumY = floors[0].y + drop, datumFeet = floors[0].feet;
  // Drawn to its stated scale, or nothing measured off it means anything.
  const top = floors[floors.length - 1];
  if (floors.length > 1 && Math.abs((floors[0].y - top.y) - (top.feet - datumFeet)) > Math.max(.5, (top.feet - datumFeet) * .03)) return null;
  const yOf = (feet: number) => datumY - (feet - datumFeet);
  const parapets = args.levels.filter(level => !level.name.startsWith("LEVEL") && level.feet > top.feet).map(level => ({ y: yOf(level.feet), feet: level.feet - datumFeet }));
  const roofY = Math.min(yOf(top.feet) - 20, ...parapets.map(parapet => parapet.y));
  const band = (index: number) => ({ floor: yOf(floors[index].feet), top: index + 1 < floors.length ? yOf(floors[index + 1].feet) : roofY });
  const levelAt = (y: number) => {
    const at = floors.findIndex((_, index) => y >= band(index).top && (index === 0 || y < band(index).floor));
    return floors[at < 0 ? floors.length - 1 : at].number;
  };
  const labels = args.marks.map(mark => ({ mark: mark.mark.toUpperCase(), x: mark.x * sheetFt.wide, level: levelAt(mark.y * sheetFt.tall) }));
  const pairs: { unit: ViewUnit; x: number }[] = [];
  for (const key of new Set(labels.map(label => `${label.level}|${label.mark}`))) {
    const drawn = labels.filter(label => `${label.level}|${label.mark}` === key).sort((a, b) => a.x - b.x);
    const units = args.units.filter(unit => `${unit.level}|${unit.mark.toUpperCase()}` === key).sort((a, b) => a.alongFt - b.alongFt);
    if (drawn.length === units.length) drawn.forEach((label, index) => pairs.push({ unit: units[index], x: label.x }));
  }
  if (!pairs.length) return null;
  const rough = pairs.map(pair => pair.x - pair.unit.alongFt).sort((a, b) => a - b)[Math.floor(pairs.length / 2)];
  const fit = fitFace(args.cornersFt, uprights, rough);
  const frames = frameBoxes(args.segments, args.crop, sheetFt);
  const taken: { left: number; right: number; head: number; sill: number }[] = [];
  const spots: ViewReading["spots"] = [], missed: string[] = [];
  // The plan is tied to the view now, so a unit is looked for where its plan
  // mark puts it, and at its elevation mark second: the two sets of marks do
  // not always agree on a unit's name ("1-A" on the plan, "1" on the view).
  for (const unit of [...args.units].sort((a, b) => a.alongFt - b.alongFt)) {
    const index = floors.findIndex(floor => floor.number === unit.level);
    if (index < 0) { missed.push(unit.id); continue; }
    const want = { wide: unit.wideFt, tall: unit.tallFt, onFloor: unit.onFloor, ...band(index) };
    const label = pairs.find(pair => pair.unit === unit)?.x;
    const lean = unit.lean ?? [0, 0];
    const look = (x: number) => findOpening(runsAt(lean[0]), runsAt(lean[1]), lean, { ...want, x }, taken);
    if (!(unit.wideFt > 0 && unit.tallFt > 0)) { missed.push(unit.id); continue; }
    const shear = lean[0] * lean[1] > 0 ? want.tall * Math.abs(Math.tan(lean[0] * Math.PI / 180)) : 0;
    const span = want.wide + shear;
    const candidates = label === undefined || unit.onFloor ? [] : frames.filter(frame => {
      const center = (frame.left + frame.right) / 2;
      if (frame.sill > want.floor + .1 || frame.head < want.top - .1 ||
          Math.abs(frame.right - frame.left - span) > .1 || Math.abs(frame.sill - frame.head - want.tall) > .1 ||
          Math.abs(center - label) > Math.max(2, span / 2) || Math.abs(center - unit.alongFt - fit.shift) > Math.max(3, span / 2)) return false;
      const bound = (angle: number) => runsAt(angle).map(run => ({
        at: run.at, from: Math.max(run.from, frame.head), to: Math.min(run.to, frame.sill),
      })).filter(run => run.to > run.from);
      const check = findOpening(bound(lean[0]), bound(lean[1]), lean, { ...want, x: center }, taken);
      return check && Math.abs(check.left - frame.left) < .18 && Math.abs(check.right - frame.right) < .18;
    });
    if (candidates.length > 1) { missed.push(unit.id); continue; }
    const frame = candidates[0];
    const found = frame ? { ...frame, sill: (frame.head + frame.sill + want.tall) / 2 }
      : look(unit.alongFt + fit.shift) ?? (label === undefined ? null : look(label));
    if (!found) { missed.push(unit.id); continue; }
    taken.push(found);
    spots.push({ id: unit.id, alongFt: (found.left + found.right) / 2 - fit.shift, sillFt: Math.max(0, want.floor - found.sill) });
  }
  // Preview only. Reconstruct interrupted rectangular frames from matching
  // jamb endpoints, never from the pin alone. Leave competing matches open.
  if (args.previewInferred && missed.length) {
    const verticals = args.segments.flatMap(s=>{
      if(s.x1!==s.x2 || s.x1<args.crop.left || s.x1>args.crop.right ||
          (s.fill && s.color!=="#ffffff")) return [];
      const a=s.y1*sheetFt.tall,b=s.y2*sheetFt.tall;
      return [{x:s.x1*sheetFt.wide,head:Math.min(a,b),sill:Math.max(a,b)}];
    });
    for(const {unit,x} of pairs) {
      if(!missed.includes(unit.id)||unit.lean?.some(Boolean)||unit.tallFt<=0||unit.wideFt<=0) continue;
      const index=floors.findIndex(f=>f.number===unit.level);
      if(index<0) continue;
      const {top,floor}=band(index);
      const matches=new Map<string,typeof taken[number]>();
      for(const right of verticals) {
        const {head,sill}=right;
        if(head<top-.1 || sill>floor+.1 || Math.abs(sill-head-unit.tallFt)>.09 ||
          (unit.onFloor && Math.abs(sill-floor)>.1)) continue;
        const target=right.x-unit.wideFt;
        const center=right.x-unit.wideFt/2;
        if(Math.abs(center-x)>unit.wideFt/2 || Math.abs(center-fit.shift-unit.alongFt)>3) continue;
        const opposite=verticals.filter(v=>Math.abs(v.x-target)<.09 && Math.abs(v.head-head)<.05 && Math.abs(v.sill-sill)<.05);
        // A hidden jamb may be supported by the same bay one floor up
        // only when the other jamb aligns too.
        if(!opposite.length && !frames.some(f=>Math.abs(f.left-target)<.09 && Math.abs(f.right-right.x)<.05 &&
            Math.abs(f.sill-f.head-unit.tallFt)<.09 && (f.sill<top || f.head>floor))) continue;
        const left=opposite[0]?.x??target;
        if(taken.some(t=>left<t.right-.1 && right.x>t.left+.1 && head<t.sill-.1 && sill>t.head+.1)) continue;
        matches.set([left,right.x,head,sill].map(v=>v.toFixed(2)).join(","),{left,right:right.x,head,sill});
      }
      if(unit.onFloor && !matches.size) {
        // The landing may interrupt a door. Require two adjoining head
        // segments spanning the shop width and jambs on both ends.
        const heads=args.segments.flatMap(s=>{
          const head=s.y1*sheetFt.tall;
          if(s.y1!==s.y2 || Math.abs(floor-head-unit.tallFt)>.1) return [];
          const left=Math.min(s.x1,s.x2)*sheetFt.wide,right=Math.max(s.x1,s.x2)*sheetFt.wide;
          return right-left>.5 && left>=x-unit.wideFt && right<=x+unit.wideFt ? [{head,left,right}] : [];
        });
        for(const a of heads) for(const b of heads) {
          const {left,head}=a,{right}=b;
          if(a.right!==b.left || a.head!==b.head || Math.abs(right-left-unit.wideFt)>.09 ||
             Math.abs((left+right)/2-fit.shift-unit.alongFt)>3 ||
             ![left,right].every(edge=>verticals.some(v=>v.x===edge && v.head===head && v.sill-head>unit.tallFt*.5)) ||
             taken.some(t=>left<t.right-.1 && right>t.left+.1 && head<t.sill-.1 && floor>t.head+.1)) continue;
          matches.set([left,right,head,floor].map(v=>v.toFixed(2)).join(","),{left,right,head,sill:floor});
        }
      }
      if(matches.size!==1) continue;
      const [frame]=matches.values();
      taken.push(frame);
      args.previewInferred.push(unit.id);
      spots.push({id:unit.id,alongFt:(frame.left+frame.right)/2-fit.shift,sillFt:Math.max(0,floor-(frame.head+frame.sill+unit.tallFt)/2)});
      missed.splice(missed.indexOf(unit.id),1);
    }
  }
  // Units of one mark sit at one sill. One found well off its fellows is a
  // pair of lines that only happened to be a unit's width apart (a window
  // mullion and the door frame beside it), and goes back to its plan mark.
  const markOf = new Map(args.units.map(unit => [unit.id, unit.mark.toUpperCase()]));
  for (const mark of new Set(markOf.values())) {
    const sills = spots.filter(spot => markOf.get(spot.id) === mark).map(spot => spot.sillFt).sort((a, b) => a - b);
    if (sills.length < 3) continue;
    const middle = sills[Math.floor(sills.length / 2)];
    for (const spot of spots.filter(row => markOf.get(row.id) === mark && Math.abs(row.sillFt - middle) > .1)) {
      spots.splice(spots.indexOf(spot), 1);
      missed.push(spot.id);
    }
  }
  return {
    ...fit, datumY, datumFeet, spots, missed,
    roofline: parapetRuns(flats, parapets, fit.shift, fit.shift + args.spanFt).map(([from, to, feet]) => [from - fit.shift, to - fit.shift, feet]),
  };
}
