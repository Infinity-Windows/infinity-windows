// A job's "Mark #N" types belong to that job.
//
// Provisional types used to be filed under the bare mark number, so the
// first job to extract a mark 1 made "Mark #1" and every later job with a
// mark 1 was linked to it. Seventeen jobs shared one July job's marks 1-5,
// and Sand Hollow 20's 1-1 showed that job's 71 1/2 x 23 1/2 window
// (2026-12-01). These tests pin the per-job types and the catalog exception.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftOpening } from "./extract";

type TypeRow = {
  id: string;
  type_code: string;
  name: string;
  category: string | null;
  width_in: number | null;
  height_in: number | null;
  notes: string | null;
  provisional: boolean;
};

const db = vi.hoisted(() => ({
  types: [] as TypeRow[],
  jobCode: "SANDHOLLOW20" as string | null,
  inserts: [] as Record<string, unknown>[],
  /** The type codes each window_types read asked for. */
  asked: [] as string[][],
  updates: [] as { id: string; patch: Record<string, unknown> }[],
}));

vi.mock("../supabase", () => {
  const make = (table: string) => {
    const builder: Record<string, unknown> = {};
    let pendingInsert: Record<string, unknown> | null = null;
    let pendingUpdate: Record<string, unknown> | null = null;
    let codes: string[] | null = null;
    builder.select = () => builder;
    builder.in = (_column: string, values: string[]) => {
      codes = values;
      db.asked.push(values);
      return builder;
    };
    builder.eq = (column: string, value: string) => {
      if (pendingUpdate && column === "id") {
        db.updates.push({ id: value, patch: pendingUpdate });
        return Promise.resolve({ data: null, error: null });
      }
      return builder;
    };
    builder.maybeSingle = () =>
      Promise.resolve({ data: table === "projects" ? { job_code: db.jobCode } : null, error: null });
    builder.insert = (row: Record<string, unknown>) => {
      pendingInsert = row;
      return builder;
    };
    builder.update = (patch: Record<string, unknown>) => {
      pendingUpdate = patch;
      return builder;
    };
    builder.single = () => {
      const row = pendingInsert!;
      db.inserts.push(row);
      return Promise.resolve({ data: { id: `new-${row.type_code}`, type_code: row.type_code }, error: null });
    };
    builder.then = (resolve: (v: { data: unknown; error: unknown }) => unknown) =>
      resolve({
        data: table === "window_types" ? db.types.filter((t) => !codes || codes.includes(t.type_code)) : [],
        error: null,
      });
    return builder;
  };
  return { supabase: { from: (table: string) => make(table) }, supabaseConfigured: true };
});

import { ensureTypesFromSpecs, jobMarkTypeCode } from "./api";

const draft = (mark: string, width: number | null, height: number | null, patch: Partial<DraftOpening> = {}): DraftOpening => ({
  opening_code: `${mark}-1`,
  window_type_id: null,
  type_text: mark,
  match_score: 0,
  label: null,
  page_number: 1,
  mark_code: mark,
  width_in: width,
  height_in: height,
  color: null,
  kind: "window",
  ...patch,
});

const type = (patch: Partial<TypeRow> & Pick<TypeRow, "id" | "type_code">): TypeRow => ({
  name: `Mark #${patch.type_code}`,
  category: "window",
  width_in: null,
  height_in: null,
  notes: null,
  provisional: true,
  ...patch,
});

beforeEach(() => {
  db.types = [];
  db.jobCode = "SANDHOLLOW20";
  db.inserts = [];
  db.updates = [];
  db.asked = [];
});

describe("ensureTypesFromSpecs", () => {
  it("never links a job to another job's provisional Mark #N", async () => {
    db.types = [type({ id: "july-1", type_code: "1", width_in: 71.5, height_in: 23.5 })];

    const out = await ensureTypesFromSpecs([draft("1", 54.5, 107.5)], "proj-sh20");

    expect(out[0].window_type_id).toBe("new-SANDHOLLOW20-1");
    expect(db.inserts).toEqual([expect.objectContaining({
      type_code: "SANDHOLLOW20-1", width_in: 54.5, height_in: 107.5, provisional: true,
    })]);
    // The July job's type is left exactly as it was.
    expect(db.updates).toEqual([]);
  });

  it("reuses this job's own type and keeps it on this job's latest spec", async () => {
    db.types = [type({ id: "own-1", type_code: "SANDHOLLOW20-1", width_in: 40.157, height_in: 107.48 })];

    const out = await ensureTypesFromSpecs([draft("1", 54.5, 107.5)], "proj-sh20");

    expect(out[0].window_type_id).toBe("own-1");
    expect(db.inserts).toEqual([]);
    expect(db.updates).toEqual([{ id: "own-1", patch: { width_in: 54.5, height_in: 107.5 } }]);
  });

  it("still shares a real catalog product filed under the mark, filling gaps only", async () => {
    db.types = [type({ id: "cat-14", type_code: "14", provisional: false, width_in: 36, height_in: null })];

    const out = await ensureTypesFromSpecs([draft("14", 40, 60)], "proj-sh20");

    expect(out[0].window_type_id).toBe("cat-14");
    expect(db.inserts).toEqual([]);
    expect(db.updates).toEqual([{ id: "cat-14", patch: { height_in: 60 } }]);
  });

  it("keeps a catalog product a draft already matched", async () => {
    const out = await ensureTypesFromSpecs([draft("2", 36, 60, { window_type_id: "cas3050" })], "proj-sh20");
    expect(out[0].window_type_id).toBe("cas3050");
  });

  it("files marks under the start of the job id when the job has no code", async () => {
    db.jobCode = null;
    await ensureTypesFromSpecs([draft("3", 30, 40)], "1da6470c-45fe-4454-bb64-1930b4039ce4");
    expect(db.inserts[0]).toMatchObject({ type_code: "1DA6470C-3" });
  });
});

describe("reading window_types", () => {
  it("asks only for the codes this upload can use, never the whole table", async () => {
    db.types = [type({ id: "other", type_code: "BLACK22-1" })];
    await ensureTypesFromSpecs([draft("1", 54.5, 107.5), draft("Add-1", 30, 40)], "proj-sh20");
    expect(db.asked).toHaveLength(1);
    expect([...db.asked[0]].sort()).toEqual(["1", "ADD-1", "Add-1", "SANDHOLLOW20-1", "SANDHOLLOW20-ADD-1"].sort());
    expect(db.inserts.map((row) => row.type_code)).toEqual(["SANDHOLLOW20-1", "SANDHOLLOW20-ADD-1"]);
  });
});

describe("jobMarkTypeCode", () => {
  it("joins the job code and the mark", () => {
    expect(jobMarkTypeCode("black22", "14")).toBe("BLACK22-14");
    expect(jobMarkTypeCode("RICHARDSON", "Add-1")).toBe("RICHARDSON-ADD-1");
    expect(jobMarkTypeCode(" Sand Hollow 20 ", "1")).toBe("SANDHOLLOW20-1");
  });
});
