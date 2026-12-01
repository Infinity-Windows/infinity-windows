import { expect, it } from "vitest";
import { plansetName } from "./plansetName";
import type { Planset } from "./types";

const planset = (id: string, kind: Planset["kind"], created_at: string, display_name?: string) =>
  ({ id, kind, created_at, display_name, storage_path: `job/1784333439772-${id}.pdf` }) as Planset;

it("names a planset by what it is, numbers several of a kind oldest first, and keeps a given name", () => {
  const all = [planset("c", "specs", "2026-03-01"), planset("a", "specs", "2026-01-01"), planset("b", "building", "2026-02-01"),
    planset("d", "specs", "2026-04-01", " Addendum 2 ")];
  expect(all.map(item => plansetName(item, all, false))).toEqual(["Window specs 2", "Window specs 1", "Building plans", "Addendum 2"]);
  expect(plansetName(all[2], all, true)).toBe("Planos del edificio");
});
