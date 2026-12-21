import { currentMeasurement, withinPlacementLimit, planEndsAgree } from "../../lib/install/placementTolerance";
import { currentCourtyard } from "../../lib/install/courtyard";
import { useState, type ComponentProps } from "react";
import { Model, onSheet, read, markOf, standsOnFloor, peerSill } from "./UnitModel";
import { unitDefinitionDiagram } from "../../lib/install/unitDefinitionDiagram";
import { unitNominalSize } from "../../lib/install/unitSize";
import { formatInchesMm } from "../../lib/install/dimensionEntry";
import "./unitExplorer.css";

type Props = Omit<ComponentProps<typeof Model>, "onPick" | "focus"> & {
  setPickedId: (id?: string) => void;
  setLevel: (index: number | null) => void;
  initialFocus?: string;
  draft?: boolean;
};

export function UnitExplorer({ setPickedId, setLevel, initialFocus, draft, ...props }: Props) {
  const { floors, level, openings, pickedId, placing } = props;
  const [focus, setFocus] = useState(initialFocus ? { id: initialFocus } : undefined);
  const mapped = openings.filter(o => floors.some(f => onSheet(o, f.outline)));
  const estimates = draft ? mapped.filter(o => {
    const d = o.unit_details;
    if (d?.previewConflict || d?.previewInferred) return true;
    if (d?.previewFrame || d?.previewProjection) {
      return !planEndsAgree(d.previewFrame) || !withinPlacementLimit(d.previewProjection?.edgeMm);
    }
    return !floors.some(({outline}) => onSheet(o, outline) && read(outline).along?.[o.id] != null);
  }) : [];
  const unit = mapped.find(o => o.id === pickedId);
  const outline = unit && floors.find(f => onSheet(unit, f.outline))?.outline;
  const fit = outline && read(outline);
  const checked = unit && currentMeasurement(unit,fit?.measured);
  const estimate = unit && !fit?.inside?.includes(unit.id) && currentMeasurement(unit,fit?.estimates);
  const peer = unit && outline ? peerSill(unit,outline,mapped) : undefined;
  const courtyard = unit && outline && fit?.courtyard &&
    currentCourtyard(fit.courtyard,mapped.filter(o=>onSheet(o,outline)),fit.inside??[])?.members[unit.id];
  const details = checked || courtyard || estimate ? { ...unit?.unit_details,
    previewFrame:checked?.frame ?? courtyard?.frame ?? (estimate || undefined)?.frame, previewProjection:checked?.projection } : unit?.unit_details;
  const { widthIn, heightIn, source } = unitNominalSize(unit);
  const isDraft = draft && !unit?.project_id;
  const sill = unit && fit?.sillById?.[unit.id];
  const width = widthIn && widthIn * 25.4;
  const offsets = details?.lean?.map(angle => Math.tan(angle * Math.PI / 180) * (heightIn ?? 0) * 25.4);
  const span = width && offsets && offsets[0] * offsets[1] > 0 ? width + Math.max(...offsets.map(Math.abs)) : width;
  const picture = unitDefinitionDiagram(details ?? undefined, 110, 82);
  function select(id: string) {
    setPickedId(id || undefined);
    setLevel(null);
    setFocus({ id });
  }

  return <section className="unit-explorer" aria-label="Building model">
    <div className="ue-tools">
      <button type="button" aria-pressed={level === null} onClick={() => select("")}>Overview</button>
      {floors.map(({ outline, level: n }, i) => <button key={outline.id} type="button"
        aria-pressed={level === i} onClick={() => { select(""); setLevel(i); }}>
        {n >= 1000 ? "Sheet " + outline.page_number : "Level " + n}</button>)}
      {!placing && <select aria-label="Focus on unit" value={unit?.id ?? ""} onChange={e => select(e.target.value)}>
        <option value="">Find unit</option>
        {mapped.map(o => <option key={o.id} value={o.id}>{o.opening_code} · Sheet {o.page_number}</option>)}
      </select>}
    </div>
    {estimates.length > 0 && <details className="ue-estimates">
      <summary>Review placements ({estimates.length})</summary>
      <div className="ue-tools">{estimates.map(o => <button key={o.id} type="button"
        onClick={() => select(o.id)}>{o.opening_code} · Sheet {o.page_number}</button>)}</div>
    </details>}
    <Model {...props} focus={focus} onPick={setPickedId} />
    {!placing && unit && outline ? <div className="ue-detail" role="status">
      <div className="ue-title"><strong>Unit {unit.opening_code}</strong>
        <span>{isDraft ? "Draft" : unit.status}</span>
        <button type="button" onClick={() => select(unit.id)}>Focus</button>
        <button type="button" onClick={() => select("")}>Close</button>
      </div>
      {picture && !details?.lean && !details?.cornerDeg && <img src={"data:image/svg+xml," + encodeURIComponent(picture)} alt="Unit schematic"/>}
      <p>Sheet {unit.page_number} · {details?.floor ? /level/i.test(details.floor) ? details.floor : "Level " + details.floor : "Floor unconfirmed"} · {details?.configuration || details?.kind || "Type unknown"}
        {details?.lean && " · Raked jamb"}{details?.cornerDeg ? " · Corner, estimated legs" : ""}</p>
      <p>{widthIn && heightIn ? [widthIn, heightIn].map(n => formatInchesMm(n * 25.4)).join(" × ") : "Size incomplete · defaults used"}
        {source === "catalog" && " · Check catalog size"}</p>
      {details?.previewConflict && <p className="ue-flag">CAD dimensions conflict with the rough opening. Preview only. Confirm before import.</p>}
      {!isDraft && <><p className="ue-flag">{unit.condition === "damaged" || unit.flagged_at || unit.flag_kind || unit.flag_note
        ? ["Flagged", unit.condition === "damaged" && "Damaged", unit.flag_kind?.replaceAll("_", " "), unit.flag_note].filter(Boolean).join(" · ") : "No flag recorded"}</p>
      <p>{unit.condition_note || "No condition note"}</p></>}
      {details?.lean && width && heightIn && span && <p>{Math.round(width)} × {Math.round(heightIn * 25.4)} mm · Full span {Math.round(span)} mm</p>}
      <small>Approximate · {checked ? "Plan ends checked" : courtyard ? "Courtyard estimate · Verify placement" : details?.previewFrame?.suggested ? "Estimated plan axis · Verify placement" : details?.previewFrame ? "Plan frame candidate · Check sill and facing" : details?.previewInferred ? "Inferred from partial elevation · Review" : fit?.inside?.includes(unit.id) ? "Interior, direction assumed" : fit?.along?.[unit.id] != null ? "Elevation fit available" : "Check placement · Plan pin only"}
        {details?.previewProjection ? (" · " + details.previewProjection.title + " · Estimated sill " +
          Math.round(details.previewProjection.sillIn*25.4) + " mm · Centre difference " + details.previewProjection.centerMm.toFixed(1) +
          " mm" + (details.previewProjection.edgeMm == null ? " · Borders unclear" : " · Max edge difference " +
          details.previewProjection.edgeMm.toFixed(1) + " mm")) : !standsOnFloor(unit) && (peer!=null && sill==null && (fit?.sillById || fit?.sillsM?.[markOf(unit)]==null) ? " · Estimated sill from similar units " + Math.round(peer*1000) + " mm" : fit?.sillById ? (fit.sillById[unit.id] == null ? " · Assumed sill" : " · Fitted sill " + Math.round((sill ?? 0) * 1000) + " mm") : fit?.sillsM?.[markOf(unit)] == null ? " · Assumed sill" : " · Sill by mark")}
        {details?.previewFrame?.arc && (" · Curved · Width is chord · Arc " + details.previewFrame.arc.arcMm +
          " mm · Radius " + details.previewFrame.arc.radiusMm + " mm · Plan end difference " +
          details.previewFrame.arc.endDifferenceMm.toFixed(1) + " mm" + (planEndsAgree(details.previewFrame) ? "" : " · Review"))}
        {details?.previewFrame?.jambErrorMm != null && (" · Plan jamb difference " +
          details.previewFrame.jambErrorMm.toFixed(1) + " mm" + (!withinPlacementLimit(details.previewFrame.jambErrorMm) ? " · Review" : ""))}
      </small>
    </div> : !placing && <p>Drag to turn · Pinch or scroll to zoom · Tap a unit for details</p>}
    <small>Approximate model · {draft ? "Blue planned or draft · Orange selected" : "Blue planned · Gold assigned · Green installed · Orange selected"}</small>
  </section>;
}
