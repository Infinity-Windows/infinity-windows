// @vitest-environment happy-dom
import { dehydrate, QueryClient } from "@tanstack/react-query";
import type { PersistedClient } from "@tanstack/react-query-persist-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn(async (_row: { author: string; kind: string; body: string }) => ({ error: null }));
vi.mock("../supabase", () => ({
  supabaseConfigured: true,
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "me" } } } }) },
    from: () => ({ insert }),
  },
}));

import { isAutoFiledCrashReport } from "../crashReport";
import { formatApiError, STORAGE_FULL_MESSAGE } from "../errors";
import { CACHE_BUDGET, serializeWithinBudget } from "../queryClient";
import { buildStorageReportBody, resetStorageReportsForTest, storageSnapshot } from "../storageFullReport";
import { HEAVY_STORE, installStorageRoom, QUERY_CACHE_KEY, reportHeavyStore } from "./storageRoom";

/**
 * A foreman's phone refused a timer start and a lead change on 2026-11-30
 * because the phone's copy of server data had filled the store they share.
 * These pin the two rules that came of it: the copy keeps to a budget, and
 * any other write wins over the copy when room runs out.
 */

/** What a browser throws from setItem when the store is full. */
function quotaError() {
  return new DOMException(
    "Failed to execute 'setItem' on 'Storage': Setting the value of 'forge-custom-work-v1:00000000-0000-4000-8000-000000000000' exceeded the quota.",
    "QuotaExceededError",
  );
}

/**
 * A store that holds `limit` characters and refuses, as a browser does, past
 * that. Its setItem lives on a prototype of its own, as the real one's does,
 * so each test installs the room-making rule on a store nothing else shares.
 */
function fakeStore(limit = Infinity, refuse: () => unknown = quotaError) {
  const items = new Map<string, string>();
  const proto = {
    setItem(this: Storage, k: string, value: string) {
      let held = 0;
      for (const [key, v] of items) if (key !== k) held += key.length + v.length;
      if (held + k.length + value.length > limit) throw refuse();
      items.set(k, value);
    },
  };
  const store = Object.assign(Object.create(proto) as Storage, {
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (k: string) => items.get(k) ?? null,
    removeItem: (k: string) => void items.delete(k),
    clear: () => items.clear(),
  });
  Object.defineProperty(store, "length", { get: () => items.size });
  return { store, proto };
}
/** A store with the rule installed, standing in for the phone's. */
function phone(limit?: number, refuse?: () => unknown) {
  const { store, proto } = fakeStore(limit, refuse);
  installStorageRoom(store, proto);
  return store;
}

