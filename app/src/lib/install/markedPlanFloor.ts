// Normalize separators in titles only. Unit marks keep their punctuation.
export function drawingTitle(text: string) {
  return text.normalize("NFKC").toUpperCase().replace(/[-‐‑‒–—:]+/g, " ").replace(/\s+/g, " ").trim();
}

// Accept ordinal titles in either direction. Plain dimensions, page numbers
// and references to a floor without a plan title are not storeys.
function normalizeStorey(title:string) {
  const words=["FIRST","SECOND","THIRD","FOURTH","FIFTH","SIXTH","SEVENTH","EIGHTH","NINTH","TENTH"];
  const ordinal="(\\d{1,3}(?:ST|ND|RD|TH)|"+words.join("|")+")";
  const level=(_:string,s:string)=>"LEVEL "+(parseInt(s,10)||words.indexOf(s)+1)+" FLOOR PLAN";
  return title.replace(new RegExp("\\bFLOOR PLAN "+ordinal+"\\b","g"),level)
    .replace(new RegExp("\\b"+ordinal+" FLOOR PLAN\\b","g"),level);
}

const views = /\b(?:(?:NORTH|SOUTH|EAST|WEST|FRONT|REAR|BACK|LEFT|RIGHT)(?:EAST|WEST)? ELEVATION|ELEVATION (?:NORTH|SOUTH|EAST|WEST|FRONT|REAR|BACK|LEFT|RIGHT)(?:EAST|WEST)?)\b/g;

function sheetTitle(text: string) {
  const title = normalizeStorey(drawingTitle(text));
  const directions = new Set(title.match(views));
  // Multiple views often repeat "Level 1 - Floor Plan" at every datum.
  // A lone reference on a floor plan does not have the same weight.
  const elevation = directions.size >= 2 ||
    (directions.size > 0 && /\bEXTERIOR ELEVATIONS\b/.test(title));
  const floors = new Set<string>();
  for (const m of title.matchAll(/\bLEVEL (\d{1,3}) (?:FLOOR )?PLAN\b/g)) floors.add("Level " + m[1]);
  for (const m of title.matchAll(/\b(LOWER|MAIN|UPPER|BASEMENT|GROUND|SECOND|THIRD) (?:LEVEL|FLOOR) (?:[A-Z]+ )?PLAN\b/g)) {
    floors.add(m[1][0] + m[1].slice(1).toLowerCase() + " level");
  }
  return {
    floor: !elevation && floors.size === 1 ? [...floors][0] : null,
    elevation: elevation || (!floors.size && (directions.size > 0 ||
      /\b(?:BUILDING [A-Z0-9]+ (?:EXTERIOR )?ELEVATIONS?|EXTERIOR ELEVATIONS?)\b/.test(title))),
  };
}

export function markedPlanFloor(text:string) {
  return sheetTitle(text).floor;
}

export function markedPlanElevation(text:string) {
  return sheetTitle(text).elevation;
}

// Schedules and level lines often reference every floor. Resolve an ambiguous
// sheet only if its title is visibly larger than all conflicting references.
export function prominentFloor(text:string, runs:readonly {text:string; size:number}[]) {
  const sheet=sheetTitle(text);
  if (sheet.elevation || sheet.floor) return sheet.floor;
  const sizes=new Map<string,number>();
  for (const run of runs) {
    const title=normalizeStorey(drawingTitle(run.text));
    if (!/^(?:BUILDING \w+ )?(?:LEVEL \d+|MAIN|GROUND|LOWER|UPPER|BASEMENT|SECOND|THIRD)(?: LEVEL)?(?: FLOOR)? PLAN$/.test(title)) continue;
    const floor=markedPlanFloor(title);
    if (floor && run.size>0) sizes.set(floor,Math.max(run.size,sizes.get(floor)??0));
  }
  const ordered=[...sizes].sort((a,b)=>b[1]-a[1]);
  if (ordered.length<2 || ordered[0][1]<ordered[1][1]*1.25) return null;
  return ordered[0][0];
}

export function elevationTitle(raw:string) {
  const title=drawingTitle(raw).replace(/^ELEVATION ([A-Z]+)( \d+)?$/, "$1 ELEVATION$2");
  return /^(?:FRONT|REAR|BACK|LEFT|RIGHT|NORTH|SOUTH|EAST|WEST|SOUTHWEST|SOUTHEAST|NORTHEAST|NORTHWEST) ELEVATION(?: \d+)?$/.test(title) ? title : null;
}
