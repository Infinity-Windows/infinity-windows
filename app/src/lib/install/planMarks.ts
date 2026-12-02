/** One physical opening callout as placed on a marked building plan. */
export interface PlanMarkCallout {
  mark: string;
  pageNumber: number;
  /** Normalized 0–1 pin on the PDF page. */
  x: number;
  y: number;
  /** Normalized size of the drawn number, when the annotation gave one. */
  labelW?: number | null;
  labelH?: number | null;
}

const MARK_TOKEN_RE = /^#?([A-Z]{0,3}-?\d{1,4}[A-Z]?)$/i;

/**
 * Parse FreeText annotation bodies that are plan mark callouts.
 * "6  6  6" → ["6","6","6"]; "13A 13B" → ["13A","13B"].
 * Notes like "#18A 1 of 2 not used" return null so they are not counted.
 */
export function parsePlanMarkAnnotation(text: string): string[] | null {
  const cleaned = text.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return null;
  if (/not\s*used|unused|n\/a|see\s+sheet|do\s+not/i.test(cleaned)) {
    return null;
  }

  const parts = cleaned.split(/[\s,;/|]+/).filter(Boolean);
  if (parts.length === 0) return null;

  const marks: string[] = [];
  for (const part of parts) {
    const match = part.match(MARK_TOKEN_RE);
    if (!match) return null;
    marks.push(match[1].toUpperCase());
  }
  return marks;
}

/** One run of page text, as the flattened-mark reader needs it (page units). */
export type PlanTextRun = { text: string; font: string; height: number; x: number; y: number; width: number };

/**
 * Marks that were typed onto a plan and then flattened into the page.
 *
 * A marked plan usually carries its marks as PDF comments, which is what the
 * callout reader looks for. Saved "flattened", the comments become ordinary
 * page text and that reader finds nothing (Matt, 2026-12-01: a whole job's
 * marked plans read as "no marked openings"). What still sets them apart from
 * the architect's own text: each flattened comment brings its own font, used
 * by that comment alone, and they are written large to be seen over the
 * drawing. So a mark is a run that parses as marks, in a font only a few runs
 * on the sheet use, at least twice the sheet's usual text height.
 */
export function flattenedPlanMarks(runs: readonly PlanTextRun[], parseMarks: (text: string) => string[] | null = parsePlanMarkAnnotation) {
  const heights = runs.map(run => run.height).filter(height => height > 0).sort((a, b) => a - b);
  const usual = heights[Math.floor(heights.length / 2)] ?? 0;
  const fontUse = new Map<string, number>();
  for (const run of runs) fontUse.set(run.font, (fontUse.get(run.font) ?? 0) + 1);
  return runs.flatMap(run => {
    if (!usual || run.height < usual * 2 || (fontUse.get(run.font) ?? 0) > 8) return [];
    const marks = parseMarks(run.text);
    if (!marks?.length) return [];
    const centers = markCentersAlongAnnotation(run.text);
    return marks.map((mark, index) => ({
      mark, x: run.x + run.width * (centers[index] ?? (index + .5) / marks.length), y: run.y - run.height / 2,
      width: run.width / marks.length, height: run.height,
    }));
  });
}

/** Count callouts per mark (e.g. #6 → 12). */
export function countCalloutsByMark(
  callouts: PlanMarkCallout[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const callout of callouts) {
    counts.set(callout.mark, (counts.get(callout.mark) ?? 0) + 1);
  }
  return counts;
}

const MARK_FIND_RE = /#?[A-Z]{0,3}-?\d{1,4}[A-Z]?/gi;

/**
 * Horizontal centers (0–1 along the annotation width) for each mark token in
 * a FreeText body, so "6   6  6" lands on each glyph instead of evenly
 * spacing blindly.
 */
export function markCentersAlongAnnotation(text: string): number[] {
  const cleaned = text.replace(/^\uFEFF/, "");
  const len = Math.max(cleaned.length, 1);
  const centers: number[] = [];
  MARK_FIND_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MARK_FIND_RE.exec(cleaned)) !== null) {
    if (!parsePlanMarkAnnotation(match[0])) continue;
    centers.push((match.index + match[0].length / 2) / len);
  }
  return centers;
}