beforeEach(() => {
  insert.mockClear();
  resetStorageReportsForTest();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("any save when the phone is full", () => {
  it("gives up the offline copy so the save goes through, and tells the owners", async () => {
    const store = phone(1000);
    store.setItem(QUERY_CACHE_KEY, "x".repeat(900));

    // Written the plain way, as the fifty callers and supabase-js write.
    store.setItem("forge-custom-work-v1:00000000-0000-4000-8000-000000000000", "y".repeat(400));

    expect(store.getItem("forge-custom-work-v1:00000000-0000-4000-8000-000000000000")).toHaveLength(400);
    expect(store.getItem(QUERY_CACHE_KEY)).toBeNull();
    await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    const row = insert.mock.calls[0][0];
    expect(row).toMatchObject({ author: "me", kind: "bug" });
    // Kept off the crew's own suggestions list, as a crashed screen's row is.
    expect(isAutoFiledCrashReport(row.body)).toBe(true);
    expect(row.body).toContain("save of forge-custom-work-v1:<id>");
    expect(row.body).toContain(`${QUERY_CACHE_KEY}: 1 KB`);
  });

  it("still refuses, in plain words, when the copy was not what filled the phone", () => {
    const store = phone(1000);
    store.setItem("something-else", "x".repeat(900));

    let thrown: unknown;
    try {
      store.setItem("forge-custom-work-v1:me", "y".repeat(400));
    } catch (err) {
      thrown = err;
    }
    expect(store.getItem("forge-custom-work-v1:me")).toBeNull();
    // Chrome's own sentence is 142 characters, which is how the foreman came
    // to read "Something went wrong. Please try again."
    expect(formatApiError(thrown)).toBe(STORAGE_FULL_MESSAGE);
  });

  it("does not drop the copy to make room for the copy", () => {
    const store = phone(1000);
    store.setItem(QUERY_CACHE_KEY, "x".repeat(500));
    expect(() => store.setItem(QUERY_CACHE_KEY, "x".repeat(2000))).toThrow();
    expect(store.getItem(QUERY_CACHE_KEY)).toHaveLength(500);
    expect(insert).not.toHaveBeenCalled();
  });

  it("leaves any other failure, and any other store, alone", () => {
    const store = phone(0, () => new DOMException("The operation is insecure.", "SecurityError"));
    expect(() => store.setItem("k", "v")).toThrow("insecure");
    // sessionStorage shares the real prototype with localStorage: a store
    // that is not the phone's own is passed straight through.
    const other = fakeStore(10);
    installStorageRoom(store, other.proto);
    expect(() => other.store.setItem("k", "v".repeat(50))).toThrow();
    expect(insert).not.toHaveBeenCalled();
  });

  it("reports one refusal of a kind per page load", async () => {
    const store = phone(10);
    for (let i = 0; i < 3; i++) {
      try { store.setItem("k", "v".repeat(50)); } catch { /* still full */ }
    }
    await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    expect(insert.mock.calls[0][0].body).toContain("did not make enough room");
  });
});

describe("a phone that is already heavy when the app opens", () => {
  it("is reported once a day, and a light one never", async () => {
    const light = fakeStore().store;
    light.setItem("a", "x".repeat(1000));
    reportHeavyStore(light);
    const heavy = fakeStore().store;
    heavy.setItem(QUERY_CACHE_KEY, "x".repeat(HEAVY_STORE));
    reportHeavyStore(heavy);
    await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(1));
    expect(insert.mock.calls[0][0].body).toContain("already heavy when the app opened");
    resetStorageReportsForTest();
    reportHeavyStore(heavy);
    await new Promise((r) => setTimeout(r, 20));
    expect(insert).toHaveBeenCalledTimes(1);
  });
});

describe("what the report says", () => {
  it("counts by kind of key and names nobody", () => {
    const { store } = fakeStore();
    store.setItem("forge:workday-leads:11111111-2222-4333-8444-555555555555:2026-11-30", "a".repeat(100));
    store.setItem("forge:workday-leads:11111111-2222-4333-8444-555555555555:2026-11-29", "a".repeat(100));
    const snapshot = storageSnapshot(store);
    expect(snapshot.largest).toEqual([["forge:workday-leads:<id>:<day>", 334]]);
    const body = buildStorageReportBody("lead change", snapshot, true, "/work", "TestPhone");
    expect(body).not.toMatch(/11111111/);
    expect(body.length).toBeLessThanOrEqual(2000);
  });
});

describe("the offline copy's budget", () => {
  function client(rows: { key: string; size: number; at: number }[]): PersistedClient {
    const qc = new QueryClient();
    for (const row of rows) qc.setQueryData([row.key], "d".repeat(row.size), { updatedAt: row.at });
    return { timestamp: 1, buster: "", clientState: dehydrate(qc) };
  }
  const keys = (text: string) =>
    (JSON.parse(text) as PersistedClient).clientState.queries.map((q) => q.queryKey[0]);

  it("is written whole while it fits", () => {
    const c = client([{ key: "openings", size: 500, at: 1 }]);
    expect(serializeWithinBudget(c)).toBe(JSON.stringify(c));
  });

  it("drops the oldest reads first and keeps a small old one that still fits", () => {
    const c = client([
      { key: "myProfile", size: 50, at: 1 },
      { key: "lastTuesdaysJob", size: 3000, at: 2 },
      { key: "yesterdaysJob", size: 3000, at: 3 },
      { key: "todaysJob", size: 3000, at: 4 },
    ]);
    const text = serializeWithinBudget(c, 7500);
    expect(text.length).toBeLessThanOrEqual(7500);
    expect(keys(text)).toEqual(["myProfile", "yesterdaysJob", "todaysJob"]);
  });

  it("leaves room in the smallest store for work that has not been sent", () => {
    // About 5 MB at two bytes a character is 2.5 million characters.
    expect(CACHE_BUDGET).toBeLessThanOrEqual(2_500_000 * (2 / 3));
  });
});
