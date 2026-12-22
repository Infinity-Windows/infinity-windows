import type { QueryClient } from "@tanstack/react-query";
import { listOpenings } from "./api";
import { buildFactsKey, getBuildFacts } from "./buildFacts";
import { formatApiError } from "./errors";
import { saveUnitDetails } from "./unitDetailsApi";
import { unsyncedUnits } from "./unitMaterials";

/** The job's screw spacing, or null: an estimate never stops an import. */
export const estimateFacts = (client: QueryClient, projectId: string) =>
  client.fetchQuery({ queryKey: buildFactsKey(projectId), queryFn: () => getBuildFacts(projectId) }).catch(() => null);

/** Save today's estimates on every unit whose own are missing or out of date. */
export async function syncMaterials(client: QueryClient, projectId: string, specOf: Parameters<typeof unsyncedUnits>[2],
  onProgress: (done: number, total: number) => void) {
  // Read afresh: a save is refused when the unit is not what this phone last saw.
  const [openings, facts] = await Promise.all([listOpenings(projectId), getBuildFacts(projectId)]);
  const waiting = unsyncedUnits(openings.filter(row => !row.removed_at && !row.unit_details?.placeholder), facts, specOf);
  const total = waiting.length;
  let saved = 0, problem = "";
  onProgress(0, total);
  // A few at a time, so a big job is quick without flooding the server.
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const { opening, details } = next;
      try {
        await saveUnitDetails({ id: opening.id, editId: crypto.randomUUID(), projectId, create: false, code: opening.opening_code, details,
          previousCode: opening.opening_code, previousDetails: opening.unit_details ?? {}, reason: "Synced materials estimate" });
        onProgress(++saved, total);
      } catch (error) { problem = formatApiError(error); }
    }
  }));
  for (const queryKey of [["openings", projectId], ["work-agenda-opening", projectId], ["opening"], buildFactsKey(projectId)])
    await client.invalidateQueries({ queryKey });
  return { saved, total, problem };
}
