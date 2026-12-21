import type { UnitLean } from "./cadUnitShape";

export interface CadText {
  runWidth?: number;
  runHeight?: number;
  text: string;
  x: number;
  y: number;
}

// Only read frame material from an explicit field or product style in this
// cell. Finish colours, hardware, glass and neighbouring items are unrelated.
export function cadStyle(region: readonly CadText[]) {
  const labels = region.map(t => t.text.trim());
  const unique = (pattern: RegExp) => {
    const values = new Set(labels.flatMap(text => text.match(pattern)?.[1]?.trim() || []));
    return values.size === 1 ? [...values][0] : "";
  };
  const material = unique(/^(?:frame )?material\s*:\s*(.+)$/i) ||
    unique(/^(?:style|system type|product type)\s*:\s*(?:thermal break )?(alumini?um[- ]clad wood|alumini?um|steel|vinyl|wood|fiberglass)\s+(?:fixed|casement|awning|sliding|folding|window|door)\b/i);
  const configuration = unique(/^(?:configuration|operation)\s*:\s*(.+)$/i);
  return { material: material.replace(/aluminium/i, "Aluminum"), configuration };
}

export interface CadUnitDraft {
  sourceName?: string;
  sourceSheet?: number;
  discovered?: boolean;
  key: string;
  sheet: number;
  label: string;
  kind: "" | "window" | "door" | "curtain_wall";
  widthMm: number | null;
  heightMm: number | null;
  configuration: string;
  quantity: number | null;
  itemNumber?: string;
  /** The room printed over the drawing ("Entry"), on exports that name one. */
  room?: string;
  numberedTable?: boolean;
  roughWidthIn?: number;
  curved?: boolean;
  conflictingSize?: {widthMm:number;heightMm:number};
  arc?: import("./curvedFrame").ArcSpec;
  material: string;
  crop: { left: number; top: number; right: number; bottom: number };
  dimensions: number[];
  /** Angles the drawing prints, in degrees ("70.0°"). */
  angles?: number[];
  /** How the jambs lean, when the frame's lines bear the printed angle out. */
  lean?: UnitLean;
  /** Measured from the outside left edge, or upward from the sill. */
  divisions?: { acrossMm?: number[]; upMm?: number[] };
  /** A drawing of two faces joined at this angle: the unit wraps a corner. */
  cornerDeg?: number;
}

// Verified from the printed item tables in this named CAD export. PDF text
// extraction does not expose those tables, so bind each reading to its sheet
// title and drawing designation. Other exports continue to use plan evidence.
const building3ItemTable: Record<string, { number: string; quantity?: number }> = {
  "1:A": { number: "1", quantity: 18 },
  "1:A (SPANDREL)": { number: "2", quantity: 4 },
  "1:B": { number: "3", quantity: 5 },
  "1:B (SPANDREL)": { number: "4", quantity: 1 },
  "2:C": { number: "5", quantity: 1 },
  "2:D": { number: "6" },
  "2:E": { number: "7" },
  "2:F": { number: "8" },
  "3:G": { number: "9" },
  "3:H": { number: "10" },
  "3:I": { number: "11" },
  "3:J": { number: "12" },
  "4:K": { number: "13" },
  "4:L": { number: "14" },
  "4:M": { number: "15" },
  "4:N": { number: "16" },
  "5:O": { number: "17" },
  "5:P": { number: "18" },
  "5:Q": { number: "19" },
  "5:R": { number: "20" },
  "6:S": { number: "21" },
  "6:T": { number: "22" },
  "6:U": { number: "23" },
  "6:DR 110A": { number: "26" },
  "7:CW1 & CW2": { number: "24" },
  "7:CW3 & CW4": { number: "25" },
  "8:A-1": { number: "1A", quantity: 1 },
};

