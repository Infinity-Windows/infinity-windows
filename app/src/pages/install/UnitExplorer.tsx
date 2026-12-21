import { currentMeasurement, withinPlacementLimit, planEndsAgree } from "../../lib/install/placementTolerance";
import { currentCourtyard } from "../../lib/install/courtyard";
import { useState, type ComponentProps } from "react";
import { Model, onSheet, read, sillPlacement } from "./UnitModel";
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
  const placement = unit && outline ? sillPlacement(unit, outline, openings) : undefined;
  const projection = placement?.projection;
  const courtyard = unit && outline && fit?.courtyard &&
    currentCourtyard(fit.courtyard,mapped.filter(o=>onSheet(o,outline)),fit.inside??[])?.members[unit.id];
  const details = checked || courtyard || estimate ? { ...unit?.unit_details,
    previewFrame:checked?.frame ?? courtyard?.frame ?? (estimate || undefined)?.frame, previewProjection:checked?.projection } : unit?.unit_details;
  const { widthIn, heightIn, source } = unitNominalSize(unit);
  const isDraft = draft && !unit?.project_id;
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
        {n < 1000 ? "Level " + n : mapped.find(o => o.page_number === outline.page_number && o.planset_id === outline.planset_id)?.unit_details?.planFloor ?? "Sheet " + outline.page_number}</button>)}
      {!placing && <select aria-label="Focus on unit" value={unit?.id ?? ""} onChange={e => select(e.target.value)}>
        <option value="">Find unit</option>
        {mapped.map(o => <option key={o.id} value={o.id}>{o.opening_code} · Sheet {o.page_number}</option>)}
      </select>}
    </div>
    {estimates.length > 0 && <details className="ue-estimates">
      <summary>Check these positions ({estimates.length})</summary>
      <div className="ue-tools">{estimates.map(o => <button key={o.id} type="button"
        onClick={() => select(o.id)}>{o.opening_code} · Sheet {o.page_number}</button>)}</div>
    </details>}
    <Model {...props} focus={focus} onPick={setPickedId} />
    {!placing && unit && outline ? <div className="ue-detail" role="status">
      <div className="ue-title"><strong>Unit {unit.opening_code}</strong>
        <span>{isDraft ? "Draft" : unit.status.replaceAll("_", " ")}</span>
        <button type="button" onClick={() => select(unit.id)}>Focus</button>
        <button type="button" onClick={() => select("")}>Close</button>
      </div>
      {picture && !details?.lean && !details?.cornerDeg && <img src={"data:image/svg+xml," + encodeURIComponent(picture)} alt="Unit schematic"/>}
      <p>Sheet {unit.page_number} · {details?.floor ? /level/i.test(details.floor) ? details.floor : "Level " + details.floor : details?.planFloor ?? "Floor not set"} · {details?.configuration || details?.kind || "Type not set"}
        {details?.lean && " · Angled side"}{details?.cornerDeg ? " · Corner, side lengths estimated" : ""}</p>
      <p>{widthIn && heightIn ? [widthIn, heightIn].map(n => formatInchesMm(n * 25.4)).join(" × ") : "Size not set · shown at a standard size"}
        {source === "catalog" && " · Size from the catalog, check it"}</p>
      {details?.previewConflict && <p className="ue-flag">The drawing size and rough opening disagree. Check the size before saving.</p>}
      {!isDraft && (unit.condition === "damaged" || unit.flagged_at || unit.flag_kind || unit.flag_note) && <p className="ue-flag">
        {["Flagged", unit.condition === "damaged" && "Damaged", unit.flag_kind?.replaceAll("_", " "), unit.flag_note].filter(Boolean).join(" · ")}</p>}
      {!isDraft && unit.condition_note && <p>{unit.condition_note}</p>}
      {details?.lean && width && heightIn && span && <p>{Math.round(width)} × {Math.round(heightIn * 25.4)} mm · Full span {Math.round(span)} mm</p>}
      <small>{checked ? "Position checked against the plan" : fit?.inside?.includes(unit.id) ? "Inside the building · Direction is a guess" : "Position is estimated · Check it on the plan"}
        {placement && placement.source !== "floor" && placement.source !== "fitted" && !projection && " · Height is estimated"}</small>
      {/* Measurement evidence for whoever is checking the fit; the line above is what everyone else needs. */}
      {draft && (projection || details?.previewFrame) && <details><summary>Measurements</summary><small>
        {[projection && projection.title + ": centre off by " + projection.centerMm.toFixed(0) + " mm" + (projection.edgeMm == null ? "" : ", edges by up to " + projection.edgeMm.toFixed(0) + " mm"),
          details?.previewFrame?.jambErrorMm != null && "Plan: ends off by " + details.previewFrame.jambErrorMm.toFixed(0) + " mm",
          details?.previewFrame?.arc && "Curved, arc " + details.previewFrame.arc.arcMm + " mm, radius " + details.previewFrame.arc.radiusMm + " mm",
        ].filter(Boolean).join(" · ")}</small></details>}
    </div> : !placing && <p>Drag to turn · Pinch or scroll to zoom · Tap a unit for details</p>}
    <small>{draft ? "Blue not saved yet or planned · Orange selected" : "Blue planned · Gold assigned · Green installed · Orange selected"}</small>
  </section>;
}
