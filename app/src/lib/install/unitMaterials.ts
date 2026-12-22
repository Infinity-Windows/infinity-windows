import type { BuildFacts } from "./buildFacts";
import type { ProjectOpening } from "./types";
import type { UnitDetails } from "./unitDetails";
import { unitNominalSize } from "./unitSize";

/**
 * What it takes to install one unit, estimated from its size. The rules are
 * rough on purpose (Matt, 2026-12-22): Matt and Ammon compare them with real
 * jobs and correct them here. The estimate is saved on the unit when it is
 * imported and changes only when somebody syncs, so totals never move by
 * themselves. An amount a person sets is kept beside it and survives a sync,
 * so the two can be compared afterwards.
 */
export type MaterialKey = "screws" | "flashing" | "sill_pan" | "sealant" | "backer_rod" | "shims";
export type SetMaterials = Partial<Record<MaterialKey, { estimate: number | null; amount?: number }>>;

type Size = { widthIn: number; heightIn: number };
type JobFacts = Pick<BuildFacts, "fastener_spacing_in"> | null | undefined;
type Words = [en: string, es: string];

const around = (size: Size) => 2 * (size.widthIn + size.heightIn) / 12;
const tenth = (value: number) => Math.round(value * 10) / 10;
const spacing = (facts: JobFacts) => Number(facts?.fastener_spacing_in) > 0 ? Number(facts!.fastener_spacing_in) : 12;
const PIECES: Words = ["pcs", "pzas"], FEET: Words = ["ft", "pies"];

export const UNIT_MATERIAL_RULES: readonly {
  key: MaterialKey; name: Words; unit: Words;
  rule: (facts: JobFacts) => Words;
  estimate: (size: Size, facts: JobFacts) => number;
}[] = [
  { key: "screws", name: ["Screws", "Tornillos"], unit: PIECES,
    rule: facts => [`One every ${spacing(facts)} in around`, `Uno cada ${spacing(facts)} pulg. alrededor`],
    estimate: (size, facts) => Math.ceil(around(size) * 12 / spacing(facts)) },
  { key: "flashing", name: ["Flashing", "Tapajuntas"], unit: FEET,
    rule: () => ["All around, plus 10%", "Todo alrededor, más 10%"], estimate: size => Math.ceil(around(size) * 1.1) },
  { key: "sill_pan", name: ["Sill pan", "Bandeja de umbral"], unit: FEET,
    rule: () => ["Width plus 6 in", "Ancho más 6 pulg."], estimate: size => tenth((size.widthIn + 6) / 12) },
  { key: "sealant", name: ["Sealant", "Sellador"], unit: ["tubes", "tubos"],
    rule: () => ["One tube per 25 ft", "Un tubo por cada 25 pies"], estimate: size => tenth(around(size) / 25) },
  { key: "backer_rod", name: ["Backer rod", "Cordón de respaldo"], unit: FEET,
    rule: () => ["All around", "Todo alrededor"], estimate: size => Math.ceil(around(size)) },
  { key: "shims", name: ["Shims", "Cuñas"], unit: PIECES,
    rule: () => ["Two every 16 in around", "Dos cada 16 pulg. alrededor"], estimate: size => 2 * Math.ceil(around(size) * 12 / 16) },
];

type SpecSize = { width_in?: number | null; height_in?: number | null } | null | undefined;

/** Any size is good enough to estimate from, a rough opening included. */
export function materialSize(opening: Pick<ProjectOpening, "unit_details" | "window_types">, spec?: SpecSize): Size | null {
  const { widthIn, heightIn } = unitNominalSize(opening, spec);
  const width = widthIn ?? opening.unit_details?.width, height = heightIn ?? opening.unit_details?.height;
  return width && height && width > 0 && height > 0 ? { widthIn: width, heightIn: height } : null;
}

export type UnitMaterial = { key: MaterialKey; amount: number | null; estimate: number | null; set: boolean };

/** What is saved on the unit. Nothing is worked out here. */
export function unitMaterials(details: UnitDetails | null | undefined): UnitMaterial[] {
  return UNIT_MATERIAL_RULES.map(({ key }) => {
    const { estimate = null, amount } = details?.materials?.[key] ?? {};
    return { key, estimate, amount: amount ?? estimate, set: amount !== undefined };
  });
}

/** The unit with today's estimates written in. Amounts a person set stay. */
export function withEstimates(details: UnitDetails, size: Size | null, facts: JobFacts): UnitDetails {
  if (!size) return details;
  return { ...details, materials: Object.fromEntries(UNIT_MATERIAL_RULES.map(({ key, estimate }) =>
    [key, { ...details.materials?.[key], estimate: estimate(size, facts) }])) };
}

/** The units a sync would change: never estimated, resized since, or under a rule that changed. */
export function unsyncedUnits(openings: readonly ProjectOpening[], facts: JobFacts, specOf?: (opening: ProjectOpening) => SpecSize) {
  return openings.flatMap(opening => {
    const before = opening.unit_details ?? {}, details = withEstimates(before, materialSize(opening, specOf?.(opening)), facts);
    return UNIT_MATERIAL_RULES.some(({ key }) => details.materials?.[key]?.estimate !== before.materials?.[key]?.estimate)
      ? [{ opening, details }] : [];
  });
}

/** The whole job added up from what is saved. */
export function jobMaterials(openings: readonly ProjectOpening[]) {
  const units = openings.map(opening => unitMaterials(opening.unit_details));
  return {
    estimated: units.filter(rows => rows.some(row => row.amount !== null)).length,
    setByHand: units.filter(rows => rows.some(row => row.set)).length,
    rows: UNIT_MATERIAL_RULES.map((rule, index) => ({ ...rule,
      total: tenth(units.reduce((sum, rows) => sum + (rows[index].amount ?? 0), 0)) })),
  };
}
