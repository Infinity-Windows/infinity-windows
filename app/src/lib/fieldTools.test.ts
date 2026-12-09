import { describe, expect, it } from "vitest";
import {
  FIELD_TOOLS, canonicalMaterial, describeResult, fieldActivityLine, fieldCommand,
  toInches, unitFacts, type Measurement, type UnitAnswers,
} from "../../../supabase/functions/_shared/fieldTools";

const JOB = "00000000-0000-4000-8000-000000000100";

const ft = (feet: number, spoken: string): Measurement => ({ feet, inches: null, metric_value: null, metric_unit: null, spoken });
const answers = (over: Partial<UnitAnswers> = {}): UnitAnswers => ({
  label: null, type_label: null, components: null, material: null, story: null, width: null, height: null, size_source: null, weight: null,
  equipment_description: null, equipment_minutes: null, opening_direction: null, direction_viewpoint: null, electrical: null, access: null,
  complexity: null, machinery: null, location_on_site: null, note: null, unknown: [], ...over,
}) as UnitAnswers;

/** Walk a JSON schema and yield every object node. */
function* objects(node: unknown, path = "$"): Generator<[string, Record<string, unknown>]> {
  if (!node || typeof node !== "object") return;
  const n = node as Record<string, unknown>;
  const types = ([] as unknown[]).concat(n.type ?? []);
  if (types.includes("object")) yield [path, n];
  for (const [k, v] of Object.entries(n.properties ?? {})) yield* objects(v, `${path}.${k}`);
  if (n.items) yield* objects(n.items, `${path}[]`);
}

describe("field tool schemas (OpenAI strict function calling)", () => {
  it("require every property and forbid extras at every level", () => {
    for (const tool of FIELD_TOOLS) {
      expect(tool.strict, tool.name).toBe(true);
      for (const [path, o] of objects(tool.input_schema)) {
        expect(o.additionalProperties, `${tool.name} ${path}`).toBe(false);
        expect([...(o.required as string[])].sort(), `${tool.name} ${path}`).toEqual(Object.keys(o.properties as object).sort());
      }
    }
  });
  it("offer no way for the model to confirm, approve or touch the job clock", () => {
    const text = JSON.stringify(FIELD_TOOLS.map((t) => [t.name, t.input_schema]));
    expect(text).not.toMatch(/"(confirm\w*|approved?|choice|preview_hash|clock_in|clock_out|end_break|injur\w*)"\s*:/);
    expect(FIELD_TOOLS.map((t) => t.name)).not.toEqual(expect.arrayContaining(["resolve", "ai_field_resolve", "clock_in", "clock_out", "start_break", "approve_qc"]));
  });
});

describe("measurements", () => {
  it("converts spoken sizes to inches, rounded to 1/16", () => {
    expect(toInches(ft(6, "six feet"))).toBe(72);
    expect(toInches({ feet: 6, inches: 4.5, metric_value: null, metric_unit: null, spoken: "6 foot 4 and a half" })).toBe(76.5);
    expect(toInches({ feet: null, inches: null, metric_value: 1830, metric_unit: "mm", spoken: "1830 mil" })).toBe(72.0625);
    expect(toInches({ feet: null, inches: null, metric_value: 2.44, metric_unit: "m", spoken: "2.44 m" })).toBe(96.0625);
    expect(toInches(null)).toBeNull();
  });
  it("refuses ambiguous or impossible sizes instead of guessing", () => {
    expect(() => toInches({ feet: 6, inches: null, metric_value: 180, metric_unit: "cm", spoken: "6 feet 180 cm" })).toThrow(/Ask which/);
    expect(() => toInches(ft(500, "five hundred feet"))).toThrow(/not a usable/);
  });
});

describe("the owner's unit-4 example", () => {
  const unit4 = answers({
    label: "4", type_label: "Bifold door", components: [{ label: "Door panel", quantity: 2 }, { label: "Frame", quantity: 1 }],
    material: "aluminium", story: "1", width: ft(6, "six feet"), height: ft(8, "eight feet"), opening_direction: "left to right",
    unknown: ["electrical"],
  });
  it("is one unit with components, inches, canonical material and the default viewpoint", () => {
    const { label, type_label, facts } = unitFacts(unit4);
    expect([label, type_label]).toEqual(["4", "Bifold door"]);
    expect(facts).toMatchObject({
      width_in: 72, height_in: 96, material: "Aluminum", story: "1", measurement_source: "width: six feet; height: eight feet",
      components: [{ label: "Door panel", quantity: 2 }, { label: "Frame", quantity: 1 }],
      opening_direction: "left to right", direction_viewpoint: "outside looking in (default)", unknown_fields: ["electrical"],
    });
  });
  it("never turns silence into an answer, and never infers how the size was obtained", () => {
    const { facts } = unitFacts(unit4);
    for (const key of ["electrical", "access", "complexity", "equipment_needed", "area_source", "weight_lb"]) expect(facts[key], key).toBeUndefined();
  });
  it("keeps size source, weight and machinery only when volunteered", () => {
    const { facts } = unitFacts(answers({ label: "4", size_source: "Measured", weight: { value: 100, unit: "kg" }, equipment_description: "Telehandler", equipment_minutes: 25 }));
    expect(facts).toMatchObject({ area_source: "Measured", weight_lb: 220, equipment: "Telehandler", equipment_minutes: 25 });
    expect(() => unitFacts(answers({ label: "4", equipment_minutes: 2.5 }))).toThrow(/whole minutes/);
    expect(() => unitFacts(answers({ label: "4", components: [{ label: "Pane", quantity: 1.5 }] }))).toThrow(/whole number/);
  });
});

