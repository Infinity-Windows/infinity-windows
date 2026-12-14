// What is left of summons after calling and answering were retired (owner's
// feature review, 2026-12-02): the Dispatch board's read of calls still open,
// and the on-the-clock read the missed-unit ring borrows. Both are mocked at
// the supabase client, because what they ASK FOR is the part that breaks
// quietly:
//
//   * a `created_at` bound computed from the handset's clock once hid every
//     call for hands on a phone with a wrong date;
//   * the same-job read must ASK the database to exclude people on other jobs
//     and off the clock — that exclusion lives in the query, so the query is
//     what gets asserted.

import { beforeEach, describe, expect, it, vi } from "vitest";

/** Every builder call the reads made, as "method:arg:arg". */
const db = vi.hoisted(() => ({ ops: [] as string[], rows: [] as unknown[] }));

vi.mock("../supabase", () => {
  const builder: Record<string, unknown> = {};
  const record =
    (method: string) =>
    (...args: unknown[]) => {
      // Column AND value, so a test can assert WHICH job / status the read
      // pins, not merely that it filtered on some column.
      db.ops.push([method, ...args.map(String)].join(":"));
      return builder;
    };
  for (const m of ["select", "eq", "in", "is", "gte", "lte", "gt", "lt", "order", "limit"]) {
    builder[m] = record(m);
  }
  // PostgREST builders are thenable, so awaiting the chain hands back rows.
  builder.then = (resolve: (value: unknown) => void) => {
    resolve({ data: db.rows, error: null });
  };
  return {
    supabase: {
      from: record("from"),
      rpc: (fn: string, args: { p_ids?: string[] }) => {
        db.ops.push(`rpc:${fn}`);
        // live_project_ids: no job is in the trash in these tests.
        return Promise.resolve({ data: args?.p_ids ?? [], error: null });
      },
    },
    supabaseConfigured: true,
  };
});

import { listClockedInOnJob, listLiveSummons, type Summon } from "./summons";

const NOW = Date.parse("2026-09-02T13:00:00Z");

function summonRow(over: Partial<Summon> = {}): Summon {
  return {
    id: "s1",
    project_id: "p1",
    opening_id: "o1",
    requested_by: "marcus",
    needed: 3,
    status: "open",
    created_at: new Date(NOW - 60 * 60_000).toISOString(),
    closed_at: null,
    ...over,
  };
}

beforeEach(() => {
  db.ops = [];
  db.rows = [];
});

describe("the live summon read", () => {
  it("never bounds created_at", async () => {
    db.rows = [summonRow()];
    await listLiveSummons("p1");
    expect(db.ops.filter((op) => /^(gte|lte|gt|lt):/.test(op))).toEqual([]);
    expect(db.ops.filter((op) => op.startsWith("in:status"))).toHaveLength(1);
  });

  it("a phone a week ahead of the server still gets every live call", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(NOW + 7 * 24 * 60 * 60_000));
      db.rows = [summonRow()];
      expect(await listLiveSummons("p1")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the same-job clocked-in read", () => {
  it("asks the database to exclude other jobs and off-clock people", async () => {
    db.rows = [{ profile_id: "a", worker: { display_name: "Ann" } }];
    await listClockedInOnJob("p1");
    // The exclusion lives in the query: this job only, status open only,
    // clock_out_at null only.
    expect(db.ops).toContain("eq:project_id:p1"); // this job, not another
    expect(db.ops).toContain("eq:status:open"); // on the clock, not submitted/voided
    expect(db.ops).toContain("is:clock_out_at:null"); // hasn't clocked out
  });

  it("returns one person per open shift, deduped, with names", async () => {
    db.rows = [
      { profile_id: "a", worker: { display_name: "Ann" } },
      { profile_id: "a", worker: { display_name: "Ann" } }, // a second row for the same person
      { profile_id: "b", worker: { display_name: "Bo" } },
    ];
    const people = await listClockedInOnJob("p1");
    expect(people.map((p) => p.profileId)).toEqual(["a", "b"]);
    expect(people.map((p) => p.displayName)).toEqual(["Ann", "Bo"]);
  });
});
