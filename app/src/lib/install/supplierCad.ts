import { cadStyle, type CadText, type CadUnitDraft } from "./cadUnitPreview";

// Read explicit frame measurements only. A bare number needs a unit cue.
function measurement(text: string) {
  const m = text.match(/^(\d+(?:\.\d+)?)(?:[ -](\d+)\/(\d+))?$/);
  return m ? Number(m[1]) + (m[2] ? Number(m[2])/Number(m[3]) : 0) : NaN;
}
export function frameSize(text: string, imperial=false) {
  const m = /^(\d+(?:\.\d+)?(?:[ -]\d+\/\d+)?)\s*("|″|in|mm)?\s*(W)?\s*[x×]\s*(\d+(?:\.\d+)?(?:[ -]\d+\/\d+)?)\s*("|″|in|mm)?\s*H?$/i.exec(text.trim());
  if (!m) return;
  const metric = /mm/i.test(text);
  if (metric && /["″]|in/i.test(text)) return;
  if (!metric && !m[2] && !m[5] && !(m[3] && (imperial || text.includes("/")))) return;
  const factor = metric ? 1 : 25.4;
  const width = measurement(m[1])*factor, height = measurement(m[4])*factor;
  if ([width,height].every(n=>n>=100 && n<=30000)) return { width, height };
}

export function productBlocks(sheet:number, items:CadText[]): CadUnitDraft[] {
  const imperial = items.some(i=>/\d+\/\d+\s*[WH]\b/i.test(i.text)) && !items.some(i=>/\bmm\b/i.test(i.text));
  const heads = items.flatMap(i=>{
    const m = /^(?:unit|item|position|mark|product)\s*(?:no\.?|number)?\s*[:#]\s*([A-Z0-9-]{1,16})$/i.exec(i.text.replace(/-\s*#\s*(?=\d)/g,"-"));
    return m && /\d/.test(m[1]) ? [{y:i.y,number:m[1].toUpperCase()}] : [];
  }).sort((a,b)=>a.y-b.y);
  return heads.flatMap((head,index)=>{
    const bottom = heads[index+1]?.y ?? 1;
    if (bottom-head.y < .04 || (index && head.y-heads[index-1].y < .04)) return [];
    const block = items.filter(i=>i.y>=head.y-.006 && i.y<bottom-.006);
    const value = (field:RegExp) => {
      const label = block.filter(i=>field.test(i.text)).sort((a,b)=>a.y-b.y)[0];
      if (!label) return "";
      const inline = label.text.replace(field,"").trim();
      return inline || block.filter(i=>Math.abs(i.y-label.y)<.004 && i.x>label.x)
        .sort((a,b)=>a.x-b.x)[0]?.text || "";
    };
    const frame = value(/^(?:frame|unit|overall frame)\s*(?:dimensions?|size)\s*:\s*/i);
    if (!frame) return [];
    const size = frameSize(frame,imperial);
    const system = value(/^(?:system type|product type|unit type)\s*:\s*/i) || value(/^type\s*:\s*/i);
    const kind = /\b(window|fixed light|casement)\b/i.test(system) ? "window" :
      /\b(door|lift\s*(?:&|and)\s*slide)\b/i.test(system) ? "door" : "";
    const style = cadStyle(block);
    const operation = value(/^type\s*:\s*/i);
    const qty = Number(value(/^(?:qty|quantity)\s*:\s*/i));
    const rough = frameSize(value(/^rough opening\s*:\s*/i),imperial);
    return [{
      key:"product-"+sheet+"-"+index, sheet, label:"#"+head.number, itemNumber:head.number, numberedTable:true,
      kind, quantity:Number.isInteger(qty)&&qty>0&&qty<1000?qty:null,
      configuration:value(/^(?:configuration|operation)\s*:\s*/i) || (operation && operation !== system ? operation :
        /^(?:window|door)$/i.test(system) ? "" : system),
      material:style.material || value(/^(?:frame )?material\s*:\s*/i),
      widthMm:size?Math.round(size.width):null, heightMm:size?Math.round(size.height):null,
      roughWidthIn:rough?rough.width/25.4:undefined,
      dimensions:[], crop:{left:0,right:1,top:Math.max(0,head.y-.025),bottom:Math.min(1,bottom-.006)}
    } satisfies CadUnitDraft];
  });
}

// A whole family of prefixed plan marks may refer to a supplier's local numbers.
// Require a unique document, a matching name token and complete quantity evidence.
export function supplierMarks(drafts:readonly CadUnitDraft[], marks:string[]) {
  const groups = new Map<string, CadUnitDraft[]>();
  for (const d of drafts) {
    if (!d.sourceName || !d.numberedTable || !d.itemNumber) continue;
    const group = groups.get(d.sourceName) ?? [];
    group.push(d);
    groups.set(d.sourceName,group);
  }
  const counts = new Map<string,number>();
  for (const raw of marks) {
    const mark = raw.trim().toUpperCase().replace(/^#/,"");
    counts.set(mark,(counts.get(mark)??0)+1);
  }
  const aliases = new Map<string,string>();
  const prefixes = new Set([...counts.keys()].flatMap(m=>/^([A-Z]{1,6})-\d+[A-Z]?$/.exec(m)?.[1]??[]));
  for (const prefix of prefixes) {
    const family = [...counts.keys()].filter(m=>m.startsWith(prefix+"-"));
    if (family.length<2 || drafts.some(d=>d.itemNumber && family.includes(d.itemNumber))) continue;
    const candidates = [...groups].filter(([name,rows])=>
      name.replace(/\.pdf$/i,"").toUpperCase().split(/[^A-Z0-9]+/).some(word=>word.startsWith(prefix)) &&
      rows.length===family.length && new Set(rows.map(d=>d.itemNumber)).size===rows.length &&
      rows.every(d=>d.quantity && counts.get(prefix+"-"+d.itemNumber)===d.quantity));
    if (candidates.length!==1) continue;
    for (const d of candidates[0][1]) {
      if (aliases.has(d.key)) aliases.set(d.key,"");
      else aliases.set(d.key,prefix+"-"+d.itemNumber);
    }
  }
  return drafts.map(d=>aliases.get(d.key)?{...d,itemNumber:aliases.get(d.key),label:aliases.get(d.key)!}:d);
}
