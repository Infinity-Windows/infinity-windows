/**
 * An unfinished Unit Builder import, kept in this browser so the AI's reading
 * and matching are not paid for again after a reload (Matt, 2026-12-01). It
 * holds only what was read and decided, keyed the way the files themselves key
 * their drawings and openings, never the files: choosing the same files again
 * puts it all back. One per job, until the import is finished or started over.
 *
 * Browser-only on purpose for now. Another device or another person starts
 * from the files; saving it on the job is the later step.
 */
export type FileStamp = { name: string; size: number };

export type ImportDraft = {
  savedAt: string;
  cad?: {
    files: FileStamp[];
    edits: Record<string, Record<string, unknown>>;
    deferred: string[];
    readNotes: Record<string, string>;
    /** Drawings the AI has answered for, so they are not sent again. */
    read: string[];
  };
  plan?: { file: FileStamp } & Record<string, unknown>;
};

const key = (projectId: string) => `forge.unit-import-draft.${projectId}`;

export const fileStamp = (file: File): FileStamp => ({ name: file.name, size: file.size });
const same = (a: FileStamp, b: FileStamp) => a.name === b.name && a.size === b.size;

/** The files chosen so far are the saved import's, in order. A saved import
 * of two files is picked up from the first one, before the second is added. */
export const continuesDraft = (saved: readonly FileStamp[] | undefined, chosen: readonly FileStamp[]) =>
  !!saved && chosen.length > 0 && chosen.length <= saved.length && chosen.every((stamp, index) => same(stamp, saved[index]));

export function loadImportDraft(projectId: string): ImportDraft | null {
  try {
    const draft = JSON.parse(localStorage.getItem(key(projectId)) ?? "null") as ImportDraft | null;
    return draft && typeof draft === "object" ? draft : null;
  } catch { return null; }
}

/** Storage can be full or switched off; the import still works, unsaved. */
export function saveImportDraft(projectId: string, part: Pick<ImportDraft, "cad"> | Pick<ImportDraft, "plan">) {
  try {
    localStorage.setItem(key(projectId), JSON.stringify({ ...loadImportDraft(projectId), ...part, savedAt: new Date().toISOString() }));
  } catch { /* unsaved */ }
}

export function clearImportDraft(projectId: string) {
  try { localStorage.removeItem(key(projectId)); } catch { /* nothing to clear */ }
}
