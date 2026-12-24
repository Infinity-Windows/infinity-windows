import { useEffect, useMemo, useState, type ComponentType, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLanguage } from "../../lib/i18n";
import { preferModelOutline } from "../../lib/fitview/adapter";
import { listOpenings, listPlanOutlines } from "../../lib/install/api";
import { flatFloors, floorsOf, mapOutlines, onSheet } from "../../lib/install/mapFloors";
import { countStages, useUnitStages } from "../../lib/install/unitStage";
import { StageCounts } from "./StageCounts";
import type { ProjectOpening } from "../../lib/install/types";
import "./unitPlaceMap.css";

type ModelProps = Parameters<typeof import("../../pages/install/UnitModel").Model>[0];
const NO_SKINS = {};
/** 3D first (Matt, 2026-12-22); someone who picks Flat keeps it until the app reloads. */
let flatChosen = false;

/**
 * Where one unit is in the building, inside its card. Everything else is grey,
 * the other floors are faint, and a tap opens another unit. It only looks:
 * placing and moving units stays on the full map.
 */
export function UnitPlaceMap({ projectId, opening, home, locked = false, onView }: {
  projectId: string;
  opening: ProjectOpening;
  /** The unit the card was opened for, to come back to. */
  home?: { id: string; label: string };
  /** Editing: looking at another unit would drop what was typed. */
  locked?: boolean;
  onView?: (opening: ProjectOpening) => void;
}) {
  const es = useLanguage().lang === "es";
  const text = (en: string, spanish: string) => es ? spanish : en;
  const outlines = useQuery({ queryKey: ["planOutlines", projectId], queryFn: () => listPlanOutlines(projectId) });
  const openings = useQuery({ queryKey: ["openings", projectId], queryFn: () => listOpenings(projectId) });
  const rows = useMemo(() => (openings.data ?? []).filter(row => !row.removed_at), [openings.data]);
  const floors = useMemo(() => floorsOf(mapOutlines(outlines.data ?? [], preferModelOutline(outlines.data)), rows), [outlines.data, rows]);
  const flatPlan = useMemo(() => flatFloors(floors, rows), [floors, rows]);
  const stages = useUnitStages(projectId, rows);
  const [flat, setFlat] = useState(flatChosen);
  const [Model, setModel] = useState<ComponentType<ModelProps>>();
  const [no3d, setNo3d] = useState(false);
  const [shown, setShown] = useState<{ id: string; level: number }>();
  const focus = useMemo(() => ({ id: opening.id }), [opening.id]);
  const mapped = floors.length > 0;
  useEffect(() => {
    if (flat || Model || no3d || !mapped) return;
    let live = true;
    // With no signal the 3D part may not be on this phone yet: the flat plan stays.
    import("../../pages/install/UnitModel").then(module => { if (live) setModel(() => module.Model); })
      .catch(() => { if (live) setNo3d(true); });
    return () => { live = false; };
  }, [flat, Model, no3d, mapped]);

  if (!mapped) return <p className="unit-place-none">{outlines.isPending || openings.isPending
    ? text("Loading the map…", "Cargando el mapa…")
    : outlines.isError || openings.isError ? text("The map could not be loaded.", "No se pudo cargar el mapa.")
    : text("This job has no map yet.", "Esta obra aún no tiene mapa.")}</p>;

  const floorName = (index: number) => {
    const { level, outline } = floors[index];
    const named = rows.find(row => onSheet(row, outline))?.unit_details?.planFloor;
    return level < 1000 ? text(`Level ${level}`, `Nivel ${level}`) : named ?? text(`Sheet ${outline.page_number}`, `Hoja ${outline.page_number}`);
  };
  const own = floors.findIndex(floor => onSheet(rows.find(row => row.id === opening.id) ?? opening, floor.outline));
  const level = Math.min(floors.length - 1, shown?.id === opening.id ? shown.level : Math.max(0, own));
  const away = home && home.id !== opening.id;
  const code = opening.opening_code;
  const view = (id?: string) => {
    const next = rows.find(row => row.id === id);
    if (locked || !next || next.id === opening.id) return;
    setShown(undefined);
    onView?.(next);
  };
  const solid = !flat && !no3d && Model;
  // The floor shown fills the drawing; the ones beside it run past its edges, faint.
  const ring = flatPlan.floors[level].ring;
  const [left, top] = [0, 1].map(axis => Math.min(...ring.map(p => p[axis])));
  const [width, height] = [Math.max(...ring.map(p => p[0])) - left, Math.max(...ring.map(p => p[1])) - top];
  // Closer in on the unit when it is on this floor, with most of the floor still around it.
  const mine = flatPlan.floors[level].units.find(unit => unit.id === opening.id), near = mine ? .76 : 1;
  const size = Math.max(width, height) / 100 * near, edge = size * 9;
  const [x, y] = [left + width / 2, top + height / 2].map((middle, axis) => {
    // Never past the floor's own edge, which would only show empty space.
    const slack = [width, height][axis] * (1 - near) / 2;
    return mine ? middle + Math.max(-slack, Math.min(slack, (mine.from[axis] + mine.to[axis]) / 2 - middle)) : middle;
  });
  const point = (p: readonly number[]) => p.map(value => value.toFixed(2)).join(" ");

  return <section className="unit-place" data-locked={locked} aria-label={text("Where this unit is", "Dónde está esta unidad")}>
    <div className="unit-place-view" data-levels={floors.length > 1}>
      <div className="unit-place-drawing" data-view={solid ? "3d" : "flat"} inert={locked}>
        {solid ? <Model floors={floors} openings={rows} skins={NO_SKINS} pickedId={opening.id} focus={focus} level={level} card stages={stages}
          onPick={view} placing={false} onPlace={() => undefined} onFailed={() => setNo3d(true)} />
          : <svg style={{ "--size": size } as CSSProperties} viewBox={`${x - width * near / 2 - edge} ${y - height * near / 2 - edge} ${width * near + edge * 2} ${height * near + edge * 2}`} role="group" aria-label={floorName(level)}
            onClick={event => {
              // The nearest unit to the tap wins, so small windows are easy to hit.
              let best: string | undefined, near = 30;
              for (const mark of event.currentTarget.querySelectorAll<SVGElement>("[data-unit]")) {
                const box = mark.getBoundingClientRect();
                const gap = Math.hypot(event.clientX - box.x - box.width / 2, event.clientY - box.y - box.height / 2);
                if (gap < near) { near = gap; best = mark.dataset.unit; }
              }
              view(best);
            }}>
            {[...flatPlan.floors.keys()].filter(index => Math.abs(index - level) <= 1).sort((a, b) => Number(a === level) - Number(b === level)).map(index => {
              const here = index === level, floor = flatPlan.floors[index];
              return <g key={index} data-here={here}>
                <polygon points={floor.ring.map(point).join(",")} />
                {[...floor.units].sort((a, b) => Number(a.id === opening.id) - Number(b.id === opening.id)).map(unit => {
                  const picked = unit.id === opening.id;
                  const line = <path d={`M${point(unit.from)}L${point(unit.to)}`} data-picked={picked} data-stage={stages?.get(unit.id)} />;
                  if (!here) return <g key={unit.id}>{line}</g>;
                  const middle = [0, 1].map(axis => (unit.from[axis] + unit.to[axis]) / 2 - unit.out[axis] * (axis ? 8.5 : 12) * size);
                  return <g key={unit.id} role="button" tabIndex={0} data-unit={unit.id} aria-pressed={picked}
                    aria-label={text(`Show unit ${unit.code}`, `Ver unidad ${unit.code}`)}
                    onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); view(unit.id); } }}>
                    {picked && <path d={`M${point(unit.from)}L${point(unit.to)}`} data-edge />}{line}{picked && <text x={middle[0]} y={middle[1] + 1.6 * size}>{unit.code}</text>}
                  </g>;
                })}
              </g>;
            })}
          </svg>}
      </div>
      {floors.length > 1 && <div className="unit-place-levels" role="group" aria-label={text("Floor shown", "Piso mostrado")}>
        {floors.map((floor, index) => <button key={floor.outline.id} type="button" disabled={locked} aria-pressed={index === level}
          data-home={index === own} aria-label={index === own ? text(`${floorName(index)}, ${code} is here`, `${floorName(index)}, ${code} está aquí`) : floorName(index)}
          onClick={() => setShown({ id: opening.id, level: index })}>{floor.level < 1000 ? `${text("L", "N")}${floor.level}` : floor.outline.page_number}</button>).reverse()}
      </div>}
    </div>
    <p role="status">{locked ? text("Save or cancel to look at other units.", "Guarda o cancela para ver otras unidades.")
      : own < 0 ? text(`${code} is not on the map yet.`, `${code} aún no está en el mapa.`)
      : own === level ? `${floorName(level)} · ${text("Estimated position", "Posición estimada")}`
      : text(`Showing ${floorName(level)}. ${code} is on ${floorName(own)}.`, `Mostrando ${floorName(level)}. ${code} está en ${floorName(own)}.`)}</p>
    {stages && <StageCounts es={es} label={floorName(level)} count={countStages(flatPlan.floors[level].units.map(unit => unit.id), stages)} />}
    <div className="unit-place-bar">
      {!locked && (away || (own >= 0 && own !== level)) && <button type="button" data-back="true" onClick={() => {
        setShown(undefined);
        if (away) view(home.id);
      }}>{text("Back to", "Volver a")} {home?.label ?? code}</button>}
      <span role="group" aria-label={text("Map view", "Vista del mapa")}>
        <button type="button" disabled={locked || no3d} aria-pressed={!flat && !no3d} onClick={() => { flatChosen = false; setFlat(false); }}>3D</button>
        <button type="button" disabled={locked} aria-pressed={flat || no3d} onClick={() => { flatChosen = true; setFlat(true); }}>{text("Flat", "Plano")}</button>
      </span>
    </div>
  </section>;
}
