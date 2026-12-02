import type { CadUnitDraft } from "./cadUnitPreview";

export interface PlanDrawingLabel {
  text: string;
  x: number;
  y: number;
  linework?: boolean;
}

export function matchPlanOpening(
  callout: { x: number; y: number },
  labels: readonly PlanDrawingLabel[],
  drafts: readonly CadUnitDraft[],
  mark?: string,
  allowItemMatch = false,
) {
  // "#07" on the plan and "7" in the CAD's NO. cell are the same item.
  const item = (value: string | undefined) => value?.trim().replace(/^#/, "").replace(/^0+(?=\d)/, "").toUpperCase();
  const normalizedMark = item(mark);
  if (allowItemMatch && normalizedMark) {
    // The whole mark first: "41A" is the drawing numbered 41A (or "41-A"),
    // however many openings carry it. Five 41A's are five of that one unit.
    const plain = (value: string | undefined) => item(value)?.replace(/[^A-Z0-9]/g, "");
    const whole = drafts.filter(draft => draft.itemNumber && plain(draft.itemNumber) === plain(normalizedMark));
    // Lettered marks only: a plain number goes through the family rules
    // below, which hold a mark back when the CAD has variants of its drawing.
    if (/[A-Z]/.test(normalizedMark) && whole.length === 1) return { draft: whole[0], tag: whole[0].label, linework: false, itemNumber: normalizedMark };
    const family = normalizedMark.replace(/^(\d+)-[A-Z]$/, "$1");
    const numbered = drafts.filter(draft => item(draft.itemNumber) === family);
    if (numbered.length) {
      if (numbered.length !== 1 || normalizedMark !== family) return null;
      const [draft] = numbered;
      if (drafts.some(other => other.label.toUpperCase().startsWith(draft.label.toUpperCase() + "-"))) return null;
      return { draft, tag: draft.label, linework: false, itemNumber: family };
    }
  }

  const nearest = labels.flatMap(label => {
    const tag = label.text.trim().replace(/^\(\s*|\s*\)$/g, "").toUpperCase();
    // A long schedule runs past Z into AA, AAA.
    if (!/^(?:[A-Z]{1,4}(?:-\d+)?|CW\d+)$/.test(tag)) return [];
    const distance = Math.hypot(label.x - callout.x, label.y - callout.y);
    if (distance > (label.linework ? .035 : .026)) return [];
    const exact = drafts.filter(draft => draft.label.toUpperCase().split(/\s*&\s*/).includes(tag));
    if (!exact.length) return [];
    const variants = drafts.filter(draft => draft.label.toUpperCase().startsWith(tag + " ("));
    return [{ tag, distance: distance - (label.linework ? .008 : 0), linework: !!label.linework, candidates: [...exact, ...variants] }];
  }).sort((a, b) => a.distance - b.distance);
  const first = nearest[0];
  if (!first) return null;
  if (first.candidates.length !== 1 || nearest.some(other => other.tag !== first.tag && other.distance - first.distance < .004)) return null;
  return { draft: first.candidates[0], tag: first.tag, linework: first.linework, itemNumber: undefined };
}
