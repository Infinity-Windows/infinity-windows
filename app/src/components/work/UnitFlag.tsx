// Flag unit (foreman and above): beside the edit icon in a unit's details on
// the Workday and the Plan, and in a unit's edit details in the Unit Builder. A flag
// is a job scope that names the unit: the reason is written once, in Job
// scopes, where the whole crew reads it, and the unit's tile only shows the
// flag. The same problem on another unit joins the flag that is already there
// instead of repeating it (Matt, 2026-12-01).
import { useLanguage } from "../../lib/i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag } from "lucide-react";
import { VoiceTextarea } from "../voice/VoiceTextarea";
import { formatApiError } from "../../lib/errors";
import { listOpenings } from "../../lib/install/api";
import { isForemanPlus } from "../../lib/install/types";
import { addJobScope, listJobScopes, removeJobScope, setJobScopeUnit, useFlaggedUnits, type JobScope } from "../../lib/jobScopes";
import { useEffectiveRole } from "../../lib/useEffectiveRole";
import "./jobScopes.css";

type Props = { projectId: string; openingId: string; es: boolean };

/** The flag on a tile, beside the unit's number. */
export function UnitFlagMark({ es }: { es?: boolean }) {
  const language = useLanguage();
  es ??= language.lang === "es";
  return <span className="wd-unit-flag" role="img" title={es ? "Marcada: ver Alcances de la obra" : "Flagged: see Job scopes"}
    aria-label={es ? "Marcada" : "Flagged"}><Flag size={13} aria-hidden="true" /></span>;
}

/** A flagged unit's notes, shown as soon as the unit is opened, to everyone:
 * nobody should have to tap the flag again to read why (Ammon, 2026-12-10). */
export function UnitFlagNotes({ projectId, openingId, es }: Props) {
  const scopes = useQuery({ queryKey: ["jobScopes", projectId], queryFn: () => listJobScopes(projectId) });
  const flags = (scopes.data ?? []).filter(scope => scope.unit_ids.includes(openingId));
  if (!flags.length) return null;
  return <section className="ws-unit-flag-notes" aria-label={es ? "Marcas de esta unidad" : "Flags on this unit"}>
    {flags.map(flag => <p key={flag.id}><Flag size={15} aria-hidden="true" /><span>{flag.body}{flag.author_name ? <small> — {flag.author_name}</small> : null}</span></p>)}
  </section>;
}

/** What the flag control opens: this unit's flags, the others to join, and a new one. */
export function UnitFlagPanel({ projectId, openingId, es, onClose }: Props & { onClose: () => void }) {
  const text = (en: string, spanish: string) => es ? spanish : en;
  const client = useQueryClient();
  const [note, setNote] = useState("");
  const scopes = useQuery({ queryKey: ["jobScopes", projectId], queryFn: () => listJobScopes(projectId) });
  const openings = useQuery({ queryKey: ["openings", projectId], queryFn: () => listOpenings(projectId) });
  const done = () => { setNote(""); onClose(); return client.invalidateQueries({ queryKey: ["jobScopes", projectId] }); };
  const create = useMutation({ mutationFn: () => addJobScope(projectId, note, [openingId]), onSuccess: done });
  const join = useMutation({ mutationFn: (flag: JobScope) => setJobScopeUnit(flag.id, openingId, true), onSuccess: done });
  // A flag and its scope are one thing: taking the last unit off removes the
  // scope too, as removing the scope lifts the flag from every unit.
  const lift = useMutation({
    mutationFn: (flag: JobScope) => flag.unit_ids.length > 1 ? setJobScopeUnit(flag.id, openingId, false) : removeJobScope(flag.id),
    onSuccess: done,
  });
  const flags = (scopes.data ?? []).filter(scope => scope.unit_ids.length > 0);
  const codes = (flag: JobScope) => flag.unit_ids.flatMap(id => openings.data?.find(opening => opening.id === id)?.opening_code ?? [])
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(", ");
  const busy = create.isPending || join.isPending || lift.isPending;
  const others = flags.filter(flag => !flag.unit_ids.includes(openingId));
  return <section className="ws-unit-flag-panel" aria-label={text("Flag unit", "Marcar unidad")}>
    {flags.filter(flag => flag.unit_ids.includes(openingId)).map(flag => <div key={flag.id} className="ws-unit-flag-mine">
      <p>{flag.body}</p>
      <button type="button" disabled={busy} onClick={() => lift.mutate(flag)}>{text("Remove flag", "Quitar marca")}</button>
    </div>)}
    {others.length > 0 && <>
      <h4>{text("Add to existing flagged unit(s)", "Agregar a unidad(es) ya marcada(s)")}</h4>
      {others.map(flag => <button key={flag.id} type="button" className="ws-unit-flag-card" disabled={busy} onClick={() => join.mutate(flag)}>
        <b><Flag size={16} aria-hidden="true" />{codes(flag) || "…"}</b><span>{flag.body}</span>
      </button>)}
    </>}
    {/* Not a <form>: in the Unit Builder this sits inside the unit's own edit form. */}
    <div className="ws-unit-flag-new">
      <h4>{text("New flag", "Marca nueva")}</h4>
      <VoiceTextarea rows={2} value={note} maxLength={4000} onChange={event => setNote(event.target.value)}
        aria-label={text("Why is this unit flagged?", "¿Por qué está marcada esta unidad?")}
        placeholder={text("What should the crew know? It shows in Job scopes.", "¿Qué debe saber la cuadrilla? Se muestra en Alcances de la obra.")} />
      <div><button type="button" disabled={!note.trim() || busy} onClick={() => create.mutate()}>{text("Flag unit", "Marcar unidad")}</button>
        <button type="button" onClick={onClose}>{text("Close", "Cerrar")}</button></div>
    </div>
    {(create.isError || join.isError || lift.isError) && <p role="alert">{formatApiError(create.error ?? join.error ?? lift.error)}</p>}
  </section>;
}

/** The flag icon beside a unit's edit icon, with its panel floating under it. */
export function UnitFlag({ projectId, openingId, es }: Props) {
  const canFlag = isForemanPlus(useEffectiveRole().effectiveRole);
  const [open, setOpen] = useState(false);
  const flagged = useFlaggedUnits(projectId).has(openingId);
  if (!canFlag) return null;
  const label = flagged ? (es ? "Unidad marcada" : "Unit flagged") : (es ? "Marcar unidad" : "Flag unit");
  return <span className="ws-unit-flag">
    <button type="button" className="ws-agenda-unit-edit" data-flagged={flagged} aria-label={label} title={label} aria-expanded={open}
      onClick={() => setOpen(value => !value)}><Flag size={16} aria-hidden="true" /></button>
    {open && <UnitFlagPanel projectId={projectId} openingId={openingId} es={es} onClose={() => setOpen(false)} />}
  </span>;
}
