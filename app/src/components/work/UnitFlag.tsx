// Flag unit, beside the edit icon in the Workday's unit details (foreman and
// above). A flag is a job scope that names the unit: the reason is written
// once, in Job scopes, where the whole crew reads it, and the unit's tile only
// shows the flag. The same problem on another unit joins the flag that is
// already there instead of repeating it (Matt, 2026-12-01).
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag } from "lucide-react";
import { VoiceTextarea } from "../voice/VoiceTextarea";
import { formatApiError } from "../../lib/errors";
import { isForemanPlus } from "../../lib/install/types";
import { addJobScope, listJobScopes, setJobScopeUnit } from "../../lib/jobScopes";
import { useEffectiveRole } from "../../lib/useEffectiveRole";

export function UnitFlag({ projectId, openingId, es }: { projectId: string; openingId: string; es: boolean }) {
  const text = (en: string, spanish: string) => es ? spanish : en;
  const client = useQueryClient();
  const canFlag = isForemanPlus(useEffectiveRole().effectiveRole);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const scopes = useQuery({ queryKey: ["jobScopes", projectId], queryFn: () => listJobScopes(projectId) });
  const refresh = () => client.invalidateQueries({ queryKey: ["jobScopes", projectId] });
  const create = useMutation({ mutationFn: () => addJobScope(projectId, note, [openingId]), onSuccess: () => { setNote(""); setOpen(false); return refresh(); } });
  const toggle = useMutation({ mutationFn: (flag: { id: string; on: boolean }) => setJobScopeUnit(flag.id, openingId, flag.on), onSuccess: refresh });
  if (!canFlag) return null;
  const flags = (scopes.data ?? []).filter(scope => scope.unit_ids.length > 0);
  const flagged = flags.some(flag => flag.unit_ids.includes(openingId));
  const label = flagged ? text("Unit flagged", "Unidad marcada") : text("Flag unit", "Marcar unidad");
  return <span className="ws-unit-flag">
    <button type="button" className="ws-agenda-unit-edit" data-flagged={flagged} aria-label={label} title={label} aria-expanded={open}
      onClick={() => setOpen(value => !value)}><Flag size={16} aria-hidden="true" /></button>
    {open && <section aria-label={text("Flag unit", "Marcar unidad")}>
      {flags.length > 0 && <>
        <h4>{text("Add to a job scope flag", "Agregar a una marca de la obra")}</h4>
        <ul>{flags.map(flag => {
          const on = flag.unit_ids.includes(openingId);
          return <li key={flag.id}><label>
            <input type="checkbox" checked={on} disabled={toggle.isPending} onChange={() => toggle.mutate({ id: flag.id, on: !on })} />
            <span>{flag.body}<small> · {flag.unit_ids.length} {text(flag.unit_ids.length === 1 ? "unit" : "units", flag.unit_ids.length === 1 ? "unidad" : "unidades")}</small></span>
          </label></li>;
        })}</ul>
      </>}
      <form onSubmit={event => { event.preventDefault(); if (note.trim() && !create.isPending) create.mutate(); }}>
        <h4>{text("New flag", "Marca nueva")}</h4>
        <VoiceTextarea rows={2} value={note} maxLength={4000} onChange={event => setNote(event.target.value)}
          aria-label={text("Why is this unit flagged?", "¿Por qué está marcada esta unidad?")}
          placeholder={text("What should the crew know? It shows in Job scopes.", "¿Qué debe saber la cuadrilla? Se muestra en Alcances de la obra.")} />
        <div><button type="submit" disabled={!note.trim() || create.isPending}>{text("Flag unit", "Marcar unidad")}</button>
          <button type="button" onClick={() => setOpen(false)}>{text("Close", "Cerrar")}</button></div>
      </form>
      {(create.isError || toggle.isError) && <p role="alert">{formatApiError(create.error ?? toggle.error)}</p>}
    </section>}
  </span>;
}
