import { arcSpec } from "./curvedFrame";
import { cadStyle, type CadText, type CadUnitDraft } from "./cadUnitPreview";
import type { PlanSegment } from "./planOutline";

// Stroke-font item cells in supplier plots. Recognise the slashed # and
// separate its following glyphs by white space. Reject unfamiliar strokes.
function designation(lines:PlanSegment[], start:number, aspect:number) {
  const first=lines[start], size=first.y2-first.y1;
  const scale=size*aspect;
  const strokes:number[][]=[];
  for (const s of lines.slice(start+4,start+130)) {
    const pts=[(s.x1-first.x1)/scale,(s.y1-first.y1)/size,(s.x2-first.x1)/scale,(s.y2-first.y1)/size];
    if (Math.min(pts[0],pts[2])<.2 || Math.max(pts[1],pts[3])>.85 || Math.min(pts[1],pts[3])<-.1 || pts[0]>4) break;
    strokes.push(pts);
  }
  let right=-1;
  const groups:number[][][]=[];
  for (const stroke of strokes) {
    const [a,,b]=stroke;
    if(Math.min(a,b)>right+.058)groups.push([]);
    groups[groups.length-1].push(stroke);
    right=Math.max(right,a,b);
  }
  const token=groups.map(g=>{
    const [x,y,u,v]=g[0];
    switch(g.length) {
      case 16:return x>u && u-x<-.18 ? "5" : "0";
      case 3:return y>.6?"A":v>.4?"4":"1";
      case 13:return "2";
      case 14:return "3";
      case 22:return y>.19?"9":"6";
      case 2:return "7";
      case 28:return "8";
      default:return "?";
    }
  }).join("");
  return /^\d{1,4}[A-Z]?$/.test(token)?token:undefined;
}

// A PDF can emit the width, multiplication sign and height separately.
// Only combine neighbours on the same baseline inside one drawing cell.
export function roughOpening(region: CadText[]) {
  const values = new Set<string>();
  const parse = (text:string) => {
    const m=/^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)$/i.exec(text);
    if (m && +m[1]>0 && +m[2]>0) values.add(m[1]+"x"+m[2]);
  };
  for (const item of region) parse(item.text);
  for (const label of region.filter(r=>/^Rough Opening$/i.test(r.text))) {
    const height = label.runHeight;
    if (!height || !label.runWidth) continue;
    const row = region.filter(r=>r.y>label.y+height*.3 && r.y<label.y+height*1.8 &&
      r.x>label.x-label.runWidth!*.5 && r.x<label.x+label.runWidth!*1.15 &&
      r.runHeight && Math.abs(r.runHeight-height)<height*.2 && /^[\d.x×\s]+$/i.test(r.text))
      .sort((a,b)=>a.x-b.x);
    if (row.length<2 || row.some((r,i)=>{
      if (!i) return false;
      const prev=row[i-1];
      const gap=r.x-prev.x-(prev.runWidth??0);
      return Math.abs(r.y-row[0].y)>height*.12 || gap<-.002 || gap>label.runWidth!*.12;
    })) continue;
    parse(row.map(r=>r.text).join(" "));
  }
  if (values.size!==1) return;
  const [width,height]=[...values][0].split("x").map(Number);
  return {width,height};
}

