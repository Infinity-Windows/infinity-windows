// Job scopes on the Workday: the standing notes a foreman keeps on a job
// (what the builder insists on, what is on hold), beside the job's name where
// the crew will see them (Ammon, 2026-12-01). Everyone reads; foreman and
// above add and remove. The badge counts what this person has not opened yet.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Flag, Megaphone, X } from "lucide-react";
import { VoiceTextarea } from "../voice/VoiceTextarea";
import { formatApiError } from "../../lib/errors";
import { getRealProfile, listOpenings } from "../../lib/install/api";
import { isForemanPlus } from "../../lib/install/types";
import { addJobScope, jobScopesSeenAt, listJobScopes, markJobScopesSeen, removeJobScope, unreadJobScopes } from "../../lib/jobScopes";
import { useEffectiveRole } from "../../lib/useEffectiveRole";
import "./jobScopes.css";

/** `person` is whose unread count to show; without it, the signed-in person's. */
export function JobScopes({ projectId, profileId: person, es }: { projectId: string; profileId?: string; es: boolean }) {
  const text = (en: string, spanish: string) => es ? spanish : en;
  const client = useQueryClient();
  const canWrite = isForemanPlus(useEffectiveRole().effectiveRole);
  const me = useQuery({ queryKey: ["myRealProfile"], queryFn: getRealProfile, enabled: !person });
  const profileId = person ?? me.data?.id ?? "";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [removing, setRemoving] = useState<string>();
  const scopes = useQuery({ queryKey: ["jobScopes", projectId], queryFn: () => listJobScopes(projectId), refetchInterval: 60_000 });
  const seen = useQuery({ queryKey: ["jobScopesSeen", projectId, profileId], queryFn: () => jobScopesSeenAt(projectId, profileId), enabled: !!profileId });
  const refresh = () => client.invalidateQueries({ queryKey: ["jobScopes", projectId] });
  const add = useMutation({ mutationFn: () => addJobScope(projectId, draft), onSuccess: () => { setDraft(""); return refresh(); } });
  const remove = useMutation({ mutationFn: removeJobScope, onSuccess: () => { setRemoving(undefined); return refresh(); } });

  const list = scopes.data ?? [];
  const flagged = new Set(list.flatMap(scope => scope.unit_ids)).size;
  // A flag names its units, so the list reads "Units 1-16, 1-17" beside the reason.
  const openings = useQuery({ queryKey: ["openings", projectId], queryFn: () => listOpenings(projectId), enabled: open && list.some(scope => scope.unit_ids.length > 0) });
  const unitCodes = (ids: string[]) => ids.flatMap(id => openings.data?.find(opening => opening.id === id)?.opening_code ?? [])
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(", ");
  const unread = seen.isSuccess ? unreadJobScopes(list, seen.data, profileId) : 0;
  // Opening the list is reading it. The count shown inside stays as it was
  // when it opened, so the new ones are still marked while they are read.
  const [newSince, setNewSince] = useState<string | null>();
  useEffect(() => {
    if (!open || !unread) return;
    setNewSince(seen.data ?? null);
    markJobScopesSeen(projectId).then(() => client.invalidateQueries({ queryKey: ["jobScopesSeen", projectId, profileId] })).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, unread]);

  if (!list.length && !canWrite) return null;
  const when = new Intl.DateTimeFormat(es ? "es" : "en", { month: "short", day: "numeric" });
  const isNew = (scope: (typeof list)[number]) => newSince !== undefined && scope.created_by !== profileId && (!newSince || scope.created_at > newSince);
  return <>
    <button type="button" className="ws-scopes-open" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="ws-scopes-icon">
        <Megaphone size={22} aria-hidden="true" />
        {unread > 0 && <b aria-label={text(`${unread} unread`, `${unread} sin leer`)}>{unread}</b>}
      </span>
      {text("Job scopes", "Alcances de la obra")}
    </button>
    {open && <section className="ws-scopes" aria-label={text("Job scopes", "Alcances de la obra")}>
      <header><h3>{text("Job scopes", "Alcances de la obra")}</h3>
        {flagged > 0 && <span className="ws-scopes-flags" aria-label={text(`Flagged units: ${flagged}`, `Unidades marcadas: ${flagged}`)}><Flag size={14} aria-hidden="true" />{flagged}</span>}
        <button type="button" onClick={() => setOpen(false)} aria-label={text("Close", "Cerrar")}><X size={18} aria-hidden="true" /></button></header>
      {scopes.isError && <p role="alert">{formatApiError(scopes.error)}</p>}
      {!list.length && scopes.isSuccess && <p>{text("No scopes on this job yet.", "Aún no hay alcances en esta obra.")}</p>}
      <ul>{list.map(scope => <li key={scope.id} data-new={isNew(scope) || undefined}>
        <p>{scope.body}</p>
        {scope.unit_ids.length > 0 && <p className="ws-scope-units"><Flag size={16} aria-hidden="true" />
          {text(scope.unit_ids.length === 1 ? "Unit" : "Units", scope.unit_ids.length === 1 ? "Unidad" : "Unidades")} {unitCodes(scope.unit_ids) || "…"}</p>}
        <small>{isNew(scope) && <b>{text("New", "Nuevo")} · </b>}{scope.author_name ?? text("Someone", "Alguien")} · {when.format(new Date(scope.created_at))}
          {canWrite && (removing === scope.id
            ? <> · <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(scope.id)}>{text("Confirm remove", "Confirmar")}</button>
                <button type="button" onClick={() => setRemoving(undefined)}>{text("Cancel", "Cancelar")}</button></>
            : <> · <button type="button" onClick={() => setRemoving(scope.id)}>{text("Remove", "Quitar")}</button></>)}
        </small>
      </li>)}</ul>
      {canWrite && <form onSubmit={event => { event.preventDefault(); if (draft.trim() && !add.isPending) add.mutate(); }}>
        <VoiceTextarea rows={3} value={draft} maxLength={4000} onChange={event => setDraft(event.target.value)}
          aria-label={text("New scope", "Alcance nuevo")}
          placeholder={text("What should the crew know about this job?", "¿Qué debe saber la cuadrilla sobre esta obra?")} />
        <button type="submit" className="ws-btn" disabled={!draft.trim() || add.isPending}>{text("Add scope", "Agregar alcance")}</button>
      </form>}
      {(add.isError || remove.isError) && <p role="alert">{formatApiError(add.error ?? remove.error)}</p>}
    </section>}
  </>;
}
