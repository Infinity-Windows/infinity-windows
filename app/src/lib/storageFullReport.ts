// Tell the owners when a phone refuses to save for want of room.
//
// The first time this happened (2026-11-30) it reached us as screenshots, a
// week in: the refusal happens on the phone before anything is sent, so the
// server never hears of it. This files the same kind of row a crashed screen
// does (crashReport.ts: a bug on the owners' suggestions list, kept off the
// crew's own list by its opening sentence), carrying sizes and nothing else.
//
// Like the crash reporter, it must never be the thing that fails: every step
// swallows its own errors, and a phone that is offline or signed out skips it.
import { STORAGE_REPORT_OPENING } from "./crashReport";
import { supabase, supabaseConfigured } from "./supabase";

/** What the store held, by kind of key. Sizes are characters. */
export interface StorageSnapshot {
  total: number;
  /** Largest first. Ids are taken out of key names: a size needs no name. */
  largest: [family: string, size: number][];
}

/** A key name with the ids and days taken out: the kind of thing, and nobody's name. */
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const DAY = /\d{4}-\d{2}-\d{2}/g;
export const keyFamily = (key: string) => key.replace(ID, "<id>").replace(DAY, "<day>");

/** Read the sizes now. Synchronous, so it can run before room is made. */
export function storageSnapshot(storage: Storage = localStorage): StorageSnapshot {
  const families = new Map<string, number>();
  let total = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key == null) continue;
      const size = key.length + (storage.getItem(key)?.length ?? 0);
      total += size;
      const family = keyFamily(key);
      families.set(family, (families.get(family) ?? 0) + size);
    }
  } catch {
    // A store that cannot even be read still gets a report, with what we have.
  }
  const largest = [...families.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  return { total, largest };
}

const kb = (chars: number) => `${Math.round(chars / 1000)} KB`;

export function buildStorageReportBody(
  where: string,
  snapshot: StorageSnapshot,
  saved: boolean | null,
  path: string,
  device: string,
): string {
  return [
    `${STORAGE_REPORT_OPENING} It happened on a ${where}, on ${path}.`,
    saved === null
      ? "Nothing was refused: the store was already heavy when the app opened."
      : saved
      ? "The phone's offline copy was cleared to make room and the save then went through."
      : "Clearing the phone's offline copy did not make enough room, so the person was told it was not saved.",
    `The store held ${kb(snapshot.total)}:`,
    snapshot.largest.map(([family, size]) => `- ${family}: ${kb(size)}`).join("\n"),
    device,
  ]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 2000); // app_feedback.body's CHECK, as in crashReport.ts
}

/** One report per kind of write per page load: a retry loop must not spam. */
const reported = new Set<string>();

/** Test-only. */
export function resetStorageReportsForTest(): void {
  reported.clear();
}

export async function reportStorageFull(
  where: string,
  snapshot: StorageSnapshot,
  saved: boolean | null,
): Promise<boolean> {
  console.error(`Phone storage short of room on a ${where}`, snapshot);
  if (reported.has(where)) return false;
  reported.add(where);
  if (!supabaseConfigured) return false;
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return false;
    const body = buildStorageReportBody(where, snapshot, saved, window.location.pathname, navigator.userAgent);
    const { error } = await supabase.from("app_feedback").insert({ author: userId, kind: "bug", body });
    return !error;
  } catch {
    // Reporting a refused save must not become a second failure.
    return false;
  }
}
