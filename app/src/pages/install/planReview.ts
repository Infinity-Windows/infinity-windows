import type { PDFDocumentProxy } from "pdfjs-dist";
import { renderPageCanvas } from "../../lib/install/pdf";
import { askCadAi } from "./aiCadReview";
import { planAnswer } from "../../../../supabase/functions/_shared/planReview.mts";

type Guides = Map<number,unknown[]>;
const jobs = new WeakMap<PDFDocumentProxy, Map<string,Promise<Guides>>>();

// One bounded packet for a plan. A missing response never blocks the local trace.
export function reviewPlan(pdf:PDFDocumentProxy, projectId:string, pages:number[]) {
  const sheets = pdf.numPages<=4 ? Array.from({length:pdf.numPages},(_,i)=>i+1)
    : [...new Set(pages)].sort((a,b)=>a-b).slice(0,4);
  if (!projectId || !pages.length) return Promise.resolve(new Map<number,unknown[]>());
  const key=JSON.stringify([projectId,sheets]);
  const pending=jobs.get(pdf) ?? new Map<string,Promise<Guides>>();
  jobs.set(pdf,pending);
  const work=pending.get(key);
  if(work)return work;
  const run=loadPlan(pdf,projectId,sheets).catch(()=>new Map<number,unknown[]>());
  pending.set(key,run);
  return run;
}

async function loadPlan(pdf:PDFDocumentProxy, projectId:string, sheets:number[]) {
  // Rendered JPEGs can differ between browsers. Key the saved coordinates
  // on the original document and exact sheet order, before rasterization.
  const bytes=await pdf.getData();
  const hash=await crypto.subtle.digest("SHA-256",bytes as Uint8Array<ArrayBuffer>);
  const key="forge:plan-v1:"+projectId+":"+sheets.join(",")+":"+Array.from(new Uint8Array(hash)).join(".");
  const map=(floors:ReturnType<typeof planAnswer>)=>new Map<number,unknown[]>(floors.map(f=>[sheets[f.page-1],[f.perimeter]]));
  try {
    const cached=planAnswer(JSON.parse(localStorage.getItem(key)??"null"),sheets.length);
    if(cached.length)return map(cached);
  } catch { /* storage disabled */ }
  const images:string[]=[];
  for(const sheet of sheets){
    // Retry only local rasterization at lower resolution on memory-limited phones.
    const canvas=await renderPageCanvas(pdf,sheet,1800).catch(()=>renderPageCanvas(pdf,sheet,1200));
    try {
      let image=canvas.toDataURL("image/jpeg",.82);
      if(image.length>2_000_000)image=canvas.toDataURL("image/jpeg",.6);
      if(image.length>2_000_000 || !image.startsWith("data:image/jpeg;base64,"))return new Map<number,unknown[]>();
      images.push(image);
    } finally { canvas.width=canvas.height=0; }
  }
  // Persist only the validated coordinates, never PDFs, prompts or credentials.
  const answer=await askCadAi({task:"footprint",projectId,images});
  const floors=planAnswer(answer,sheets.length);
  if(floors.length)try {localStorage.setItem(key,JSON.stringify({floors}));} catch { /* memory only */ }
  return map(floors);
}
