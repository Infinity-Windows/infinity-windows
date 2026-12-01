// "Plans" on a job's Workday: there when the job has a planset the app can
// draw (a PDF, or a DWG that was converted), and opens them in place.
import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { listPlansets, plansetIsViewable } from "../../lib/install/api";

const JobPlans = lazy(() => import("./JobPlans"));

export function JobPlansButton({ projectId, es }: { projectId: string; es: boolean }) {
  const [open, setOpen] = useState(false);
  // The same key the rest of the app reads a job's plansets under, kept on the phone.
  const plansets = useQuery({ queryKey: ["plansets", projectId], queryFn: () => listPlansets(projectId) });
  // Building plans first: where the units are is what the crew opens this for
  // (Matt, 2026-12-01). The window specs follow.
  const viewable = (plansets.data?.filter(plansetIsViewable) ?? [])
    .sort((a, b) => Number(b.kind === "building") - Number(a.kind === "building"));
  if (!viewable.length) return null;
  return <>
    <button type="button" className="ws-plans-open" onClick={() => setOpen(true)}><FileText size={16} aria-hidden="true" />{es ? "Planos" : "Plans"}</button>
    {open && <Suspense fallback={null}><JobPlans plansets={viewable} es={es} onClose={() => setOpen(false)} /></Suspense>}
  </>;
}