const DESIGNATION = /^(?:[A-Z](?:-\d+| \(spandrel\))?|Dr\s+\d+[a-z]?|CW\d+(?:\s*&\s*CW\d+)*)$/i;
const CALLOUT = /^(\d{2,5})\s*\(\s*\d/;
const inColumn = (x: number) => (x >= .07 && x <= .13) || (x >= .49 && x <= .55);

/**
 * The drawings on one sheet of a manufacturer's shop CAD.
 *
 * The manufacturer's export is a two-column, two-row drawing template, and
 * the layout is what this reads: a heading at the top left of each cell and
 * the dimension callouts under it. It used to refuse any sheet not titled
 * "Tech Ridge Building #3 CADs-N", so every other job's CAD came back empty
 * (Matt, 2026-12-01). The title now only decides which heading the export
 * prints: Building 3 heads a cell with the unit's designation ("A", "Dr
 * 110A"); another job's export heads it with the room ("Entry") and
 * prints the designation at the cell's lower left.
 *
 * A sheet that does not fit the template but carries dimension callouts, or
 * has no text at all (a scan), becomes one whole-sheet drawing for a person
 * or the AI to read, instead of being dropped. New layouts get their own
 * rules here as examples of them arrive.
 */
export function cadSheetDrafts(sheet: number, items: readonly CadText[]): CadUnitDraft[] {
  const title = items.map(item => /^Tech Ridge Building #3 CADs-(\d+)$/i.exec(item.text)).find(Boolean);
  const cellOf = ({ x, y }: { x: number; y: number }) => `${Number(y > .4)}${Number(x > .4)}`;
  const seen = new Set<string>();
  const headings = items.filter(item =>
    inColumn(item.x) && ((item.y >= .08 && item.y <= .12) || (item.y >= .44 && item.y <= .50)) &&
    // Building 3's verified sheets keep their exact rule; elsewhere a heading
    // is any words there, which leaves out a stray fragment of a dimension.
    (title ? DESIGNATION.test(item.text) : /[a-z]{2}/i.test(item.text) && item.text.length <= 40),
  ).sort((a, b) => Number(a.y > .4) - Number(b.y > .4) || a.x - b.x)
    .filter(item => !seen.has(cellOf(item)) && !!seen.add(cellOf(item)));

  const labels = new Set<string>();
  const drafts = headings.flatMap(heading => {
    const rightColumn = heading.x > .4;
    const lowerRow = heading.y > .4;
    const crop = {
      left: rightColumn ? .508 : .081,
      right: rightColumn || !headings.some(other => other.x > .4 && (other.y > .4) === lowerRow) ? .934 : .508,
      top: lowerRow ? .458 : .076,
      bottom: lowerRow ? .86 : .456,
    };
    const region = items.filter(({ x, y }) => x >= crop.left && x < crop.right && y >= crop.top && y < crop.bottom);
    const dimensions = region.flatMap(item => {
      // A CAD dimension begins with native millimeters before its inch equivalent.
      // Fraction numerators and denominators arrive in separate PDF fragments.
      const match = CALLOUT.exec(item.text);
      return match ? [{ mm: Number(match[1]), x: item.x, y: item.y }] : [];
    });
    // Words in a heading's place with no drawing under them are not a unit:
    // a signature page prints its title there.
    if (!title && !dimensions.length) return [];
    // Where the room heads the cell, the designation is the short capital tag
    // at the cell's lower left, and it is what the floor plan's callouts use.
    const tag = title ? undefined : items.find(item => (item.x > .4) === rightColumn && inColumn(item.x) &&
      (lowerRow ? item.y >= .70 && item.y <= .76 : item.y >= .33 && item.y <= .39) && /^[A-Z]{1,4}(?:-\d+)?$/.test(item.text))?.text;
    let label = tag ?? heading.text;
    for (let copy = 2; labels.has(label.toUpperCase()); copy++) label = `${tag ?? heading.text} (${copy})`;
    labels.add(label.toUpperCase());
    const door = /^Dr\s/i.test(heading.text);
    const curtainWall = /^CW/i.test(heading.text);
    const rows = [...dimensions].sort((a, b) => b.y - a.y);
    const [overall, panel] = rows;
    const panelWidths = overall && panel && overall.y - panel.y > .012
      ? rows.slice(1).filter(item => Math.abs(item.y - panel.y) < .004)
      : [];
    const sideDimensions = overall && panel ? rows.filter(item =>
      item.y < panel.y - .015 && item.x > Math.max(overall.x, ...panelWidths.map(part => part.x)) + .008) : [];
    const fixedLabels = region.filter(item => item.text === "F").length;
    // Infer a simple flat fixed window only when the panel widths corroborate
    // the overall callout and a single side dimension establishes the height.
    const simpleWindow = !door && !curtainWall && !region.some(item => /°/.test(item.text)) &&
      fixedLabels === 2 && panelWidths.length === 2 && sideDimensions.length === 1 &&
      Math.abs(panelWidths.reduce((sum, part) => sum + part.mm, 0) - overall.mm) <= 2;

    const angles = region.flatMap(entry => {
      const match = /^(\d{1,3}(?:\.\d+)?)°$/.exec(entry.text);
      return match ? [Number(match[1])] : [];
    });
    // "CW1 & CW2" is one drawing of two faces, and the 90° printed over
    // their joint is the corner they turn.
    const corner = /&/.test(heading.text) ? angles.find(angle => angle >= 60 && angle <= 150) : undefined;
    const item = title ? building3ItemTable[`${title[1]}:${heading.text.toUpperCase()}`] : undefined;
    return [{
      itemNumber: item?.number,
      ...(title ? {} : { room: heading.text }),
      key: `${sheet}:${label}`, sheet, label,
      // The designation alone says what kind of unit this is: this export
      // letters its windows (A, C, A-1), prefixes doors "Dr" and curtain
      // walls "CW". Size and configuration are a separate question and stay
      // empty unless the drawing is simple enough to read them, so a lettered
      // unit is a window that still needs its size checked. Tying the type to
      // the size reading left 17 of 27 definitions typeless, and every opening
      // matched to one could not become a unit.
      // Where the heading is a room it says nothing about the type, so that
      // stays empty for the AI or a person to read off the drawing.
      kind: !title ? "" as const : curtainWall ? "curtain_wall" as const : door ? "door" as const : "window" as const,
      widthMm: simpleWindow ? overall.mm : null,
      heightMm: simpleWindow ? sideDimensions[0].mm : null,
      ...(simpleWindow ? { divisions: { acrossMm: [panelWidths[0].x < panelWidths[1].x ? panelWidths[0].mm : panelWidths[1].mm] } } : {}),
      ...cadStyle(region),
      ...(simpleWindow ? { configuration: "Two fixed panels" } : {}),
      quantity: item?.quantity ?? null,
      crop,
      dimensions: [...new Set(dimensions.map(item => item.mm))],
      ...(angles.length ? { angles } : {}),
      ...(corner ? { cornerDeg: corner } : {}),
    }];
  });
  if (drafts.length) return drafts;
  const callouts = [...new Set(items.flatMap(item => { const match = CALLOUT.exec(item.text); return match ? [Number(match[1])] : []; }))];
  if (items.length && !callouts.length) return [];
  return [{
    key: `${sheet}:sheet`, sheet, label: `Sheet ${sheet}`, kind: "", widthMm: null, heightMm: null, configuration: "",
    quantity: null, material: "", crop: { left: 0, top: 0, right: 1, bottom: 1 }, dimensions: callouts,
  }];
}

/** What a drawing is called on screen: the unit number from its NO cell once
 * that is known, since it is what the plan's marks and the job's units use;
 * until then the sheet's own letter or room. */
export const cadDraftName = (draft: Pick<CadUnitDraft, "label" | "itemNumber">) => draft.itemNumber ? `No. ${draft.itemNumber}` : draft.label;