describe("materials", () => {
  it("map spoken variants onto Unit details' choices and keep anything else as said", () => {
    expect(["vinyl", "UPVC", "Aluminium", "alu", "madera", "fibreglass"].map(canonicalMaterial)).toEqual(["Vinyl", "Vinyl", "Aluminum", "Aluminum", "Wood", "Fiberglass"]);
    expect(canonicalMaterial("Bronze-clad cedar")).toBe("Bronze-clad cedar");
  });
});

describe("database commands", () => {
  it("derive stable keys from the target, so a re-run model cannot duplicate", () => {
    const u1 = fieldCommand("save_field_unit", { project_id: JOB, unit_id: null, opening_id: null, unit: answers({ label: "4", material: "Aluminum" }) });
    const u2 = fieldCommand("save_field_unit", { project_id: JOB, unit_id: null, opening_id: null, unit: answers({ label: "4", material: "Aluminum" }) });
    expect(u1.key).toBe(u2.key);
    expect(u1.data.facts).toEqual({ material: "Aluminum" });
  });
  it("refuse guessed ids and missing essentials with a sentence the model can act on", () => {
    expect(() => fieldCommand("save_field_unit", { project_id: "Smith job", unit_id: null, opening_id: null, unit: answers({ label: "4" }) })).toThrow(/get_field_context/);
    expect(() => fieldCommand("save_field_unit", { project_id: JOB, unit_id: null, opening_id: null, unit: answers({}) })).toThrow(/number or name/);
    // The old voice-setup tools are gone (2026-12-06): the model cannot reach their database commands.
    for (const gone of ["create_field_job", "start_unit_work", "start_idle_time", "release_unit_claim", "record_crew_work", "record_setup_answers"]) {
      expect(() => fieldCommand(gone, {}), gone).toThrow(/not available/);
      expect(FIELD_TOOLS.map((t) => t.name), gone).not.toContain(gone);
    }
    expect(() => fieldCommand("clock_out", {})).toThrow(/not available/);
  });
});

describe("what the Ask page and the model are told", () => {
  it("progress lines name what was checked, never a result", () => {
    for (const name of FIELD_TOOLS.map((t) => t.name)) expect(fieldActivityLine(name) ?? "", name).not.toMatch(/\b(saved|stopped|filed|created|started|released)\b/i);
  });
  it("a waiting choice is described as not done, and the preview seal stays out of the model's view", () => {
    const text = describeResult({ status: "needs_choice", reason: "on_break", preview_hash: "abc123", options: [] });
    expect(text).toContain("NOT done yet");
    expect(text).not.toContain("abc123");
    expect(describeResult({ status: "stale", message: "x" })).toContain("Nothing was changed");
  });
});

describe("the context tag (K2.3)", () => {
  it("keeps real ids and trimmed labels, and is no tag at all without a job id", async () => {
    const { contextTagFromInput, contextTagPrompt } = await import("../../../supabase/functions/_shared/fieldTools");
    const JOB = "00000000-0000-4000-8000-000000000100", OPENING = "00000000-0000-4000-8000-000000000200";
    expect(contextTagFromInput(null)).toBeNull();
    expect(contextTagFromInput({ project_id: "black22", unit_label: "4" })).toBeNull();
    expect(contextTagFromInput({ project_id: JOB.toUpperCase(), project_label: "  BLACK22 · Black Desert ", opening_id: OPENING, unit_label: "W-12" }))
      .toEqual({ project_id: JOB, project_label: "BLACK22 · Black Desert", unit_id: null, opening_id: OPENING, unit_label: "W-12" });
    // A unit id wins over a map unit id: one unit, one record.
    expect(contextTagFromInput({ project_id: JOB, unit_id: OPENING, opening_id: OPENING })).toMatchObject({ unit_id: OPENING, opening_id: null });
    expect(contextTagFromInput({ project_id: JOB, unit_id: "u4" })).toMatchObject({ unit_id: null, opening_id: null });
    const prompt = contextTagPrompt(contextTagFromInput({ project_id: JOB, project_label: "Black Desert", opening_id: OPENING, unit_label: "W-12" })!);
    expect(prompt).toContain(`job "Black Desert" (job id ${JOB})`);
    expect(prompt).toContain(`Unit: W-12 (map unit id ${OPENING})`);
    expect(prompt).toContain("name the job and unit in one short line");
    expect(contextTagPrompt(contextTagFromInput({ project_id: JOB })!)).not.toContain("Unit:");
  });
});