export function scheduleDrafts(sheet:number, items:CadText[], lines:PlanSegment[], aspect:number):CadUnitDraft[] {
  // Require the supplier's table layout as well as rough-opening text.
  if(!items.some(t=>/Strata Windows & Doors/i.test(t.text)) || !items.some(t=>/^Rough Opening$/i.test(t.text)))return [];
  const cells=lines.flatMap((s,i)=>{
    const h=s.y2-s.y1;
    if (h<.003 || h>.01 || s.x2>=s.x1 || s.fill || i+4>=lines.length) return [];
    const [b,c,d]=lines.slice(i+1,i+4);
    if(Math.abs((b.y2-b.y1)/h-1)>.08 || b.x2>=b.x1 || Math.abs(b.y1-s.y1)>.05*h ||
       c.y1!==c.y2 || d.y1!==d.y2 || Math.abs((c.y1-s.y1)/h-.4)>.06 || Math.abs((d.y1-s.y1)/h-.6)>.06)return [];
    const x=s.x1,y=s.y1;
    if(Math.min(Math.abs(x-.173),Math.abs(x-.599))>.018 || Math.min(Math.abs(y-.384),Math.abs(y-.755))>.02)return [];
    return [{x,y,itemNumber:designation(lines,i,aspect)}];
  });
  return cells.flatMap(cell=>{
    const row=cells.filter(c=>Math.abs(c.y-cell.y)<.02);
    const left = cell.x < .5 ? .081 : .508, right = row.length === 1 || cell.x > .5 ? .934 : .508;
    const top = cell.y < .5 ? .073 : .444, bottom = cell.y < .5 ? .444 : .817;
    const region=items.filter(t=>t.x>=left && t.x<right && t.y>=top && t.y<bottom);
    if(!region.some(r=>/^Rough Opening$/i.test(r.text)))return [];
    const rough=roughOpening(region);
    const dims=region.flatMap(t=>{const m=/^(\d{2,5})\s*\(/.exec(t.text);return m?[{...t,mm:+m[1]}]:[]});
    const dimensions=[...new Set(dims.map(d=>d.mm))];
    // Use rough openings to select actual frame callouts, never as frame sizes.
    const actual=(inches:number)=>{
      const found=dimensions.filter(mm=>inches*25.4-mm>=-1 && inches*25.4-mm<=20);
      return found.length===1?found[0]:null;
    };
    const widthMm=rough?actual(rough.width):null,heightMm=rough?actual(rough.height):null;
    const body = region.filter(t => t.y < cell.y - .02);
    const door=region.some(t=>/door track|lock interior|handle \(black\)|folding door/i.test(t.text));
    const fixed=body.some(t=>/^(F|Fixed)$|Window|Butt Glaze/i.test(t.text));
    const kind=door?"door":fixed?"window":"";
    const curved=region.some(t=>/^R\d{3,}/.test(t.text));
    const arc = curved ? arcSpec(region.map(t=>t.text)) : undefined;
    const label=cell.itemNumber?"#"+cell.itemNumber:"Item "+sheet+"."+cells.indexOf(cell);
    const drawnSpan = arc?.arcMm ?? widthMm;
    const parts=dims.filter(d=>drawnSpan && d.mm<drawnSpan && (arc || d.y<Math.max(...dims.filter(n=>n.mm===drawnSpan).map(n=>n.y))));
    const chains=parts.filter((d,i)=>parts.findIndex(t=>Math.abs(d.y-t.y)<.004)===i)
      .map(d=>parts.filter(p=>Math.abs(d.y-p.y)<.004).sort((a,b)=>a.x-b.x))
      .filter(chain=>chain.length>1 && drawnSpan && Math.abs(chain.reduce((s,t)=>s+t.mm,0)-drawnSpan)<=2);
    const acrossMm=chains.length===1?chains[0].slice(1).map((_,i)=>chains[0].slice(0,i+1).reduce((s,t)=>s+t.mm,0)):undefined;
    const style = cadStyle(region);
    // A designation in the footer can itself be F. Count only panel labels
    // inside the drawing and require an agreeing chain for multi-panel units.
    const fixedCount = body.filter(t => /^(F|Fixed)$/i.test(t.text)).length;
    const operations = [
      ["Casement", /casement glass window/i], ["Awning", /awning glass window/i],
      ["Folding door", /folding door/i], ["Sliding door", /sliding door/i], ["French door", /french door/i],
    ] as const;
    const found = operations.filter(([, pattern]) => body.some(t => pattern.test(t.text)));
    let configuration = style.configuration;
    if (!configuration && found.length === 1) {
      configuration = found[0][0] + (fixedCount ? " with fixed glazing" : "");
    } else if (!configuration && !found.length && kind === "window" && fixedCount && !curved) {
      if (fixedCount === 1 && widthMm && heightMm && dimensions.every(mm => mm === widthMm || mm === heightMm))
        configuration = "Fixed";
      if (fixedCount > 1 && acrossMm?.length === fixedCount - 1)
        configuration = fixedCount === 2 ? "Two fixed panels" : fixedCount + " fixed panels";
    }
    const room=region.find(t=>/^courtyard$/i.test(t.text))?.text;
    return [{sheet,label,room,key:sheet+":"+cell.x+":"+cell.y,kind,itemNumber:cell.itemNumber,numberedTable:true,
      curved, arc, widthMm:curved ? arc?.chordMm ?? null : widthMm,heightMm,dimensions,quantity:null,material:style.material,configuration,
      ...(rough?{roughWidthIn:rough.width}:{}),...(acrossMm?{divisions:{acrossMm}}:{}),crop:{left,top,right,bottom}} as CadUnitDraft];
  });
}
