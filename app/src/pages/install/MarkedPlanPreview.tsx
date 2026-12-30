import { drawingName } from "./drawingName";
import type { ProjectOpening } from "../../lib/install/types";
import { importedPins } from "../../lib/install/importedPins";
import { listPlanOutlines, savePlanOutline } from "../../lib/install/api";
import building3Units from "../installerPilot/building3UnitDetails.json";
import { reviewCounts, compareCadQuantities, compareOpeningCounts, openingCountKey, overlappingOpeningIndexes, parsePreviewOpeningMarks, type ExpectedOpening } from "../../lib/install/planOpeningReview";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Plus, Sparkles, X } from "lucide-react";
import { cleanPlan } from "../../../../supabase/functions/_shared/cadReviewPrompt.mts";
import { aiCrop, askCadAi, AI_POOL, reviewOpeningWithAi, runPool, type AiMatch } from "./aiCadReview";
import { DrawingCompare, type CompareTarget } from "./DrawingCompare";
import { useQueryClient } from "@tanstack/react-query";
import { formatApiError } from "../../lib/errors";
import { planImportUnits, type ExistingUnit, type ManualImportDefinition } from "../../lib/install/unitImportFinish";
import { isUnitKind, unitKindLabel } from "../../lib/install/unitDetails";
import { formatInchesMm, MM_PER_INCH } from "../../lib/install/dimensionEntry";
import { fileStamp, continuesDraft, loadImportDraft, saveImportDraft } from "../../lib/install/importDraft";
import { refreshUnitDetails, saveUnitDetails } from "../../lib/install/unitDetailsApi";
import { estimateFacts } from "../../lib/install/materialSync";
import { materialSize, withEstimates } from "../../lib/install/unitMaterials";
import type { UnitDetails } from "../../lib/install/unitDetails";
import { knownPlanId, keepImportPlan, pinImportedUnit } from "../../lib/install/unitImportMap";
import { UnitBuilderFile } from "./UnitBuilderFile";
import { supplierMarks } from "../../lib/install/supplierCad";
import { matchPlanOpening, type PlanDrawingLabel } from "../../lib/install/matchCadPlanOpening";
import type { CadUnitDraft } from "../../lib/install/cadUnitPreview";
import { readOpeningSpans, sharesOpeningSpan } from "../../lib/install/planOpeningLinework";
import { ManualImportUnitFields, NO_CAD } from "./ManualImportUnitFields";
import { PlanMatchEvidence } from "./PlanMatchEvidence";
import { missedDoors, readDoorTags, type DoorTag } from "../../lib/install/doorTags";
import { labelClashes, labelOf } from "../../lib/install/markHint";
import { markedPlanElevation } from "../../lib/install/markedPlanFloor";
import { splitCalloutsByFloorPlan } from "../../lib/install/planDetails";
import { extractDrawingPages, extractPlanMarkCallouts, loadPdfTask } from "../../lib/install/pdf";
import { cadDraftName } from "../../lib/install/cadUnitPreview";

type Review = { mark: string; floor: string | null; drawing: string; manualDefinition?: ManualImportDefinition };
type ManualOpening = Review & { key: string; source?: { sheet: number; x: number; y: number } };
type SavedPlan = { reviewed: Record<string, Review>; excluded: string[]; manual: ManualOpening[]; notOnJob: string[];
  aiAnswers: Record<string, AiMatch>; labelAnswers: Record<string, "same" | "different" | "wrong">; cadWins: string[]; added: Record<string, string>; filled: Record<string, string> };
type Opening = { fromAi?:boolean; key: string; x: number; y: number; mark: string; sheet: number; floor: string | null; labels: PlanDrawingLabel[] };
type Result = { unresolved:number[]; views:string[]; elevationMarks: string[]; openings: Opening[]; repeats: number; source: string; pdf: PDFDocumentProxy; floorSheets: { floor: string; page: number }[]; nativeLabels: Record<number, PlanDrawingLabel[]>; building3: boolean };

const building3Counts = new Map<string, ExpectedOpening>();
for (const [id, unit] of Object.entries(building3Units)) {
  const floor = unit.location.split(" · ")[0];
  const mark = id.replace(/-\d+$/, "");
  const key = openingCountKey(mark, floor);
  const count = building3Counts.get(key)?.count ?? 0;
  building3Counts.set(key, { mark, floor, count: count + 1 });
}
const building3Reference = [...building3Counts.values()];

const fillWords = { kind: "type", configuration: "configuration", material: "material", width: "width", height: "height", shape: "slant or corner", panels: "panel widths" } as const;
const fillValue = (value: string | number) => typeof value === "number" ? formatInchesMm(value * MM_PER_INCH)
  : isUnitKind(value) ? unitKindLabel(value) : value;

export type PlanStep = "plan" | "match" | "review";
export type PlanSummary = { loaded: boolean; openings: number; attention: number; added: number };

const AutomaticMap = lazy(() => import("./AutomaticMap").then(module => ({ default: module.AutomaticMap })));

