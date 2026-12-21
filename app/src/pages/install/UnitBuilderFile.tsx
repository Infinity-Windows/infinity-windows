import { useRef, useState, type ReactNode, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Upload } from "lucide-react";
import { formatApiError } from "../../lib/errors";
import { existingPlanFile } from "../../lib/install/unitImportMap";
import { downloadPlanset, listPlansets, plansetIsViewable } from "../../lib/install/api";
import type { Planset } from "../../lib/install/types";
import { drawingName } from "./drawingName";

// Uploads are stored as "<timestamp>-<name>"; the person knows the name.
const plansetName = (planset: Planset) => (planset.storage_path.split("/").pop() ?? planset.storage_path).replace(/^\d{10,}-/, "");

/**
 * The PDFs already on this job (its Plansets, uploaded by hand or pulled from
 * Monday), offered as the import's source so nobody has to find and download
 * a file the job already holds (Matt, 2026-12-01). Choosing one hands the
 * import the same bytes a chosen file would; nothing about the planset changes.
 */
function JobPlanFiles({ projectId, disabled, title, onPick }: { projectId: string; disabled?: boolean; title: string; onPick: (file: File) => void }) {
  const active = useRef<HTMLDivElement>(null);
  const plansets = useQuery({ queryKey: ["plansets", projectId], queryFn: () => listPlansets(projectId) });
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const files = (plansets.data ?? []).filter(plansetIsViewable);
  if (!files.length) return null;
  const pick = async (planset: Planset) => {
    setOpening(planset.id);
    setError("");
    try {
      const file = existingPlanFile(planset, plansetName(planset), await downloadPlanset(planset));
      if (active.current?.isConnected) onPick(file);
    } catch (problem) {
      setError(formatApiError(problem));
    } finally {
      setOpening("");
    }
  };
  return <div ref={active} className="ub-file-job">
    <small>{title}</small>
    <ul>{files.map(planset => <li key={planset.id}>
      <button type="button" disabled={disabled || !!opening} onClick={() => void pick(planset)}>
        <FileText size={16} aria-hidden="true"/>
        <span title={plansetName(planset)}>{drawingName(plansetName(planset))}</span>
        <small>{opening === planset.id ? "Opening…" : `${planset.kind === "specs" ? "Specs" : "Building plan"}${planset.page_count ? ` · ${planset.page_count} pages` : ""}`}</small>
      </button>
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
  </div>;
}

/**
 * One source drawing in the Unit Builder: an empty drop target until a PDF is
 * chosen, then a compact row saying what was read from it. The input stays
 * mounted in both states so the caller's ref can clear it on Start over.
 */
export function UnitBuilderFile({ label, hint, file, name, status, disabled, inputRef, projectId, onPick, onMany, onAdd, onRemove }: {
  label: string;
  hint: string;
  file: File | null;
  /** What to call the source when it is more than the one file. */
  name?: string;
  status?: ReactNode;
  disabled?: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Offer this job's uploaded plans as well as a file from the device. */
  projectId?: string;
  onPick: (file: File) => void;
  onMany?: (files: File[]) => void;
  /** Add a further file to the one chosen, where the source can be several. */
  onAdd?: (file: File) => void;
  onRemove?: () => void;
}) {
  return <div className="ub-file" data-loaded={!!file}
    onDragOver={event => { if (!disabled) event.preventDefault(); }}
    onDrop={event => {
      event.preventDefault();
      if (onMany && !disabled) {
        const files = Array.from(event.dataTransfer.files).filter(f=>/\.pdf$/i.test(f.name));
        if (files.length) onMany(files);
        return;
      }
      const dropped = event.dataTransfer.files?.[0];
      if (dropped && !disabled && /\.pdf$/i.test(dropped.name)) onPick(dropped);
    }}>
    <span className="ub-file-icon" aria-hidden="true">{file ? <FileText size={20}/> : <Upload size={20}/>}</span>
    <div className="ub-file-text">
      <strong title={file ? name || file.name : undefined}>{file ? drawingName(file.name) : label}</strong>
      <small>{file ? status : hint}</small>
    </div>
    <label className="ub-btn ub-file-pick" data-variant={file ? undefined : "primary"} aria-disabled={disabled || undefined}>
      {file ? "Replace" : "Choose PDF"}
      <input ref={inputRef} className="ub-visually-hidden" aria-label={label} type="file" multiple={!!onMany} disabled={disabled}
        accept="application/pdf,.pdf" onChange={event => {
          const next = event.target.files?.[0];
          if (next && onMany) onMany(Array.from(event.target.files!));
          else if (next) onPick(next);
        }}/>
    </label>
    {file && onRemove && <button type="button" data-variant="ghost" disabled={disabled} onClick={onRemove}>Remove</button>}
    {!file && projectId && <JobPlanFiles projectId={projectId} disabled={disabled} title="Or use a file already on this job" onPick={onPick} />}
    {file && onAdd && <details className="ub-file-more">
      <summary>Add another file</summary>
      <label className="ub-btn" aria-disabled={disabled || undefined}>Choose PDF
        <input className="ub-visually-hidden" aria-label={`Another ${label}`} type="file" disabled={disabled} accept="application/pdf,.pdf"
          onChange={event => { const next = event.target.files?.[0]; event.target.value = ""; if (next) onAdd(next); }}/>
      </label>
      {projectId && <JobPlanFiles projectId={projectId} disabled={disabled} title="Or add a file already on this job" onPick={onAdd} />}
    </details>}
  </div>;
}
