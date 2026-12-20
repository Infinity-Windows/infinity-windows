import type { PDFDocumentProxy } from "pdfjs-dist";
import type { CadUnitDraft } from "./cadUnitPreview";
import { readDrafts } from "./readCad";
import { cleanSheet } from "../../../../supabase/functions/_shared/cadReviewPrompt.mts";

type Source = { name:string; url:string; pdf:PDFDocumentProxy };
type Discover = (pdf:PDFDocumentProxy,sheet:number)=>Promise<Record<string,unknown>|null>;

// Keep originals intact, including signed PDFs. Only the preview page index is shared.
export async function readCadPack(sources:Source[], discover:Discover, cancelled:()=>boolean) {
  const pages: { source:Source; local:number }[] = [];
  const drafts:CadUnitDraft[] = [], failed:number[] = [], warnings:string[] = [];
  let remaining=12;
  for (const [index,source] of sources.entries()) {
    const offset=pages.length;
    for(let local=1;local<=source.pdf.numPages;local++) pages.push({source,local});
    const read=await readDrafts(source.pdf);
    if (cancelled()) return;
    failed.push(...read.failed.map(n=>n+offset));
    const rows=[...read.drafts];
    // Room-only cells can crop the prefix off the item number. Read the
    // shared sheet once so that the NO column and title remain visible.
    const grouped = [...new Set(rows.map(row=>row.sheet))].filter(sheet=>{
      const cells=rows.filter(row=>row.sheet===sheet);
      return cells.length>1 && cells.every(row=>row.room && row.label===row.room && !row.itemNumber && !row.kind);
    });
    for (const sheet of [...read.unknown,...grouped]) {
      if (cancelled()) return;
      if (remaining<=0) { warnings.push(source.name+" · Sheet "+sheet+" needs review (AI page limit)."); continue; }
      remaining--;
      try {
        const answer=await discover(source.pdf,sheet);
        if (!answer || answer.error) throw Error();
        const discovered=cleanSheet(answer).rows;
        if (grouped.includes(sheet)) {
          const cells=rows.filter(row=>row.sheet===sheet);
          // Fall back to the individual cells on a partial or ambiguous result.
          if (discovered.length!==cells.length) continue;
          for (const cell of cells) rows.splice(rows.indexOf(cell),1);
        }
        if (!discovered.length) warnings.push(source.name+" · No confirmed products on sheet "+sheet+". Check the original.");
        for (const d of discovered) {
          rows.push({sheet,key:"read-"+sheet+"-"+d.itemNumber, label:"#"+d.itemNumber,
            itemNumber:d.itemNumber, kind:d.kind, configuration:d.configuration??"", material:d.material??"",
            quantity:d.quantity, widthMm:d.widthMm,heightMm:d.heightMm, numberedTable:true, discovered:true,
            dimensions:[],crop:{left:0,right:1,top:0,bottom:1}});
        }
      } catch { warnings.push(source.name+" · Sheet "+sheet+" could not be reviewed."); }
    }
    if (!rows.length) warnings.push(source.name+" · No usable definitions. Check the document or enter units manually.");
    drafts.push(...rows.map(d=>({...d, sourceName:source.name,sourceSheet:d.sheet,
      sheet:d.sheet+offset,key:index+":"+d.key})));
  }
  const sourceUrl=(sheet:number)=>{
    const page=pages[sheet-1];
    return page.source.url+"#page="+page.local;
  };
  // Existing drawing viewers request pages by number through pdf.js.
  const pdf = sources.length===1 ? sources[0].pdf : new Proxy(sources[0].pdf,{
    get(target,prop) {
      if(prop==="numPages") return pages.length;
      if(prop==="getPage") return (n:number)=>pages[n-1].source.pdf.getPage(pages[n-1].local);
      return Reflect.get(target,prop,target);
    }
  });
  return {pdf,sourceUrl,drafts,failed,warnings};
}
