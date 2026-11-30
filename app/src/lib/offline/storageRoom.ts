// One small store, two very different kinds of thing in it.
//
// localStorage gives a site about 5 MB. Forge keeps two things there: the
// phone's copy of what it has read from the server (the query cache, one key),
// and everything the phone alone knows: work that has not been sent yet, lead
// changes, drafts, the sign-in itself. The first can always be read again. The
// rest exists nowhere else.
//
// On 2026-11-30, a week after the Workday went to everyone, a foreman's phone
// refused both a timer start ("Something went wrong. Please try again.") and a
// lead change ("Couldn't save your lead change on this device."), with nothing
// in the server logs, because neither ever left the phone. The copy had grown
// until it filled the store (measured the same day: 0.44 MB at sign-in, and up
// to 0.37 MB more for each job opened, all kept for a week), and once the
// store is full every other write is refused too.
//
// Two rules follow, and this file is the second:
//   1. the copy stays inside a budget (queryClient.ts, serializeWithinBudget);
//   2. ANY other write that is refused for room throws the copy away and is
//      tried once more, and the owners are told it happened.
//
// The second rule sits on the store itself and not in a helper each caller
// must remember (Matt, 2026-11-30: "we don't want to be so specific to certain
// saves working"). Some fifty places here write to the store, and so do
// supabase-js (the sign-in, on every renewal) and the query library; a rule
// only some of them followed is the fault this file exists to end.
import { isStorageFull } from "../errors";
import { keyFamily, reportStorageFull, storageSnapshot } from "../storageFullReport";

/** The one key the phone's copy of the query cache lives under. */
export const QUERY_CACHE_KEY = "wops-query-cache";

type SetItem = (this: Storage, key: string, value: string) => void;

/**
 * The phone's store, or nothing. With site data blocked, even naming
 * `localStorage` throws, and this runs before the app has drawn anything:
 * a phone like that must open as it did before, without the rule.
 */
function phoneStore(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Make every write to `store` give up the offline copy before it gives up.
 *
 * Wraps setItem on the prototype the store's own setItem comes from, and acts
 * only for `store`: sessionStorage shares the prototype and has its own room.
 * A write of the copy itself is left alone; its budget is what keeps it small,
 * and dropping it to make room for itself would lose it for nothing.
 * When dropping the copy was not enough, the second refusal is thrown as the
 * first would have been, so the caller still tells the person nothing saved.
 */
export function installStorageRoom(
  store: Storage | undefined = phoneStore(),
  proto: { setItem: SetItem } | undefined = typeof Storage === "undefined" ? undefined : Storage.prototype,
): void {
  if (!store || !proto) return;
  const write = proto.setItem;
  proto.setItem = function (this: Storage, key: string, value: string) {
    try {
      write.call(this, key, value);
      return;
    } catch (err) {
      if (this !== store || key === QUERY_CACHE_KEY || !isStorageFull(err)) throw err;
    }
    // Measured before anything is removed: the report is for finding out what
    // filled the store.
    const snapshot = storageSnapshot(this);
    let saved = false;
    try {
      // Only a copy of server rows. The app goes on working from memory, and
      // the persister writes a fresh copy, inside its budget, on the next read.
      this.removeItem(QUERY_CACHE_KEY);
      write.call(this, key, value);
      saved = true;
    } finally {
      void reportStorageFull(`save of ${keyFamily(key)}`, snapshot, saved);
    }
  };
}

/**
 * How full the store may be at start-up before the owners hear of it.
 *
 * The copy's budget is 1.5 million characters, so past 2 million either the
 * copy was written by a build from before the budget, or something else on
 * the phone has grown large. Both are worth knowing before a save is refused.
 */
export const HEAVY_STORE = 2_000_000;
const HEAVY_REPORTED_KEY = "forge:storage-heavy-reported";

/** At start-up: tell the owners when this phone's store is already heavy. */
export function reportHeavyStore(store: Storage | undefined = phoneStore()): void {
  if (!store) return;
  const snapshot = storageSnapshot(store);
  if (snapshot.total < HEAVY_STORE) return;
  // Once a day from one phone: a store that stays heavy would otherwise file a
  // row every time the app opened. Stamped only once a row was really filed,
  // so a phone that opened signed out or without signal is heard from later.
  const today = new Date().toISOString().slice(0, 10);
  try {
    if (store.getItem(HEAVY_REPORTED_KEY) === today) return;
  } catch {
    // Unreadable: report anyway, once this page load.
  }
  void reportStorageFull("start-up check", snapshot, null).then((filed) => {
    if (!filed) return;
    try {
      store.setItem(HEAVY_REPORTED_KEY, today);
    } catch {
      // Too full even for the stamp; tomorrow's open reports again.
    }
  });
}
