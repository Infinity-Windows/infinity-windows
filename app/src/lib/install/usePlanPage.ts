import { useEffect, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { downloadPlanset } from "./api";
import { formatApiError } from "./errors";
import { loadPdfTask, renderPageCanvas } from "./pdf";
import type { Planset } from "./types";

/** One page of a job's planset as an image, sharp enough to zoom into. */
export function usePlanPage(planset: Planset, page: number) {
  const [doc, setDoc] = useState<{ id: string; pdf: PDFDocumentProxy }>();
  const [image, setImage] = useState<{ key: string; src: string }>();
  const [error, setError] = useState("");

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

  return { src: image?.key === key ? image.src : undefined, error, pages: pdf?.numPages ?? planset.page_count ?? 1 };
}
