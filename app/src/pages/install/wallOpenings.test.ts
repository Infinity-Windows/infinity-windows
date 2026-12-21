import { expect, it } from "vitest";
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector2, Vector3 } from "three";
import { cutWall, wallCut } from "./wallOpenings";

const panel={a:new Vector2(0,0),b:new Vector2(5,0),height:3};
const along=new Vector2(1,0);
it("leaves a clear aperture through a solid wall, with intact sill, jambs and header",()=>{
  const {cut}=wallCut([panel],new Vector2(2,.15),along,2,.8,1.6)!;
  const mesh=new Mesh(cutWall(panel,3,[cut]),new MeshBasicMaterial({side:DoubleSide}));
  const hit=(x:number,y:number)=>new Raycaster(new Vector3(x,y,1),new Vector3(0,0,-1)).intersectObject(mesh).length;
  expect(hit(2,4.3)).toBe(0);
  for(const [x,y] of [[.9,4],[3.1,4],[2,3.6],[2,5.7]])expect(hit(x,y)).toBeGreaterThan(0);
});

it("refuses to cut at corners, through crossed walls or on ambiguous parallel runs",()=>{
  const other={...panel,a:new Vector2(0,.2),b:new Vector2(5,.2)};
  expect(wallCut([panel,other],new Vector2(2,.1),along,1,0,2)).toBeUndefined();
  expect(wallCut([panel],new Vector2(.1,0),along,1,0,2)).toBeUndefined();
  expect(wallCut([panel],new Vector2(2,0),new Vector2(0,1),1,0,2)).toBeUndefined();
  expect(wallCut([panel],new Vector2(2,1),along,1,0,2)).toBeUndefined();
});
