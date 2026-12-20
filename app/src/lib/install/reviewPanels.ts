import type { CadUnitDraft } from "./cadUnitPreview";

type Proposal = { widthMm?:number|null; heightMm?:number|null; panelWidthsMm?:unknown; panelHeightsMm?:unknown; cornerLegsMm?:unknown };

// Arc lengths cannot be used as straight spans. A proposed frame must also
// agree with the supplier cell and its printed dimension strings.
export function reviewSize(draft: CadUnitDraft, answer: Proposal & { itemNumber?: string | null }) {
  if (draft.numberedTable) {
    if (draft.curved) return { note: "Curved frame. Check arc, radius and chord before placement." };
    if (answer.itemNumber && draft.itemNumber && String(answer.itemNumber).replace(/^#/, "") !== draft.itemNumber)
      return { note: "Item number conflict. Check the drawing." };
    if (draft.roughWidthIn && answer.widthMm && Math.abs(draft.roughWidthIn * 25.4 - answer.widthMm) > 25.4)
      return { note: "Frame width conflicts with the rough opening. Check the drawing.",
        conflictingSize: answer.heightMm && draft.dimensions.includes(answer.heightMm) && draft.dimensions.includes(answer.widthMm) &&
          Array.isArray(answer.panelWidthsMm) && answer.panelWidthsMm.length>1 &&
          answer.panelWidthsMm.every(n=>Number.isInteger(n) && n>0 && draft.dimensions.includes(n)) &&
          answer.panelWidthsMm.reduce((s,n)=>s+n,0)===answer.widthMm
          ? {widthMm:answer.widthMm,heightMm:answer.heightMm} : undefined };
    if ([answer.widthMm, answer.heightMm].some(mm => mm && !draft.dimensions.includes(mm)))
      return { note: "Proposed size missing from dimension text. Check the drawing." };
  }
  if ((draft.widthMm && answer.widthMm && draft.widthMm !== answer.widthMm) ||
      (draft.heightMm && answer.heightMm && draft.heightMm !== answer.heightMm))
    return { note: "Size conflict. Retained measured dimensions." };
  return { note: "", patch: {
    ...(!draft.widthMm && answer.widthMm && answer.widthMm > 0 ? { widthMm: answer.widthMm } : {}),
    ...(!draft.heightMm && answer.heightMm && answer.heightMm > 0 ? { heightMm: answer.heightMm } : {}),
  } };
}

// Cross-check even local CLI outputs. A plausible sum alone is insufficient.
export function reviewPanels(draft:CadUnitDraft, answer:Proposal) {
  const chain=(parts:unknown,total:number|null|undefined) => {
    if(!Array.isArray(parts)||parts.length<2||parts.length>16||!total||
       !parts.every(n=>Number.isInteger(n)&&n>0&&draft.dimensions.includes(n))||
       Math.abs(parts.reduce((s,n)=>s+n,0)-total)>2) return;
    let at=0;
    return parts.slice(0,-1).map(n=>at+=n);
  };
  const width=draft.widthMm??answer.widthMm,height=draft.heightMm??answer.heightMm;
  if((draft.widthMm && answer.widthMm && draft.widthMm!==answer.widthMm)||
     (draft.heightMm && answer.heightMm && draft.heightMm!==answer.heightMm))
    return {note:"Size conflict. Retained measured dimensions."};
  if(draft.cornerDeg || answer.cornerLegsMm) {
    const legs=answer.cornerLegsMm;
    return {note:Array.isArray(legs)&&legs.length===2&&chain(legs,width)
      ? "Check corner orientation against plan · "+legs.join(" + ")+" mm"
      : "Check both corner legs on plan."};
  }
  if (draft.divisions || draft.lean || draft.kind!=="window") return {note:""};
  const acrossMm=chain(answer.panelWidthsMm,width),upMm=chain(answer.panelHeightsMm,height);
  if(!acrossMm&&!upMm) return {note:""};
  return {divisions:{...(acrossMm?{acrossMm}:{}),...(upMm?{upMm}:{})},note:"Check suggested panel order against the outside view."};
}
