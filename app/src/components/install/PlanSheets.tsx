import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { plansetName } from "../../lib/install/plansetName";
import type { Planset, ProjectOpening } from "../../lib/install/types";
import { usePlanPage } from "../../lib/install/usePlanPage";
import { SheetZoomViewer } from "./SheetZoomViewer";
import "./planSheets.css";

type Spot = { x: number; y: number };

/** The job's drawings beside its map, with the placed units on them. A unit being placed can be put where it is tapped. */
export function PlanSheets({ plansets, openings, start, placing, floorSheets, onPlace }: {
  plansets: Planset[];
  openings: readonly ProjectOpening[];
  start?: { plansetId: string; page: number };
  placing?: ProjectOpening;
  /** The sheets the map has a floor for: the only ones a unit can be placed on. */
  floorSheets: readonly { plansetId: string; page: number }[];
  onPlace: (at: { plansetId: string; page: number } & Spot) => void;
}) {
  const [index, setIndex] = useState(() => Math.max(0, plansets.findIndex(row => row.id === start?.plansetId)));
  const [page, setPage] = useState(plansets.some(row => row.id === start?.plansetId) ? start!.page : 1);
  const [spot, setSpot] = useState<Spot & { on: string }>();
  const planset = plansets[index];
  const { src, error, pages } = usePlanPage(planset, page);
  const on = `${planset.id}:${page}:${placing?.id}`;
  const chosen = placing && spot?.on === on ? spot : undefined;
  const floor = floorSheets.some(row => row.plansetId === planset.id && row.page === page);
  const marks = [
    ...openings.filter(row => row.planset_id === planset.id && row.page_number === page && row.pin_x != null && row.pin_y != null)
      .map(row => ({ id: row.id, label: row.opening_code, x: Number(row.pin_x), y: Number(row.pin_y) })),
    ...(chosen ? [{ id: "new", label: placing!.opening_code, x: chosen.x, y: chosen.y, chosen: true }] : []),
  ];
  return <section className="card plan-sheets" aria-label="Plan sheets">
    <div className="plan-sheets-bar">
      <select aria-label="Drawing" value={index} onChange={event => { setIndex(Number(event.target.value)); setPage(1); }}>
        {plansets.map((row, at) => <option key={row.id} value={at}>{plansetName(row, plansets, false)}</option>)}
      </select>
      <button type="button" aria-label="Previous sheet" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={20} aria-hidden="true"/></button>
      <span>{page} / {pages}</span>
      <button type="button" aria-label="Next sheet" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={20} aria-hidden="true"/></button>
    </div>
    {error ? <p role="alert">{error}</p>
      : src ? <SheetZoomViewer src={src} alt={`Sheet ${page}`} marks={marks}
          onTap={placing && floor ? at => setSpot({ ...at, on }) : undefined}/>
      : <p role="status">Opening the plans…</p>}
    {placing && <div className="plan-sheets-bar" role="status">
      <span><strong>{placing.opening_code}</strong>: {!floor ? "this sheet is not a floor on the map." : chosen ? "tap again to move it." : "tap where it goes."}</span>
      {chosen && floor && <button type="button" data-variant="primary" className="button-like"
        onClick={() => onPlace({ plansetId: planset.id, page, x: chosen.x, y: chosen.y })}>Place here</button>}
    </div>}
  </section>;
}
