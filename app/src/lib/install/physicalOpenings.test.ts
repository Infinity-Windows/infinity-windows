import { expect,it } from "vitest";
import { detectOpenings, recoverOpenings } from "./physicalOpenings";
import { runOrigin, registerWall, verticalCenter } from "./namedFacades";

const line=(x:number,y:number,x2:number,y2:number)=>({
  x1:x/200,y1:y/100,x2:x2/200,y2:y2/100,width:.6,color:"#333333",fill:false,
});
function assembly(x:number) {
  return [40,44].flatMap(y=>[line(x,y,x+21,y),line(x+50,y,x+22,y)])
    .concat([line(x,40,x,44),line(x+50,40,x+50,44)]);
}
const page={width:200,height:100,scale:6,lines:assembly(20)};
const target={id:"one",widthIn:49.5,rough:50,x:.24,y:.28};

it("estimates a wider trimmed track only beside a checked frame, preserving CAD size",()=>{
  const lines=[40,44].flatMap(y=>[line(30,y,60,y),line(61,y,91,y),line(92,y,122,y)]);
  const panel={...target,widthIn:88,x:.38};
  const neighbor={x:.85,y:.42,angle:0,spanIn:80,jambErrorMm:5};
  expect(recoverOpenings({...page,lines},[panel],[]).size).toBe(0);
  const fit=recoverOpenings({...page,lines},[panel],[neighbor]).get("one");
  expect(fit).toMatchObject({suggested:true,spanIn:88});
  expect(fit?.jambErrorMm).toBeUndefined();
  expect(recoverOpenings({...page,lines},[panel,{...panel,id:"other"}],[neighbor]).size).toBe(0);
});

it("reads a split rail only when both jambs independently confirm the run",()=>{
  const lines=[line(20,40,34,40),line(34,40,56,40),line(56,40,70,40),
    ...[20,70].map(x=>({...line(x,40,x,45),width:1}))];
  expect(recoverOpenings({...page,lines},[target],[]).get("one")?.spanIn).toBeCloseTo(50);
  expect(recoverOpenings({...page,lines:lines.slice(0,-1)},[target],[]).size).toBe(0);
});

it("joins interrupted rails before matching, then checks the complete frame at both jambs",()=>{
  expect(detectOpenings(page).candidates.some(c=>c.parts===2 && c.depth===4)).toBe(true);
  const frame=recoverOpenings(page,[target],[]).get(target.id);
  expect(frame?.x).toBeCloseTo(.225);
  expect(frame?.jambErrorMm).toBeCloseTo(6.35);
  expect(recoverOpenings({...page,lines:page.lines.slice(0,-1)},[target],[]).size).toBe(0);
  expect(recoverOpenings(page,[{...target,widthIn:44}],[]).size).toBe(0);
  expect(recoverOpenings(page,[target],[frame!]).size).toBe(0);
});
it("keeps clones separate and leaves equal claims unresolved",()=>{
  const other={...target,id:"two"};
  expect(recoverOpenings(page,[target,other],[]).size).toBe(0);
  const pair={...page,lines:[...page.lines,...assembly(102)]};
  const recovered=recoverOpenings(pair,[{...other,x:.65},target],[]);
  expect(recovered.size).toBe(2);
  expect(recovered.get(other.id)?.x).toBeCloseTo(.635);
});
it("requires consistent wall direction, distinct references and printed scale",()=>{
  const pairs=[20,150,360].map((px,i)=>({id:String(i),tag:{x:500-px,y:80,mark:String(i)},px,py:90,
    angle:0,width:30,height:42,datum:120}));
  expect(registerWall(pairs.slice(1))?.origin).toBeCloseTo(500);
  expect(registerWall(pairs.slice(1).map(p=>({...p,angle:1})))).toBeUndefined();
  expect(registerWall(pairs.map(p=>({...p,tag:{...p.tag,mark:"X"}})))).toBeUndefined();
  expect(registerWall(pairs.map(p=>({...p,tag:{...p.tag,x:p.tag.x*1.1}})))).toBeUndefined();
});

it("resolves a symmetric combined label along a single regular opening run",()=>{
  const lines=[10,70,130].flatMap(x=>assembly(x));
  const group=["W","D","W"].map((mark,i)=>({...target,id:String(i),mark,x:(87+i*8)/200,y:.42}));
  const found=recoverOpenings({...page,lines},group,[]);
  expect(found.size).toBe(3);
  expect(found.get("1")?.x).toBeCloseTo(95/200);
  expect(recoverOpenings({...page,lines:lines.slice(6)},group,[]).size).toBe(0);
});
it("uses sustained paired sides for a displaced symbol and rejects a lone line",()=>{
  const gray=new Uint8Array(120*100).fill(255);
  const image={gray,width:120,height:100,density:1};
  const center=()=>verticalCenter(image,{x:60,y:68},50,20);
  for(let y=30;y<50;y++)gray[y*120+35]=0;
  expect(center()).toBeUndefined();
  for(let y=30;y<50;y++)gray[y*120+85]=0;
  expect(center()).toBe(40);
});

it("matches even assemblies on a rotated wall independently of input order",()=>{
  for (const angle of [Math.PI/2,.57,-.36]){
    const rotate=(x:number,y:number)=>({
      x:(200+Math.cos(angle)*(x-125)-Math.sin(angle)*(y-42))/400,
      y:(170+Math.sin(angle)*(x-125)+Math.cos(angle)*(y-42))/340,
    });
    const lines=[10,70,130,190].flatMap(x=>assembly(x)).map(l=>{
      const a=rotate(l.x1*200,l.y1*100),b=rotate(l.x2*200,l.y2*100);
      return {...l,x1:b.x,y1:b.y,x2:a.x,y2:a.y};
    });
    const group=["W","D","D","W"].map((mark,i)=>({...target,mark,id:String(i),...rotate(116+i*6,42)}));
    const geometry={...page,width:400,height:340,lines};
    const result=recoverOpenings(geometry,[group[2],group[0],group[3],group[1]],[]);
    expect(result.size).toBe(4);
    const positions=[...result.values()].map(o=>Math.hypot((o.x-.5)*400,(o.y-.5)*340));
    expect(positions.filter(v=>Math.abs(v-90)<.01)).toHaveLength(2);
    expect(recoverOpenings({...geometry,lines:lines.slice(6)},group,[]).size).toBe(0);
  }
});

it("uses held-out oblique peers, rejecting different walls, floors and ambiguous offsets",()=>{
  const axis={angle:0,origin:20};
  const row=[0,1,2,3].map(i=>({id:String(i),px:i*60,py:i*60,angle:Math.PI/4,
    width:36,height:50,datum:120,tag:{mark:"B",x:i*60+18,y:75}}));
  const first=row[0];
  first.tag.x+=10;
  expect(runOrigin(first,row,axis)).toBe(18);
  expect(runOrigin(first,row.slice(0,3),axis)).toBe(20);
  expect(runOrigin(first,[...row,row[1]],axis)).toBe(20);
  for(const mismatch of [{datum:230},{py:110},{width:41},{tag:{...row[1].tag,x:80}}]){
    expect(runOrigin(first,[{...row[1],...mismatch},...row.slice(2)],axis)).toBe(20);
  }
});
