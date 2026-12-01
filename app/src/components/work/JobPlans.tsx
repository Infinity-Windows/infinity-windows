// The job's plansets, full screen, for a quick look from the Workday.
//
// The crew had no way to the drawings short of the office's upload and Specs
// screens, which are built for reading a planset in, not for looking at one
// (Matt, 2026-12-01). Each page is drawn to an image and handed to the same
// viewer the spec sheets use: pinch or wheel to zoom, drag to move,
// double-tap to dive in. Plain pointer events, so iPhone and Android alike.
//
// Loaded on demand (pdf.js is a chunk of its own): see JobPlansButton.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, MessageSquareText, Pencil, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { SheetZoomViewer } from "../install/SheetZoomViewer";
import { addJobNote, downloadPlanset, listJobNotes, renamePlanset } from "../../lib/install/api";
import { formatApiError } from "../../lib/install/errors";
import { loadPdfTask, renderPageCanvas } from "../../lib/install/pdf";
import { plansetName } from "../../lib/install/plansetName";
import { isForemanPlus, type Planset } from "../../lib/install/types";
import { useEffectiveRole } from "../../lib/useEffectiveRole";


export default function JobPlans({ plansets, es, onClose }: { plansets: Planset[]; es: boolean; onClose: () => void }) {
  const text = (en: string, spanish: string) => es ? spanish : en;
  const [index, setIndex] = useState(0);
  const [page, setPage] = useState(1);
  const [doc, setDoc] = useState<{ id: string; pdf: PDFDocumentProxy }>();
  const [image, setImage] = useState<{ key: string; src: string }>();
  const [error, setError] = useState("");
  const planset = plansets[index];
  const client = useQueryClient();

  useEffect(() => {
    let gone = false, task: ReturnType<typeof loadPdfTask> | undefined;
    setError("");
    // downloadPlanset keeps the file on the phone, so a second look needs no signal.
    downloadPlanset(planset).then(bytes => {
      if (gone) return;
      task = loadPdfTask(bytes);
      return task.promise.then(pdf => { if (!gone) setDoc({ id: planset.id, pdf }); });
    }).catch(e => { if (!gone) setError(formatApiError(e)); });
    return () => { gone = true; void task?.destroy(); };
  }, [planset]);

  const pdf = doc?.id === planset.id ? doc.pdf : undefined;
  const key = `${planset.id}:${page}`;
  useEffect(() => {
    if (!pdf) return;
    let gone = false, url = "";
    // Wider than the app's usual page image: this one is for zooming into.
    // renderPageCanvas still bounds the total pixels, for iOS.
    renderPageCanvas(pdf, page, 2600).then(canvas => canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (gone || !blob) return;
      url = URL.createObjectURL(blob);
      setImage({ key, src: url });
    }, "image/jpeg", 0.9)).catch(e => { if (!gone) setError(formatApiError(e)); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [pdf, page, key]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Notes are the job's own notes (the ones the dispatch board shows), so
  // what someone writes while looking at a sheet reaches the foreman without
  // a second place to check (Ammon, 2026-12-01). Each says which page it was
  // written on; the history is every note on the job, newest first.
  const [notesOpen, setNotesOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const notes = useQuery({ queryKey: ["jobNotes", planset.project_id], queryFn: () => listJobNotes(planset.project_id) });
  const addNote = useMutation({
    mutationFn: () => addJobNote(planset.project_id, `${label(planset)} · ${text("p.", "pág.")} ${page}: ${draft.trim()}`),
    onSuccess: () => { setDraft(""); void client.invalidateQueries({ queryKey: ["jobNotes", planset.project_id] }); },
  });
  const when = new Intl.DateTimeFormat(es ? "es" : "en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  const pages = pdf?.numPages ?? planset.page_count ?? 1;
  const label = (item: Planset) => plansetName(item, plansets, es);
  // Foreman and above may give a planset its own name; everyone sees it.
  const canRename = isForemanPlus(useEffectiveRole().effectiveRole);
  const [naming, setNaming] = useState<string>();
  const rename = useMutation({
    mutationFn: () => renamePlanset(planset.id, naming ?? ""),
    onSuccess: () => { setNaming(undefined); return client.invalidateQueries({ queryKey: ["plansets", planset.project_id] }); },
  });
  return <div className="ws-plans" role="dialog" aria-modal="true" aria-label={text("Plans", "Planos")}>
    <header>
      {plansets.length > 1
        ? <select value={index} aria-label={text("Planset", "Juego de planos")} onChange={event => { setIndex(Number(event.target.value)); setPage(1); }}>
            {plansets.map((item, i) => <option key={item.id} value={i}>{label(item)}</option>)}
          </select>
        : <strong>{label(planset)}</strong>}
      {canRename && <button type="button" aria-label={text("Rename these plans", "Cambiar el nombre de estos planos")}
        onClick={() => setNaming(naming === undefined ? label(planset) : undefined)}><Pencil size={18} aria-hidden="true" /></button>}
      <button type="button" className="ws-plans-notes-open" aria-expanded={notesOpen} onClick={() => setNotesOpen(open => !open)}>
        <MessageSquareText size={18} aria-hidden="true" />{text("Notes", "Notas")}{notes.data?.length ? ` (${notes.data.length})` : ""}</button>
      <button type="button" onClick={onClose} aria-label={text("Close plans", "Cerrar planos")}><X size={20} aria-hidden="true" /></button>
    </header>
    {error ? <p role="alert">{error}</p>
      : image?.key === key ? <SheetZoomViewer src={image.src} alt={`${label(planset)} · ${page}`} />
      : <p role="status">{text("Opening the plans…", "Abriendo los planos…")}</p>}
    {naming !== undefined && <form className="ws-plans-rename" onSubmit={event => { event.preventDefault(); if (!rename.isPending) rename.mutate(); }}>
      <input value={naming} maxLength={60} autoFocus onChange={event => setNaming(event.target.value)} aria-label={text("Name", "Nombre")}
        placeholder={text("Leave empty for the default name", "Déjalo vacío para el nombre por defecto")} />
      <button type="submit" disabled={rename.isPending}>{text("Save", "Guardar")}</button>
      {rename.isError && <p role="alert">{formatApiError(rename.error)}</p>}
    </form>}
    {notesOpen && <aside className="ws-plans-notes" aria-label={text("Job notes", "Notas de la obra")}>
      <form onSubmit={event => { event.preventDefault(); if (draft.trim() && !addNote.isPending) addNote.mutate(); }}>
        <textarea rows={2} value={draft} onChange={event => setDraft(event.target.value)}
          placeholder={text("Add a note about this page", "Agrega una nota sobre esta página")} aria-label={text("New note", "Nota nueva")} />
        <button type="submit" disabled={!draft.trim() || addNote.isPending}>{text("Add note", "Agregar nota")}</button>
      </form>
      {addNote.isError && <p role="alert">{formatApiError(addNote.error)}</p>}
      {notes.isError ? <p role="alert">{formatApiError(notes.error)}</p>
        : !notes.data ? <p role="status">{text("Loading notes…", "Cargando notas…")}</p>
        : !notes.data.length ? <p>{text("No notes on this job yet.", "Aún no hay notas en esta obra.")}</p>
        : <ul>{notes.data.map(note => <li key={note.id}>
            <small>{note.author_name ?? text("Someone", "Alguien")} · {when.format(new Date(note.created_at))}</small>{note.note}</li>)}</ul>}
    </aside>}
    <footer>
      <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label={text("Previous page", "Página anterior")}><ChevronLeft size={20} aria-hidden="true" /></button>
      <span>{text("Page", "Página")} {page} / {pages}</span>
      <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label={text("Next page", "Página siguiente")}><ChevronRight size={20} aria-hidden="true" /></button>
      <small>{text("Pinch or scroll to zoom · drag to move · double-tap a detail", "Pellizca o desplaza para acercar · arrastra para mover · doble toque en un detalle")}</small>
    </footer>
  </div>;
}
