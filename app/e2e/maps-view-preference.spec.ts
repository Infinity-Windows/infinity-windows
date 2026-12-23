// Old links to a job's map still open its Maps tab.
import { test, expect } from "@playwright/test";
import { jobFixtures, useSupabaseFixtures } from "./support/supabaseFixtures";

const BLACK22 = jobFixtures().find((j) => j.jobCode === "BLACK22")!;

test("the old bare /map bookmark lands on the merged Maps tab (pick 13)", async ({
  page,
}) => {
  // /projects/:id/map used to render the map page directly; it is a bare
  // redirect now, into the same ?tab=map legacy deep link the other 8 links
  // to the 2D map already use (ProjectDetail's own shim carries it the rest
  // of the way to ?tab=maps-interactive&mapview=sheets).
  await useSupabaseFixtures(page, { role: "foreman" });

  await page.goto(`/projects/${BLACK22.projectId}/map`);

  // Maps Interactive has no tab button to light up any more (owner's feature
  // review, 2026-12-02); the redirect still has to land on the merged tab.
  await expect(page).toHaveURL(/tab=maps-interactive/);
});