export function MarkedPlanPreview({ drafts: rawDrafts, cadSource, cadPdf, projectId, jobOpenings = [], existingCodes, existingUnits, cadBusy, step, onStep, onSummary, onFinished }: {
  drafts: readonly CadUnitDraft[];
  cadSource?: (sheet:number)=>string;
  cadPdf?: PDFDocumentProxy;
  projectId: string;
  /** Unit numbers already on the job, so Finish never reuses one. */
  existingCodes: readonly string[];
  /** The units on the job now: an opening that is one of them fills it in instead of adding it again. */
  existingUnits: readonly ExistingUnit[];
  jobOpenings?: readonly ProjectOpening[];
  /** The shop CAD is still being read, by the text reader or the AI. */
  cadBusy: boolean;
  /** Which stage of the import is on screen; null while the builder shows something else. */
  step: PlanStep | "cad" | null;
  onStep: (step: PlanStep | "cad") => void;
  /** Keeps the stepper's counts in step with a review whose state lives here. */
  onSummary: (summary: PlanSummary) => void;
  onFinished: (added: number, filled: number, mapStatus: string) => void;
}) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [reviewing, setReviewing] = useState<Opening>();
  const [reviewed, setReviewed] = useState<Record<string, Review>>({});
  // Unset until the person picks: the step opens on what needs them, and on
  // everything once nothing does (Matt, 2026-11-20: "by default show only
  // needs attention").
  const [picked, setFilter] = useState<"all" | "attention">();
  const [notOnJob, setNotOnJob] = useState<string[]>([]);
  // Door numbers the architect printed, read after the marks are on screen.
  const [tags, setTags] = useState<DoorTag[]>([]);
  const [labelAnswers, setLabelAnswers] = useState<Record<string, "same" | "different" | "wrong">>({});
  const [excluded, setExcluded] = useState<string[]>([]);
  const [manual, setManual] = useState<ManualOpening[]>([]);
  const [adding, setAdding] = useState<ManualOpening & { inlineFor?: string; validDimensions?: boolean }>();
  // Finish is the only place the import writes to the job. `added` remembers
  // which openings already became units so a retry after a dropped connection
  // picks up where it stopped instead of adding the first ones twice.
  const [drawingConflicts, setDrawingConflicts] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<Record<string, string>>({});
  // Openings whose unit was already on the job and has been filled in, by
  // that unit's id, and the differences the person ticked for the CAD to win.
  const [filled, setFilled] = useState<Record<string, string>>({});
  const [cadWins, setCadWins] = useState<string[]>([]);
  const receipts = useRef(new Map<string, { id: string; editId: string; code: string }>());
  const [confirming, setConfirming] = useState(false);
  const [finishing, setFinishing] = useState<{ done: number; total: number }>();
  const [finishError, setFinishError] = useState("");
  // What Finish keeps for the map: the plan itself (uploaded once, however
  // many times Finish is retried) and where each unit's mark was read.
  const keptPlan = useRef<{ file: File; plansetId: string }>(undefined);
  const pinned = useRef(new Map<string, string>());
  const [placeNow, setPlaceNow] = useState(true);
  const [mapNote, setMapNote] = useState("");
  // An AI answer that names a drawing is taken as the opening's match, the
  // same as one the matcher found: it shows as "AI matched", a person can
  // still open it and change it, and it is never marked as confirmed. They
  // used to wait as suggestions for a tap each, and nearly all were right
  // (Matt, 2026-12-01: "let ai just resolve things this clear").
  const [aiAnswers, setAiAnswers] = useState<Record<string, AiMatch>>({});
  const [aiRun, setAiRun] = useState<{ working: string[]; queued: string[]; done: number; total: number }>();
  const stopAi = useRef(false);
  const [viewing, setViewing] = useState<CompareTarget>();
  const clearReview = () => {
    stopAi.current = true;
    setMapNote("");
    pinned.current.clear();
    keptPlan.current = undefined;
    setAiAnswers({});
    setViewing(undefined);
    setDrawingConflicts({});
    setAdded({});
    setFilled({});
    setCadWins([]);
    receipts.current.clear();
    setConfirming(false);
    setFinishError("");
    setReviewed({});
    setExcluded([]);
    setManual([]);
    setAdding(undefined);
    setReviewing(undefined);
    setFilter(undefined);
    setNotOnJob([]);
    setLabelAnswers({});
  };

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    let task: ReturnType<typeof loadPdfTask> | undefined;
    let source: string | undefined;
    void (async () => {
      try {
        const bytes = await file.arrayBuffer();
        if (cancelled) return;
        task = loadPdfTask(bytes);
        const pdf = await task.promise;
        const [pages, callouts] = await Promise.all([extractDrawingPages(pdf), extractPlanMarkCallouts(pdf, parsePreviewOpeningMarks, { flattened: true })]);
        if (cancelled) return;
        const { planCallouts, repeatViewCallouts } = splitCalloutsByFloorPlan(callouts, pages);
        const floors = new Map(pages.map(page => [page.pageNumber, page.floor]));
        // Elevation sheets can mention a floor plan in their notes. The drawing
        // title takes precedence over those incidental references.
        const elevationSheets = new Set(pages.filter(page => markedPlanElevation(page.text)).map(page => page.pageNumber));
        const openings = planCallouts.filter(callout => !elevationSheets.has(callout.pageNumber));
        const repeats = repeatViewCallouts.length + planCallouts.length - openings.length;
        const aiSheets = new Set<number>();
        const missed = pages.filter(p => !elevationSheets.has(p.pageNumber) &&
          (!openings.length || p.floor) && !openings.some(o => o.pageNumber === p.pageNumber));
        const unresolved = missed.slice(8).map(p => p.pageNumber);
        for (const {pageNumber} of missed.slice(0,8)) {
          if (cancelled) return;
          try {
            const drawing = await aiCrop(pdf,pageNumber,{left:0,right:1,top:0,bottom:1},2000);
            if (cancelled) return;
            const response = await askCadAi({projectId,task:"planSheet",drawing});
            const {floor,marks} = cleanPlan(response);
            if (!marks.length) { unresolved.push(pageNumber); continue; }
            if (!floors.get(pageNumber)) floors.set(pageNumber,floor);
            aiSheets.add(pageNumber);
            for (const {mark,x,y} of marks) openings.push({pageNumber,mark,x:x/1000,y:y/1000});
          } catch { unresolved.push(pageNumber); }
        }
        const spans = new Map<number, Awaited<ReturnType<typeof readOpeningSpans>>>();
        const labels = new Map<number, PlanDrawingLabel[]>();
        for (const sheet of new Set([...openings.map(callout => callout.pageNumber), ...pages.filter(page => floors.get(page.pageNumber) && !elevationSheets.has(page.pageNumber)).map(page => page.pageNumber)])) {
          const page = await pdf.getPage(sheet);
          const viewport = page.getViewport({ scale: 1 });
          const content = await page.getTextContent();
          spans.set(sheet, await readOpeningSpans(page).catch(() => []));
          labels.set(sheet, content.items.flatMap(item => {
            if (!("str" in item)) return [];
            const [x, y] = viewport.convertToViewportPoint(item.transform[4] + item.width / 2, item.transform[5]);
            return [{ text: item.str, x: x / viewport.width, y: y / viewport.height }];
          }));
        }
        if (cancelled) return;
        source = URL.createObjectURL(file);
        // The plan of the unfinished import saved in this browser: its matches,
        // AI answers and decisions come back with it. Opening keys are the
        // callouts' order in the file, so the same file gives the same keys.
        const saved = loadImportDraft(projectId)?.plan as ({ file: { name: string; size: number } } & Partial<SavedPlan>) | undefined;
        if (saved && continuesDraft([saved.file], [fileStamp(file)])) {
          setReviewed(saved.reviewed ?? {});
          setExcluded(saved.excluded ?? []);
          setManual(saved.manual ?? []);
          setNotOnJob(saved.notOnJob ?? []);
          setLabelAnswers(saved.labelAnswers ?? {});
          setAiAnswers(saved.aiAnswers ?? {});
          setCadWins(saved.cadWins ?? []);
          setAdded(saved.added ?? {});
          setFilled(saved.filled ?? {});
        }
        setResult({
          views:pages.flatMap(p=>p.views),
          elevationMarks: [...new Set(callouts.filter(c=>elevationSheets.has(c.pageNumber)).map(c=>c.mark))],
          openings: openings.map((callout, index) => ({
            fromAi: aiSheets.has(callout.pageNumber), key: `plan-${index}`, x: callout.x, y: callout.y, mark: callout.mark, sheet: callout.pageNumber, floor: floors.get(callout.pageNumber) ?? null,
            labels: (labels.get(callout.pageNumber) ?? [])
              .filter(label => Math.hypot(label.x - callout.x, label.y - callout.y) <= .035)
              .map(label => ({
              ...label, x: label.x - callout.x, y: label.y - callout.y,
              linework: sharesOpeningSpan(callout, label, spans.get(callout.pageNumber) ?? []),
              })),
          })),
          repeats, unresolved,
          source, pdf, nativeLabels: Object.fromEntries(labels),
          floorSheets: pages.flatMap(page => {
            const floor = floors.get(page.pageNumber);
            return floor ? [{ floor, page: page.pageNumber }] : [];
          }),
          building3: pages.some(page => /\bBUILDING\s+3\s+LEVEL\s+1\s+FLOOR\s+PLAN\b/i.test(page.text)) &&
            pages.some(page => /\bBUILDING\s+3\s+LEVEL\s+2\s+FLOOR\s+PLAN\b/i.test(page.text)),
        });
      } catch {
        if (!cancelled) setError("Forge couldn’t read this marked plan PDF.");
      }
    })();
    return () => {
      cancelled = true;
      if (source) URL.revokeObjectURL(source);
      void task?.destroy();
    };
  }, [file, projectId]);

  useEffect(() => {
    if (!result) return;
    let gone = false;
    void (async () => {
      const read: DoorTag[] = [];
      for (const sheet of new Set(result.openings.map(opening => opening.sheet))) {
        if (gone) return;
        const page = await result.pdf.getPage(sheet);
        read.push(...await readDoorTags(page, result.openings.filter(opening => opening.sheet === sheet)));
      }
      if (!gone) setTags(read);
    })().catch(() => undefined);
    return () => { gone = true; setTags([]); };
  }, [result]);

  // Kept as it changes. `result` arrives together with whatever was restored,
  // so a saved plan is never overwritten by an empty one. An AI answer that
  // failed is left out, so it is asked again next time.
  useEffect(() => {
    if (!result || !file) return;
    const plan: SavedPlan & { file: { name: string; size: number } } = { file: fileStamp(file), reviewed, excluded, manual, notOnJob, labelAnswers, cadWins, added, filled,
      aiAnswers: Object.fromEntries(Object.entries(aiAnswers).filter(([, answer]) => !answer.failed)) };
    saveImportDraft(projectId, { plan });
  }, [projectId, result, file, reviewed, excluded, manual, notOnJob, labelAnswers, aiAnswers, cadWins, added, filled]);

  const openings = (result?.openings ?? []).filter(opening => !excluded.includes(opening.key));
  const drafts = supplierMarks(rawDrafts, (result?.openings ?? []).map(o=>o.mark));
  const countMatches = result?.building3 ? drafts.flatMap(draft => {
    if (!draft.itemNumber || !draft.quantity || drafts.filter(option => option.itemNumber === draft.itemNumber).length !== 1) return [];
    const rows = openings.filter(row => row.mark.trim().replace(/^#/, "") === draft.itemNumber);
    const hasVariant = drafts.some(option => option.label.toUpperCase().startsWith(draft.label.toUpperCase() + "-"));
    return hasVariant && rows.length === draft.quantity ? [{ draft, rows }] : [];
  }) : [];
  const countMatchByKey = new Map(countMatches.flatMap(({ draft, rows }) => rows.map(row => [row.key, draft] as const)));
  const overlaps = overlappingOpeningIndexes(openings);
  const preview = openings.map((opening, index) => {
    const review = reviewed[opening.key];
    // A plan mark that is a CAD drawing's item number is that drawing, on
    // every job. This was only allowed for Building 3, so another job's
    // openings all came out unmatched however plainly the numbers agreed
    // (Matt, 2026-12-01).
    const match = matchPlanOpening({ x: 0, y: 0 }, opening.labels, drafts, opening.mark, true);
    const found = match?.draft ?? countMatchByKey.get(opening.key);
    const aiDrawing = review || found ? undefined : drafts.find(draft => draft.key === aiAnswers[opening.key]?.key);
    const drawing = review ? drafts.find(draft => draft.key === review.drawing) : found ?? aiDrawing;
    return { opening, key: opening.key, review, match, drawing, byAi: !!aiDrawing, mark: review?.mark ?? opening.mark,
      floor: review ? review.floor : opening.floor, overlap: overlaps.has(index) && !review };
  });
  const manualRows = manual.map(row => ({
    ...row, drawingLabel: (found => found && cadDraftName(found))(drafts.find(draft => draft.key === row.drawing)),
    sheet: row.source?.sheet ?? result?.floorSheets.find(sheet => sheet.floor === row.floor)?.page,
  }));
  const reference = result?.building3 ? building3Reference : [];
  const discrepancies = compareOpeningCounts(
    [...preview.map(row => ({ ...row.opening, mark: row.mark, floor: row.floor })),
      ...manual.map(row => ({ ...row, sheet: 0, x: 0, y: 0 }))], reference,
  );
  const missingCandidates = ({ mark, floor, at }: { mark: string; floor: string; at?: { sheet: number; x: number; y: number } }): Opening[] =>
    at ? [{ key: `candidate:${at.sheet}:${mark}:tag`, mark, floor, sheet: at.sheet, x: at.x, y: at.y, labels: [] }] : result?.floorSheets.filter(sheet => sheet.floor === floor).flatMap(({ page }) =>
      (result.nativeLabels[page] ?? []).filter(label => label.text.trim().toUpperCase() === mark.toUpperCase())
        .map((label, index) => ({
          key: `candidate:${page}:${mark}:${index}`, mark, floor, sheet: page, x: label.x, y: label.y, labels: [],
        })).filter(candidate => !manual.some(row => row.source?.sheet === candidate.sheet &&
          Math.hypot(row.source.x - candidate.x, row.source.y - candidate.y) < .0025))) ?? [];
  // An opening the count expects and the plan read did not find needs a person
  // as much as one it found and could not match, so it is counted with them
  // until it is kept, added, or marked as not on this job.
  const plain = (mark: string) => mark.trim().replace(/^#/, "").toUpperCase();
  // A plan may number its doors and the crew its openings from 1 as well, so a
  // tag that repeats a mark is called "Door 4" and never taken for unit 4.
  const marked = new Set(openings.map(opening => plain(opening.mark)));
  const onJob = (mark: string) => !marked.has(plain(mark)) &&
    existingUnits.some(unit => [unit.mark ?? "", unit.code, unit.code.replace(/-\d+$/, "")].some(name => plain(name) === plain(mark)));
  const spots = missedDoors(tags, [
    ...preview.map(row => ({ ...row.opening, kind: row.drawing?.kind, widthMm: row.drawing?.widthMm, heightMm: row.drawing?.heightMm })),
    ...manual.flatMap(row => row.source ? [row.source] : []),
  ]).map(tag => ({ ...tag, mark: marked.has(tag.mark) ? `Door ${tag.mark}` : tag.mark,
    floor: result?.floorSheets.find(sheet => sheet.page === tag.sheet)?.floor ?? "Floor unclear" }));
  type Missing = ExpectedOpening & { found: number; id: string; at?: { sheet: number; x: number; y: number } };
  const expected: Missing[] = discrepancies.filter(row => row.found < row.count).map(row => ({ ...row, id: openingCountKey(row.mark, row.floor),
    at: row.count - row.found === 1 ? spots.find(tag => openingCountKey(tag.mark, tag.floor) === openingCountKey(row.mark, row.floor)) : undefined }));
  const missing: Missing[] = [...expected, ...spots.filter(tag => !expected.some(row => row.id === openingCountKey(tag.mark, tag.floor)) &&
    !manual.some(row => row.floor === tag.floor && plain(row.mark) === plain(tag.mark)))
    .map(tag => ({ mark: tag.mark, floor: tag.floor, count: 1, found: 0, id: `door:${tag.sheet}:${tag.x.toFixed(4)}:${tag.y.toFixed(4)}`, at: tag }))]
    .filter(row => !notOnJob.includes(row.id) && !onJob(row.mark));
  const shortage = missing.reduce((total, row) => total + row.count - row.found, 0);
  // Every job: what each shop drawing says its quantity is, against the
  // openings matched to it. This replaced a check that only knew Building 3's
  // item numbers (Matt, 2026-11-20: work from CAD quantities on every job).
  const links = [...preview.map(row => row.drawing?.key), ...manual.map(row => row.drawing || undefined)];
  const quantityCheck = compareCadQuantities(links, drafts);
  const assigned = new Set(links);
  const unused = drafts.filter(d=>d.numberedTable && d.itemNumber && !assigned.has(d.key));
  const elevationOnly = unused.filter(d=>result?.elevationMarks.includes(d.itemNumber!));
  const quantitiesFor = (opening: Opening) => {
    const current = preview.find(row => row.key === opening.key)?.drawing?.key;
    return reviewCounts(links, drafts, current);
  };
  const quantityOff = quantityCheck.filter(row => row.found !== row.expected);
  // One mark left without a drawing and one drawing left one opening short:
  // they are probably each other, under numbers that disagree between the plan
  // and the shop CAD (a plan's 55 against the CAD's 56). Offered, never taken:
  // the row's evidence opens on it, and the person links it there once they
  // see the two agree. The row itself says nothing extra (Matt, 2026-12-01).
  const unmatchedRows = preview.filter(row => !row.drawing && !row.review?.manualDefinition);
  const shortDrawings = quantityCheck.filter(row => row.found < row.expected);
  const lastLeft = unmatchedRows.length === 1 && shortDrawings.length === 1 && shortDrawings[0].expected - shortDrawings[0].found === 1
    ? { key: unmatchedRows[0].key, draft: shortDrawings[0].draft } : undefined;
  const incomplete = (d?: CadUnitDraft) => !d?.kind || (d.numberedTable && (!d.widthMm || !d.heightMm));
  const attention = (row: typeof preview[number]) => (row.opening.fromAi && !row.review) || row.overlap || !row.floor || (!row.review?.manualDefinition && incomplete(row.drawing));
  // Why an opening is held, in the order a person would settle it.
  const cause = (row: typeof preview[number]) => row.opening.fromAi && !row.review ? "read by AI, confirm the mark" : row.overlap ? "may be a duplicate"
    : !row.floor ? "no floor" : !row.drawing ? "no matching drawing" : "type or size missing";
  const manualNeedsAttention = (row: typeof manualRows[number]) =>
    !row.floor || (!row.manualDefinition && incomplete(drafts.find(draft => draft.key === row.drawing)));
  const openingAttention = preview.filter(attention).length + missing.length + manualRows.filter(manualNeedsAttention).length;
  const needsAttention = openingAttention;
  const filter = picked ?? (openingAttention ? "attention" : "all");
  const floorTotals = new Map<string, number>();
  for (const row of [...preview, ...manualRows]) {
    const floor = row.floor ?? "Floor unclear";
    floorTotals.set(floor, (floorTotals.get(floor) ?? 0) + 1);
  }
  const startManual = (mark = "", floor: string | null = null, inlineFor?: string, source?: ManualOpening["source"]) => {
    setReviewing(undefined);
    setAdding({ key: crypto.randomUUID(), mark, floor, drawing: "", inlineFor, source });
  };
  const visible = preview.filter(row => filter === "all" || attention(row));
  const visibleManual = manualRows.filter(row => filter === "all" || manualNeedsAttention(row));
  const matchFloors = new Set([...visible, ...visibleManual, ...missing].map(row => row.floor ?? "Floor unclear"));
  const sortedMatchFloors = [...matchFloors].sort((a, b) => Number(a === "Floor unclear") - Number(b === "Floor unclear") || a.localeCompare(b, undefined, { numeric: true }));

  // The family drawing a lettered mark belongs to ("1-A" belongs with item 1),
  // and how many plain marks of that family the plan has.
  const familyOf = (opening: Opening) => ({
    // For a revision label, give the reviewer the original and any small
    // set of unused supplier cells. Neither fact alone establishes a match.
    comparisonKeys: drafts.filter(d=>d.numberedTable && d.itemNumber &&
      (opening.mark===d.itemNumber+"-ADD" || (unused.length<=2 && unused.includes(d)))).map(d=>d.key),
    relatedDraft: /^(\d+)-[A-Z]$/i.test(opening.mark)
      ? drafts.find(draft => draft.itemNumber === opening.mark.split("-")[0]) : undefined,
    familyCount: openings.filter(row => row.mark === opening.mark.split("-")[0]).length,
  });
  const fullScreen = (opening: Opening, draft: CadUnitDraft | undefined, focus: "plan" | "cad") => result && setViewing({
    focus, title: `Mark ${opening.mark}${opening.floor ? ` · ${opening.floor}` : ""}`,
    plan: { pdf: result.pdf, sheet: opening.sheet, x: opening.x, y: opening.y },
    cad: cadPdf && draft ? { pdf: cadPdf, draft } : undefined,
  });
  const unclearForAi = preview.filter(row => !row.review && !row.drawing && !aiAnswers[row.key]);
  const askAiForUnclear = async () => {
    if (!result || aiRun || !unclearForAi.length) return;
    const rows = unclearForAi;
    stopAi.current = false;
    setAiRun({ working: [], queued: rows.map(row => row.key), done: 0, total: rows.length });
    await runPool(rows, AI_POOL, async row => {
      setAiRun(now => now && { ...now, working: [...now.working, row.key], queued: now.queued.filter(key => key !== row.key) });
      const answer = await reviewOpeningWithAi({ projectId, opening: row.opening, plan: result.pdf, cad: cadPdf, drafts, quantities: quantitiesFor(row.opening), ...familyOf(row.opening) });
      setAiAnswers(old => ({ ...old, [row.key]: answer }));
      setAiRun(now => now && { ...now, working: now.working.filter(key => key !== row.key), done: now.done + 1 });
    }, () => stopAi.current);
    setAiRun(undefined);
  };
  // The second automatic AI pass: once the floor plan is read, every opening
  // the matcher left without a drawing is compared by the AI, with the plan's
  // counts and the CAD quantities beside it. It waits for the shop CAD to
  // finish, because the definitions (and their item numbers) are what the
  // matcher works from. Once per plan; the button remains for a second look.
  const autoAsked = useRef<Result>(undefined);
  useEffect(() => {
    if (!result || cadBusy || !drafts.length || autoAsked.current === result) return;
    autoAsked.current = result;
    void askAiForUnclear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, cadBusy, drafts.length]);

  const evidence = step === "match" && result && reviewing && <PlanMatchEvidence key={reviewing.key}
        opening={reviewing} plan={result.pdf} cad={cadPdf} drafts={drafts} projectId={projectId}
        // The same drawing the row shows as "Suggested", count matches
        // included, so the evidence opens on it instead of on nothing.
        suggested={matchPlanOpening({ x: 0, y: 0 }, reviewing.labels, drafts, reviewing.mark, true)?.draft ?? countMatchByKey.get(reviewing.key)
          ?? (lastLeft?.key === reviewing.key ? lastLeft.draft : undefined)}
        reviewed={reviewed[reviewing.key]}
        ai={aiAnswers[reviewing.key]} onAi={answer => setAiAnswers(old => ({ ...old, [reviewing.key]: answer }))}
        onFullScreen={(draft, focus) => fullScreen(reviewing, draft, focus)}
        quantities={quantitiesFor(reviewing)}
        {...familyOf(reviewing)}
        onReviewed={value => {
          if (reviewing.key.startsWith("candidate:")) {
            setManual(old => [...old, { ...value, key: reviewing.key, source: {
              sheet: reviewing.sheet, x: reviewing.x, y: reviewing.y,
            } }]);
          } else setReviewed(old => ({ ...old, [reviewing.key]: value }));
        }}
        onClose={() => setReviewing(undefined)} />;

  const total = preview.length + manual.length;
  const matched = preview.filter(row => row.drawing).length + manualRows.filter(row => row.drawingLabel).length;
  const loaded = !!result;
  const addedCount = Object.keys(added).length;
  useEffect(() => {
    onSummary({ loaded, openings: total, attention: needsAttention, added: addedCount });
  }, [loaded, total, needsAttention, addedCount, onSummary]);
  const pins = [
    ...preview.map(row => ({ ...row.opening, mark: row.mark, floor: row.floor, drawing: row.drawing && {sheet:row.drawing.sheet,crop:row.drawing.crop} })),
    ...manual.flatMap(row => row.source ? [{ ...row.source, key: row.key, mark: row.mark }] : []),
  ];
  const saved = importedPins(knownPlanId(file, projectId), pins, jobOpenings);
  // On resume, newly supplied dimensions can fill a previously saved unit.
  // Use its original identity instead of assigning another clone.
  const previousId = (key: string) => filled[key] ?? existingUnits.find(unit => unit.code === added[key])?.id;
  const ready = [
    ...preview.filter(row => !attention(row)).map(row => ({ key: row.key, mark: row.mark, floor: row.floor,
      sheet: row.opening.sheet, draft: row.drawing, manualDefinition: row.review?.manualDefinition })),
    ...manualRows.filter(row => !manualNeedsAttention(row)).map(row => ({ key: row.key, mark: row.mark, floor: row.floor,
      sheet: row.sheet, draft: drafts.find(draft => draft.key === row.drawing), manualDefinition: row.manualDefinition })),
  ].filter(row => (!added[row.key] && !filled[row.key]) || previousId(row.key));
  // Hold the pins of unresolved openings aside so another clone cannot claim them.
  const reserved = new Set<string>();
  for (const key of [...Object.keys(saved), ...Object.keys(added), ...Object.keys(filled)]) {
    if (ready.some(row => row.key === key)) continue;
    const id = previousId(key) ?? saved[key]?.id;
    if (id) reserved.add(id);
  }
  const plannedWith = (rows: typeof ready) => planImportUnits(
    rows.map(row => ({ ...row, pinnedUnitId: previousId(row.key) ?? saved[row.key]?.id })),
    [...existingCodes, ...Object.values(added)],
    existingUnits.filter(unit => !reserved.has(unit.id)),
    new Set(cadWins),
  );
  // Every unit the job would have after Finish, under the label it is written with.
  const whole = plannedWith(ready);
  const drawingOf = (key: string) => ready.find(row => row.key === key)?.draft?.key;
  const linkedDrawing = new Map([...whole.linked].map(([key, unit]) => [unit.id, drawingOf(key)]));
  const newMarks = new Set(whole.units.map(unit => plain(unit.mark)));
  const clashes = labelClashes([
    ...existingUnits.map(unit => ({ code: unit.code, mark: labelOf(unit.code, unit.mark), floor: unit.details.floor ?? unit.details.planFloor ?? null, drawing: linkedDrawing.get(unit.id) })),
    ...whole.units.map(unit => ({ code: unit.code, mark: unit.mark, floor: unit.floor, drawing: drawingOf(unit.key) })),
  ], new Map(drafts.flatMap(draft => draft.quantity ? [[draft.key, draft.quantity] as const] : [])));
  // "Same window" holds back the one not on the job yet. A unit already on the job is never touched here.
  const held = new Set(clashes.filter(clash => labelAnswers[clash.id] === "same").flatMap(clash => {
    const fresh = clash.id.split("|").filter(mark => newMarks.has(mark) && !existingUnits.some(unit => plain(labelOf(unit.code, unit.mark)) === mark));
    return fresh.length === 1 ? fresh : [];
  }));
  const toFinish = held.size ? plannedWith(ready.filter(row => !held.has(plain(row.mark)) || previousId(row.key))) : whole;
  const changes = toFinish.fills.filter(fill => fill.filled.length > 0);
  const writes = toFinish.units.length + changes.length;
  const unitWord = writes === 1 ? "unit" : "units";
  const finishWords = [changes.length ? `fill in ${changes.length}` : "", toFinish.units.length ? `add ${toFinish.units.length}` : ""].filter(Boolean).join(" and ");
  const unmatched = preview.filter(row => !row.drawing && !row.review && !row.overlap && !saved[row.key] && !added[row.key]);
  const offerScope = !cadBusy && !result?.building3 && !manual.length && unmatched.length > 0 &&
    unmatched.length < preview.length && !quantityOff.length &&
    drafts.every(d=>assigned.has(d.key) && !incomplete(d)) &&
    preview.every(row=>unmatched.includes(row) || !attention(row));
  // A complete panel chain can be checked against plan jambs while a
  // conflicting rough size still holds the unit out of Finish.
  const candidates = preview.flatMap(row => {
    const d=row.drawing;
    if (!d?.conflictingSize || d.widthMm || d.heightMm || !d.kind || !row.floor ||
        row.overlap || row.opening.fromAi || row.review?.manualDefinition || saved[row.key] ||
        previousId(row.key) || !attention(row)) return [];
    return [{key:row.key,code:row.mark+" (review)",mark:row.mark,floor:row.floor,
      details:{kind:d.kind,planFloor:row.floor},conflictingSize:d.conflictingSize,reason:"Size under review"}];
  });
  const modelUnits = [...candidates, ...toFinish.units, ...toFinish.fills, ...pins.flatMap(pin => {
    const unit = toFinish.linked.get(pin.key);
    if (!unit || toFinish.fills.some(fill => fill.key === pin.key)) return [];
    return [{ key: pin.key, code: unit.code, details: unit.details, mark: pin.mark,
      floor: unit.details.floor ?? unit.details.planFloor ?? null, reason: "Existing unit" }];
  })];
  const causes = new Map<string, number>();
  for (const row of preview.filter(attention)) causes.set(cause(row), (causes.get(cause(row)) ?? 0) + 1);
  const disagreeing = pins.filter(pin => drawingConflicts[pin.key]).map(pin => pin.mark);
  const possibleDuplicates = preview.filter(row => row.overlap && !added[row.key]).length;
  const finish = async () => {
    if (finishing || cadBusy || !writes) return;
    // The numbers are fixed here, before the first write, so the list the
    // person confirmed is the list that gets added even as the job's own unit
    // list refreshes underneath.
    const units = toFinish.units;
    const fills = changes;
    setConfirming(false);
    setFinishError("");
    setFinishing({ done: 0, total: units.length + fills.length });
    let done = 0;
    let filledNow = 0;
    // The map is a bonus on top of the units: nothing here may fail the
    // import, so each step that cannot be kept is counted and said plainly.
    const spots = new Map<string, { sheet: number; x: number; y: number }>([
      ...preview.map(row => [row.key, row.opening] as const),
      ...manual.flatMap(row => row.source ? [[row.key, row.source] as const] : []),
    ]);
    let unpinned = 0;
    // Every imported unit gets its first materials estimate as it is saved.
    const facts = await estimateFacts(client, projectId);
    const estimated = (details: UnitDetails) => withEstimates(details, materialSize({ unit_details: details, window_types: null }), facts);
    if (units.length && file && result && keptPlan.current?.file !== file) {
      pinned.current.clear();
      await keepImportPlan(projectId, file, result.pdf.numPages)
        .then(plansetId => { keptPlan.current = { file, plansetId }; })
        .catch(() => { keptPlan.current = undefined; });
    }
    const plansetId = keptPlan.current?.file === file ? keptPlan.current?.plansetId : undefined;
    try {
      // Units already on the job first: the same record, with what it lacked.
      for (const fill of fills) {
        const receipt = receipts.current.get(fill.key) ?? { id: fill.unitId, editId: crypto.randomUUID(), code: fill.code };
        receipts.current.set(fill.key, receipt);
        const write = { id: fill.unitId, editId: receipt.editId, projectId, create: false, code: fill.code,
          details: estimated(fill.details), previousCode: fill.code, previousDetails: fill.previousDetails, reason: fill.reason };
        const applied = await saveUnitDetails(write);
        receipts.current.delete(fill.key);
        setFilled(old => ({ ...old, [fill.key]: fill.unitId }));
        setFinishing({ done: ++filledNow, total: units.length + fills.length });
        await refreshUnitDetails(client, write, applied).catch(() => { void client.invalidateQueries({ queryKey: ["openings", projectId] }); });
      }
      for (const unit of units) {
        const receipt = receipts.current.get(unit.key) ?? { id: crypto.randomUUID(), editId: crypto.randomUUID(), code: unit.code };
        receipts.current.set(unit.key, receipt);
        const spot = spots.get(unit.key);
        const details = estimated(plansetId && spot ? { ...unit.details, drawingSource: {
          plansetId, sheet: spot.sheet, x: spot.x, y: spot.y, arc: unit.arc, divisions: unit.divisions,
          courtyard: unit.courtyard, conflict: drawingConflicts[unit.key],
        } } : unit.details);
        const write = { id: receipt.id, editId: receipt.editId, projectId, create: true, code: receipt.code,
          details, previousCode: null, previousDetails: {}, reason: unit.reason };
        const applied = await saveUnitDetails(write);
        if (placeNow && plansetId && spot) {
          await pinImportedUnit(receipt.id, plansetId, spot)
            .then(() => { pinned.current.set(unit.key, receipt.id); })
            .catch(() => { unpinned++; });
        } else unpinned++;
        receipts.current.delete(unit.key);
        setAdded(old => ({ ...old, [unit.key]: receipt.code }));
        setFinishing({ done: ++done + filledNow, total: units.length + fills.length });
        await refreshUnitDetails(client, write, applied).catch(() => { void client.invalidateQueries({ queryKey: ["openings", projectId] }); });
      }
      const untraced: number[] = [];
      if (placeNow && plansetId && result && pinned.current.size) {
        const sheets = new Set(pins.filter(p => pinned.current.has(p.key)).map(p => p.sheet));
        try {
          const { assembleModel, drawingGeometry } = await import("./automaticModel");
          const { reviewPlan } = await import("./planReview");
          const guides=await reviewPlan(result.pdf,projectId,pins.map(p=>p.sheet));
          const model = assembleModel(await drawingGeometry(result.pdf, pins), pins, modelUnits, pinned.current,guides);
          const existing = await listPlanOutlines(projectId, plansetId);
          // A repeated import must never replace a hand trace or a Studio model.
          for (const sheet of sheets) {
            if (existing.some(row => row.page_number === sheet)) continue;
            const outline = model.floors.find(f => f.outline.page_number === sheet)?.outline;
            if (!outline) { untraced.push(sheet); continue; }
            await savePlanOutline({ projectId, plansetId, pageNumber: sheet, points: outline.points,
              pageAspect: outline.page_aspect, features: outline.features }).catch(() => { untraced.push(sheet); });
          }
        } catch { untraced.push(...sheets); }
      }
      for (const key of ["planOutlines", "openings", "plansets"]) void client.invalidateQueries({ queryKey: [key, projectId] });
      const mapStatus = !units.length ? "" : !plansetId ? "The plan could not be saved, so these units are not on the map yet."
        : !placeNow ? ""
        : [unpinned ? `${unpinned} could not be put on the map.` : "",
          untraced.length ? `The walls on plan sheet ${untraced.join(", ")} could not be traced.` : ""].filter(Boolean).join(" ") || "Open the map to check where they landed.";
      setMapNote(mapStatus);
      onFinished(done, filledNow, mapStatus);
    } catch (error) {
      // A refusal means this number will never save; drop the receipt so the
      // next try numbers the unit afresh. A dropped connection keeps it, so
      // the retry is recognised as the same unit.
      const stopped = filledNow < fills.length ? fills[filledNow] : units[done];
      if ((error as { code?: string })?.code && stopped) receipts.current.delete(stopped.key);
      setFinishError(`${done + filledNow ? `Saved ${done + filledNow} of ${units.length + fills.length}. ` : ""}${formatApiError(error)}`);
    } finally {
      setFinishing(undefined);
    }
  };
  const sortedFloors = [...floorTotals].sort(([a], [b]) => Number(a === "Floor unclear") - Number(b === "Floor unclear") ||
    a.localeCompare(b, undefined, { numeric: true }));
  const nextUnclear = preview.find(row => attention(row) && row.key !== reviewing?.key);
  const openEvidence = (opening: Opening) => {
    // The evidence opens under its row, so the row has to be in the list.
    const row = preview.find(item => item.key === opening.key);
    if (row && filter === "attention" && !attention(row)) setFilter("all");
    setAdding(undefined);
    setReviewing(opening);
  };
  // Wherever it was opened from, bring the evidence into view: its row may be
  // well down a long floor, or the button may be in the count check above.
  const reviewingKey = step === "match" ? reviewing?.key : undefined;
  useEffect(() => {
    if (!reviewingKey) return;
    const frame = requestAnimationFrame(() => (document.querySelector(".cad-plan-review-item[data-open=true]") ?? document.querySelector(".cad-plan-evidence"))
      ?.scrollIntoView({ block: "start", behavior: "smooth" }));
    return () => cancelAnimationFrame(frame);
  }, [reviewingKey]);
  const needPlan = <div className="ub-empty">
    <h2>Add the marked plans first</h2>
    <div className="ub-actions">
      <button type="button" data-variant="primary" onClick={() => onStep("plan")}>Go to marked plans</button>
    </div>
  </div>;

  const addingWithoutCad = adding?.drawing === NO_CAD;
  const addingHasDefinition = addingWithoutCad
    ? !!adding?.manualDefinition?.kind && adding.validDimensions !== false
    : !!drafts.find(draft => draft.key === adding?.drawing)?.kind;
  const manualForm = adding && <form className="cad-plan-evidence ub-inline-form" onSubmit={event => {
    event.preventDefault();
    const mark = adding.mark.trim();
    const floor = adding.floor?.trim();
    if (!mark || !floor || !addingHasDefinition) return;
    const { inlineFor: _, validDimensions: __, ...opening } = adding;
    setManual(old => [...old.filter(row => row.key !== adding.key), { ...opening, mark, floor, drawing: opening.drawing === NO_CAD ? "" : opening.drawing }]);
    setAdding(undefined);
  }}>
    <h3>Define opening</h3>
    <label>Opening mark <input required autoFocus value={adding.mark} onChange={event => setAdding({ ...adding, mark: event.target.value })}/></label>
    <label>Floor <input required value={adding.floor ?? ""} onChange={event => setAdding({ ...adding, floor: event.target.value })}/></label>
    <label>Shop drawing <select value={adding.drawing}
      onChange={event => setAdding({ ...adding, drawing: event.target.value, manualDefinition: undefined, validDimensions: true })}>
      <option value="">Choose a drawing</option><option value={NO_CAD}>No CAD</option>
      {drafts.map(draft => <option key={draft.key} value={draft.key} title={draft.sourceName}>{cadDraftName(draft)}{draft.itemNumber ? ` · ${draft.label}` : ""} · {draft.sourceName ? drawingName(draft.sourceName) : "CAD"} · Sheet {draft.sourceSheet ?? draft.sheet}</option>)}
    </select></label>
    {addingWithoutCad && adding.manualDefinition && <ManualImportUnitFields value={adding.manualDefinition}
      onChange={manualDefinition => setAdding(current => current && { ...current, manualDefinition })}
      onValidChange={validDimensions => setAdding(current => current && { ...current, validDimensions })}/>}
    <div className="ub-actions">
      <button type="button" data-variant="ghost" onClick={() => setAdding(undefined)}>Cancel</button>
      {addingWithoutCad && !adding.manualDefinition
        ? <button type="button" data-variant="primary" onClick={() => setAdding({ ...adding, manualDefinition: {} })}>Define Unit</button>
        : <button type="submit" data-variant="primary" disabled={!adding.mark.trim() || !adding.floor?.trim() || !addingHasDefinition}>
          {addingWithoutCad ? "Add to units" : "Link opening"}
        </button>}
    </div>
  </form>;

  return <>
    {result && step && step !== "cad" && <div>
      {step !== "plan" && <p role="status"><strong>{writes} ready to save</strong>{needsAttention > 0 && <> · {needsAttention} need a look{causes.size > 0 && <> ({[...causes].map(([why, count]) => `${count} ${why}`).join("; ")})</>}</>}</p>}
      {result.unresolved.length > 0 && <p role="status">No unit marks were found on sheet {result.unresolved.join(", ")}. Check for missed openings.</p>}
      {preview.some(r=>r.opening.fromAi && !r.review) && <p role="status">AI read the marks on sheet {[...new Set(preview.filter(r=>r.opening.fromAi).map(r=>r.opening.sheet))].join(", ")}. Confirm each one before saving.</p>}
      {step==="match" && offerScope && <div className="ub-suggest">
        <p>Every shop drawing is matched. These have no drawing: {unmatched.map(r=>r.mark).join(", ")}. Leave them out if we are not installing them.</p>
        <button type="button" onClick={()=>setExcluded(keys=>[...keys,...unmatched.map(r=>r.key)])}>Leave them out</button>
      </div>}
      {step==="match" && excluded.length>0 && <button type="button" onClick={()=>setExcluded([])}>Bring back everything left out</button>}
    </div>}
    {viewing && <DrawingCompare target={viewing} onClose={() => setViewing(undefined)}/>}
    <div className="ub-step-body" hidden={step !== "plan"}>
      <div className="ub-step-title">
        <h2>Marked plans</h2>
      </div>
      <UnitBuilderFile projectId={projectId} label="Marked floor plan PDF" hint="Drop the marked floor plan here, or choose it." file={file} inputRef={input}
        status={error ? "Could not be read" : !result ? "Reading the plan…"
          : `${result.pdf.numPages} sheets · ${result.openings.length} openings found`}
        onPick={next => {
          setResult(undefined);
          clearReview();
          setError("");
          setFile(next);
        }}
        onRemove={() => {
          if (input.current) input.current.value = "";
          setFile(null);
          setResult(undefined);
          clearReview();
          setError("");
        }}/>
      {error && <p role="alert" className="ub-alert">{error}</p>}
      {result && <>
        <dl className="ub-tiles" role="status">
          <div><dt>Openings</dt><dd>{total}</dd>{manual.length > 0 && <small>{manual.length} added by hand</small>}</div>
          <div><dt>With a floor</dt><dd>{preview.filter(row => row.floor).length}</dd></div>
          {drafts.length > 0 && <div><dt>Matched to a drawing</dt><dd>{preview.filter(row => row.drawing).length}</dd></div>}
          <div data-tone={needsAttention ? "warn" : "ok"}><dt>Need a look</dt><dd>{needsAttention}</dd></div>
        </dl>
        {sortedFloors.length > 0 && <ul className="cad-review-floor-totals">
          {sortedFloors.map(([floor, count]) => <li key={floor}><span>{floor}</span><strong>{count}</strong></li>)}
        </ul>}
        {result.openings.length === 0 && <p className="ub-alert" data-tone="warn">No marked openings found. Check the plan title and labels, or add missed openings in Match.</p>}
        {elevationOnly.length>0 && <p className="ub-alert" data-tone="warn">
          On the elevations but not on the floor plan: {elevationOnly.map(d=>d.label).join(", ")}.
        </p>}
      </>}
      <footer className="ub-step-foot">
        <button type="button" data-variant="ghost" onClick={() => onStep("cad")}><ArrowLeft size={16} aria-hidden="true"/>Shop CAD</button>
        <button type="button" data-variant={result ? "primary" : undefined} disabled={!result} onClick={() => onStep("match")}>
          Continue to match<ArrowRight size={16} aria-hidden="true"/>
        </button>
      </footer>
    </div>

    <div className="ub-step-body" hidden={step !== "match"}>
      <div className="ub-step-title">
        <h2>Match</h2>
      </div>
      {!result ? needPlan : <>
        {aiRun ? <div className="ub-ai-run">
          <div><p role="status" className="ub-progress">AI is comparing unclear openings… {aiRun.done} of {aiRun.total}</p>
            <button type="button" data-variant="ghost" onClick={() => { stopAi.current = true; setAiRun(now => now && { ...now, queued: [] }); }}>Stop</button></div>
          <div className="ub-bar" aria-hidden="true"><span style={{ width: `${Math.max(4, aiRun.done / aiRun.total * 100)}%` }}/></div>
        </div> : unclearForAi.length > 0 && drafts.length > 0 && <div className="ub-suggest">
          <div><strong>{unclearForAi.length === 1 ? "1 opening has" : `${unclearForAi.length} openings have`} no clear drawing</strong></div>
          <button type="button" onClick={() => void askAiForUnclear()}><Sparkles size={16} aria-hidden="true"/>Ask AI about {unclearForAi.length === 1 ? "it" : `all ${unclearForAi.length}`}</button>
        </div>}

        <dl className="ub-viewer-facts">
          <div><dt>Matched:</dt><dd>{matched} / {total}</dd></div>
          {reference.length > 0 && <div data-tone={shortage ? "warn" : undefined}>
            <dt>Openings not found:</dt><dd>{shortage}</dd>
          </div>}
          {quantityCheck.length > 0 && <div data-tone={quantityOff.length ? "warn" : undefined}
            title={quantityOff.length ? quantityOff.map(({ draft, found, expected }) =>
              `${cadDraftName(draft)}: ${found} matched / ${expected} expected`).join("\n") : undefined}>
            <dt>Quantities that agree:</dt><dd>{quantityCheck.length - quantityOff.length} / {quantityCheck.length}</dd>
          </div>}
        </dl>

        <div className="ub-toolbar ub-match-tools">
          <div className="ub-seg" role="group" aria-label="Openings shown">
            <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All openings<span className="ub-count">{total + missing.length}</span></button>
            <button type="button" aria-pressed={filter === "attention"} onClick={() => setFilter("attention")}>
              Need a look<span className="ub-count" data-tone={openingAttention ? "warn" : "ok"}>{openingAttention}</span></button>
          </div>
          {nextUnclear && <button type="button" onClick={() => openEvidence(nextUnclear.opening)}>Look at the next one</button>}
        </div>

        {filter === "attention" && !matchFloors.size && <p className="ub-note">No openings match this view.</p>}
        {sortedMatchFloors.map(floor => {
          const rows = visible.filter(row => (row.floor ?? "Floor unclear") === floor);
          const addedRows = visibleManual.filter(row => (row.floor ?? "Floor unclear") === floor);
          const missingRows = missing.filter(row => row.floor === floor);
          const attentionCount = rows.filter(attention).length + addedRows.filter(manualNeedsAttention).length + missingRows.length;
          return <section key={floor} aria-label={floor} className="cad-builder-floor">
            <h3>{floor} <span>{rows.length + addedRows.length + missingRows.length} openings · {attentionCount} need a look</span></h3>
            <div className="cad-plan-review-list">{rows.map(row => {
              const tone = row.overlap ? "warn" : row.review ? "ok" : row.drawing ? undefined : drafts.length ? "warn" : undefined;
              return <div key={row.key} className="cad-plan-review-item" data-open={reviewing?.key === row.key}>
                <article className="cad-plan-mark" aria-label={`Plan mark ${row.mark}`}>
                  <button type="button" className="cad-plan-open" aria-label={`Review evidence for ${row.mark}`}
                    aria-expanded={reviewing?.key === row.key}
                    data-ai={aiRun?.working.includes(row.key) ? "working" : aiRun?.queued.includes(row.key) ? "queued" : undefined}
                    onClick={() => reviewing?.key === row.key ? setReviewing(undefined) : openEvidence(row.opening)}>
                    <strong>{row.mark}</strong>
                    {/* Plain text, as the Finish list reads; only an opening
                        that needs attention keeps the pill (Matt, 2026-11-22). */}
                    <span className={tone === "warn" ? "ub-count" : "cad-plan-state"} data-tone={tone}
                      title={row.match?.itemNumber ? `CAD item ${row.match.itemNumber}` : undefined}>
                      {row.review?.manualDefinition?.kind ? `${unitKindLabel(row.review.manualDefinition.kind)} · Defined by hand` : row.drawing ? `${row.review ? "Confirmed" : row.byAi ? "AI matched" : "Suggested"} · ${cadDraftName(row.drawing)}`
                        : aiAnswers[row.key]?.failed ? "AI is not available" : aiAnswers[row.key] ? "AI found no match" : drafts.length ? "No clear drawing" : "On the plan"}</span>
                    {!row.drawing && row.mark.endsWith("-ADD") && <small>Added later · Check the drawing</small>}
                    {row.overlap && <small className="cad-plan-duplicate">Possible duplicate</small>}
                  </button>
                  <div className="cad-plan-meta">
                    <a href={`${result.source}#page=${row.opening.sheet}`} target="_blank" rel="noreferrer">Plan {row.opening.sheet}</a>
                    {row.drawing && cadSource && <a href={cadSource(row.drawing.sheet)} title={row.drawing.sourceName} target="_blank" rel="noreferrer">
                      CAD {row.drawing.sourceSheet ?? row.drawing.sheet}</a>}
                    <button type="button" data-variant="ghost" aria-label={`Leave out ${row.mark}`} title="Leave out" onClick={() => {
                      if (reviewing?.key === row.key) setReviewing(undefined);
                      setExcluded(old => [...old, row.key]);
                    }}><X size={16} aria-hidden="true"/></button>
                  </div>
                </article>
                {reviewing?.key === row.key && evidence}
              </div>;
            })}
              {addedRows.map(row => <div key={row.key} className="cad-plan-review-item">
                <article className="cad-plan-mark cad-plan-exception" aria-label={`Added opening ${row.mark}`}>
                  <span className="cad-plan-exception-label"><strong>{row.mark}</strong>
                    <span title={row.drawingLabel}>{row.manualDefinition?.kind ? `${unitKindLabel(row.manualDefinition.kind)} · Defined by hand` : row.drawingLabel ?? "No drawing chosen"}</span>
                  </span>
                  <div className="cad-plan-exception-actions">
                    {row.sheet && <a href={`${result.source}#page=${row.sheet}`} target="_blank" rel="noreferrer">Plan {row.sheet}</a>}
                    <button type="button" aria-label={`Edit ${row.mark}`} onClick={() => { setReviewing(undefined); setAdding({ ...row, drawing: row.manualDefinition ? NO_CAD : row.drawing, inlineFor: row.key }); }}>Edit</button>
                    <button type="button" data-variant="ghost" aria-label={`Remove ${row.mark} from preview`}
                      onClick={() => {
                      if (adding?.inlineFor === row.key) setAdding(undefined);
                      setManual(old => old.filter(item => item.key !== row.key));
                    }}><X size={16} aria-hidden="true"/></button>
                  </div>
                </article>
                {adding?.inlineFor === row.key && manualForm}
              </div>)}
              {missingRows.map(row => {
                const key = row.id;
                const candidates = missingCandidates(row);
                const showing = candidates.some(candidate => candidate.key === reviewing?.key);
                return <div key={key} className="cad-plan-review-item" data-open={showing}>
                  <article className="cad-plan-mark cad-plan-exception" aria-label={`Missing opening ${row.mark}`}>
                    <span className="cad-plan-exception-label"><strong>{row.mark}</strong>
                      <span className="ub-count" data-tone="warn">{key.startsWith("door:") ? "door with no unit" : `${row.count - row.found} not found`}</span>
                    </span>
                    <div className="cad-plan-exception-actions">
                      {candidates.length > 0 && <select aria-label={`Plan crops for ${row.mark}`}
                        value={showing ? reviewing?.key : ""} onChange={event => {
                          setAdding(undefined);
                          setReviewing(candidates.find(candidate => candidate.key === event.target.value));
                        }}>
                        <option value="">Views</option>
                        {candidates.map((candidate, index) => <option key={candidate.key} value={candidate.key}>
                          Crop {index + 1} · Sheet {candidate.sheet}
                        </option>)}
                      </select>}
                      <button type="button" aria-label={`Add ${row.mark}`} onClick={() => startManual(row.mark, row.floor, key, row.at && { sheet: row.at.sheet, x: row.at.x, y: row.at.y })}>Add</button>
                      <button type="button" data-variant="ghost" aria-label={`Mark ${row.mark} not on this job`}
                        style={{ width: "auto", padding: "0 8px" }} onClick={() => {
                          if (showing) setReviewing(undefined);
                          if (adding?.inlineFor === key) setAdding(undefined);
                          setNotOnJob(old => [...old, key]);
                        }}>Not on this job</button>
                    </div>
                  </article>
                  {showing && evidence}
                  {adding?.inlineFor === key && manualForm}
                </div>;
              })}
            </div>
          </section>;
        })}

        <div className="ub-actions">
          <button type="button" data-variant="ghost" onClick={() => startManual()}>
            <Plus size={16} aria-hidden="true"/>Add missed openings
          </button>
        </div>

        {adding && !adding.inlineFor && manualForm}

        {discrepancies.some(row => row.found > row.count) && <section className="ub-panel" aria-label="Extra openings">
          <h3>Extra openings</h3>
          <ul className="ub-rows">{discrepancies.filter(row => row.found > row.count).map(row => {
            const key = openingCountKey(row.mark, row.floor);
            return <li key={key}>
              <span className="ub-row-main">{row.floor} · {row.mark} · {row.found} / {row.count}</span>
              <button type="button" onClick={() => {
                const first = preview.find(item => openingCountKey(item.mark, item.floor) === key);
                if (first) openEvidence(first.opening);
              }}>Review</button>
            </li>;
          })}</ul>
        </section>}

        {excluded.length > 0 && <details className="ub-disclosure"><summary>Left out ({excluded.length})</summary><ul className="ub-rows">
          {result.openings.filter(row => excluded.includes(row.key)).map(row => <li key={row.key}>
            <span className="ub-row-main"><strong>{row.mark}</strong><small>Plan sheet {row.sheet}</small></span>
            <button type="button" data-variant="ghost" onClick={() => setExcluded(old => old.filter(key => key !== row.key))}>Restore {row.mark}</button>
          </li>)}
        </ul></details>}
      </>}
      <footer className="ub-step-foot">
        <button type="button" data-variant="ghost" onClick={() => onStep("plan")}><ArrowLeft size={16} aria-hidden="true"/>Floor plan</button>
        <button type="button" data-variant={result ? "primary" : undefined} disabled={cadBusy || !result || !total} onClick={() => onStep("review")}>
          Continue to finish<ArrowRight size={16} aria-hidden="true"/>
        </button>
      </footer>
    </div>

    <div className="ub-step-body" hidden={step !== "review"}>
      <div className="ub-step-title">
        <h2>Finish</h2>
      </div>
      {!result ? needPlan : <>
        <dl className="ub-tiles">
          <div><dt>Openings</dt><dd>{total}</dd></div>
          <div data-tone={needsAttention ? "warn" : "ok"}><dt>Need a look</dt><dd>{needsAttention}</dd></div>
          {reference.length > 0 && <div data-tone={shortage ? "warn" : "ok"}><dt>Not found</dt><dd>{shortage}</dd></div>}
          {quantityCheck.length > 0 && <div data-tone={quantityOff.length ? "warn" : "ok"}><dt>Quantities that differ</dt><dd>{quantityOff.length}</dd></div>}
          <div data-tone="ok"><dt>Ready to save</dt><dd>{writes}</dd></div>
          {existingUnits.length > 0 && <>
            <div><dt>Fills in existing units</dt><dd>{changes.length}</dd></div>
            <div><dt>New units</dt><dd>{toFinish.units.length}</dd></div>
            <div><dt>Not in these drawings</dt><dd>{toFinish.untouched.length}</dd></div>
          </>}
        </dl>
        {/* Finish no longer waits for every opening (Matt, 2026-12-01): what is
            ready is saved, the rest stay in this draft to match and finish again.
            A later import is safe too, since units already on the job are
            recognised instead of added twice. */}
        {needsAttention > 0 && <p className="ub-alert" data-tone="warn"><span>{needsAttention > missing.length && `${needsAttention - missing.length} openings still need a look. `}
          {missing.length > 0 && `Not in the import: ${missing.map(row => row.mark).join(", ")}. `}
          You can save the rest now and come back to these.</span>
          <button type="button" onClick={() => { setFilter(openingAttention ? "attention" : "all"); onStep("match"); }}>Review them</button></p>}
        <ul className="cad-review-floor-totals">
          {sortedFloors.map(([floor, count]) => <li key={floor}><span>{floor}</span><strong>{count}</strong></li>)}
        </ul>
        {possibleDuplicates > 0 && <p className="ub-alert" data-tone="warn">{possibleDuplicates} openings may be the same mark read twice. Check them in Match.</p>}
        {disagreeing.length > 0 && <p className="ub-alert" data-tone="warn">The drawings disagree for {disagreeing.join(", ")}. See Map preview below. If you save now, the note stays with each new unit.</p>}
        {clashes.map(({ id, codes: [left, right], why }) => {
          const answer = labelAnswers[id], names = [left, right].map(list => list.length > 3 ? `${list.slice(0, 3).join(", ")} and ${list.length - 3} more` : list.join(", "));
          const settled = existingUnits.filter(unit => [...left, ...right].includes(unit.code));
          const row = preview.find(item => id.split("|").includes(plain(item.mark)));
          return <div key={id} className="ub-alert" data-tone="warn" role="group" aria-label={`Check labels ${names.join(" and ")}`}>
            <span style={{ flexBasis: "30ch" }}><strong>{names[0]}</strong> and <strong>{names[1]}</strong> {why === "drawing" ? "share a drawing that is for fewer units." : "may be the same window, or one may be mislabeled."}
              {answer === "same" && (held.size && id.split("|").some(mark => held.has(mark)) ? " The new one will not be added." : " Nothing is removed here. Open the extra one to take it off the job.")}
              {answer === "wrong" && " Nothing is renamed here. Correct the label before saving."}</span>
            <span className="ub-actions">
              {([["same", "Same window"], ["different", "Different windows"], ["wrong", "Wrong label"]] as const).map(([value, words]) =>
                <button key={value} type="button" aria-pressed={answer === value} disabled={!!finishing}
                  onClick={() => setLabelAnswers(({ [id]: before, ...rest }) => before === value ? rest : { ...rest, [id]: value })}>{words}</button>)}
              {answer === "wrong" && row && <button type="button" onClick={() => { onStep("match"); openEvidence(row.opening); }}>Open {row.mark} in Match</button>}
              {(answer === "same" || answer === "wrong") && settled.slice(0, 4).map(unit => <a key={unit.id} href={`/projects/${projectId}/opening/${unit.id}`} target="_blank" rel="noreferrer">{unit.code}</a>)}
            </span>
          </div>;
        })}
        {toFinish.leftOut.length > 0 && <details className="ub-disclosure" open>
          <summary>{toFinish.leftOut.length === 1 ? "1 opening will be left out" : `${toFinish.leftOut.length} openings will be left out`}</summary>
                    <div className="ub-actions">
            {toFinish.leftOut.some(row => row.why === "no-definition") && <button type="button" onClick={() => { setFilter("attention"); onStep("match"); }}>Match them</button>}
            {toFinish.leftOut.some(row => row.why === "type-unclear") && <button type="button" onClick={() => onStep("cad")}>Set types in Shop CAD</button>}
          </div>
          <ul className="ub-rows">{toFinish.leftOut.map(row => <li key={row.key}>
            <span className="ub-row-main"><strong>{row.mark}</strong>
              <small>{row.floor ?? "--"} · {row.why === "no-definition" ? "No drawing" : "Matched, but its type is not set"}</small></span>
          </li>)}</ul>
        </details>}
        {toFinish.fills.length > 0 && <details className="ub-disclosure" open>
          <summary>{toFinish.fills.length} existing {toFinish.fills.length === 1 ? "unit" : "units"} to compare</summary>
          <p>Saved values stay unless you tick the drawing’s.</p>
          <ul className="ub-rows">{toFinish.fills.map(fill => <li key={fill.key}>
            <span className="ub-row-main"><strong>{fill.code}</strong>
              <small>{fill.filled.length ? `Fills in ${fill.filled.map(field => fillWords[field]).join(", ")}` : "Nothing to fill in unless you tick a difference"}</small></span>
            {fill.differences.map(difference => <label key={difference.field} className="ub-difference">
              <input type="checkbox" checked={cadWins.includes(`${fill.unitId}:${difference.field}`)} disabled={!!finishing}
                onChange={event => setCadWins(current => event.target.checked ? [...current, `${fill.unitId}:${difference.field}`]
                  : current.filter(item => item !== `${fill.unitId}:${difference.field}`))}/>
              <span>Use the drawing’s {fillWords[difference.field]}: {fillValue(difference.cad)} (the unit says {fillValue(difference.existing)})</span>
            </label>)}
          </li>)}</ul>
        </details>}
        {toFinish.untouched.length > 0 && <details className="ub-disclosure">
          <summary>{toFinish.untouched.length} units on the job are not in these drawings</summary>
          <p>Nothing happens to them: {toFinish.untouched.join(", ")}.</p>
        </details>}
        {toFinish.units.length > 0 && <details className="ub-disclosure" open={toFinish.units.length <= 12}>
          <summary>{toFinish.units.length} units to add, with their numbers</summary>
          <ul className="ub-rows">{toFinish.units.map(unit => <li key={unit.key}>
            <span className="ub-row-main"><strong>{unit.code}</strong>
              <small>{unit.floor ?? "Floor unclear"} · {unit.details.kind ? unitKindLabel(unit.details.kind) : ""}{unit.details.configuration ? ` · ${unit.details.configuration}` : ""}</small></span>
          </li>)}</ul>
        </details>}
        {addedCount + Object.keys(filled).length > 0 && <p role="status" className="ub-alert" data-tone="ok"><Check size={16} aria-hidden="true"/>
          <span>{[addedCount ? `${addedCount} units added` : "", Object.keys(filled).length ? `${Object.keys(filled).length} filled in` : ""].filter(Boolean).join(", ")} from this import.</span></p>}
        {mapNote && <p role="status" className="ub-alert" data-tone="warn">{mapNote}</p>}
        {finishError && <p role="alert" className="ub-alert">{finishError}</p>}
        <div className="ub-handoff">
          {finishing ? <p role="status" className="ub-progress">Saving to the job… {finishing.done} of {finishing.total}</p>
            : confirming ? <>
              <div><strong>{finishWords[0]?.toUpperCase()}{finishWords.slice(1)} {unitWord} on this job?</strong>
                <small>The crew will see them in Plan and Workday.</small>
                {toFinish.units.length > 0 && <label className="ub-difference">
                  <input type="checkbox" checked={placeNow} onChange={event => setPlaceNow(event.target.checked)}/>
                  Put new units on the map too
                </label>}</div>
              <div className="ub-actions">
                <button type="button" data-variant="ghost" onClick={() => setConfirming(false)}>Not yet</button>
                <button type="button" data-variant="primary" onClick={() => void finish()}>Yes, save {writes} {unitWord}</button>
              </div>
            </> : <>
              <div><strong>{writes ? `Finish: ${finishWords} ${unitWord} on the job` : toFinish.linked.size ? "No changes to save" : "Nothing to add yet"}</strong>
                {!writes && <small>{toFinish.linked.size ? "Everything here is already on the job." : "Match openings to drawings first."}</small>}</div>
              <div className="ub-actions">
                <button type="button" data-variant="primary" disabled={!writes || !!cadBusy} onClick={() => setConfirming(true)}>
                  {finishError ? "Try again" : "Finish"}</button>
              </div>
            </>}
        </div>
      </>}
      <footer className="ub-step-foot">
        <button type="button" data-variant="ghost" onClick={() => onStep("match")}><ArrowLeft size={16} aria-hidden="true"/>Back to match</button>
        <span/>
      </footer>
    </div>
    {/* Last, so each step's own work comes first. It stays mounted between steps, since its checks feed Finish. */}
    {!finishing && result && step && step !== "cad" && modelUnits.length > 0 && <Suspense fallback={<p>Drawing the map preview…</p>}>
      <AutomaticMap onConflicts={setDrawingConflicts} cadPdf={cadPdf} projectId={projectId} cadBusy={cadBusy} key={result.source} pdf={result.pdf} pins={pins} units={modelUnits} saved={saved}/>
    </Suspense>}
  </>;
}
