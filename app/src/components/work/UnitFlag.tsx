// A unit's flag, in the Workday's unit details: why it is flagged, for
// everyone working it, and the control to flag or clear it for foreman and
// above (Ammon, 2026-12-01). The flag is the one a unit already carries
// (project_openings.flag_note, raised from the opening sheet and listed on
// Issues), so a flag set here and one set there are the same flag.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Flag } from "lucide-react";
import { VoiceTextarea } from "../voice/VoiceTextarea";
import { clearOpeningFlag, flagOpening } from "../../lib/install/api";
import { formatApiError } from "../../lib/install/errors";
import { isForemanPlus, type ProjectOpening } from "../../lib/install/types";
import { useEffectiveRole } from "../../lib/useEffectiveRole";

export function UnitFlag({ opening, es }: { opening: Pick<ProjectOpening, "id" | "project_id" | "flag_note">; es: boolean }) {
  const text = (en: string, spanish: string) => es ? spanish : en;
  const client = useQueryClient();
  const canFlag = isForemanPlus(useEffectiveRole().effectiveRole);
  const [note, setNote] = useState<string>();
  const save = useMutation({
    // A flag is its note: one with nothing written still has to say something.
    mutationFn: (next: string | null) => next === null ? clearOpeningFlag(opening.id) : flagOpening(opening.id, next.trim() || "Flagged"),
    onSuccess: () => { setNote(undefined); return client.invalidateQueries({ queryKey: ["openings", opening.project_id] }); },
  });
  if (!opening.flag_note && !canFlag) return null;
  return <section className="ws-unit-flag" data-flagged={!!opening.flag_note}>
    {opening.flag_note && <p><Flag size={16} aria-hidden="true" /><span><b>{text("Flagged", "Marcada")}:</b> {opening.flag_note}</span></p>}
    {canFlag && (note === undefined
      ? <div>
          <button type="button" onClick={() => setNote(opening.flag_note ?? "")}><Flag size={16} aria-hidden="true" />
            {opening.flag_note ? text("Edit flag", "Editar marca") : text("Flag unit", "Marcar unidad")}</button>
          {opening.flag_note && <button type="button" disabled={save.isPending} onClick={() => save.mutate(null)}>{text("Clear flag", "Quitar marca")}</button>}
        </div>
      : <form onSubmit={event => { event.preventDefault(); if (!save.isPending) save.mutate(note); }}>
          <VoiceTextarea rows={2} value={note} autoFocus maxLength={500} onChange={event => setNote(event.target.value)}
            aria-label={text("Why is this unit flagged?", "¿Por qué está marcada esta unidad?")}
            placeholder={text("What should the crew know about this unit?", "¿Qué debe saber la cuadrilla sobre esta unidad?")} />
          <div><button type="submit" disabled={save.isPending}>{text("Save flag", "Guardar marca")}</button>
            <button type="button" onClick={() => setNote(undefined)}>{text("Cancel", "Cancelar")}</button></div>
        </form>)}
    {save.isError && <p role="alert">{formatApiError(save.error)}</p>}
  </section>;
}
