import * as THREE from "three";

type Wall = { a: THREE.Vector2; b: THREE.Vector2; height: number };
type Cut = { left:number; right:number; bottom:number; top:number; depths:number[] };

// Use the wall's own horizontal coordinate, in metres. Never cut across
// a corner, through a neighbouring parallel wall, or from a label alone.
export function wallCut(walls:Wall[], center:THREE.Vector2, axis:THREE.Vector2,
  width:number, sill:number, height:number) {
  const candidates=walls.flatMap(({a,b,height:rise},i)=>{
    const along=b.clone().sub(a), span=along.length();
    along.normalize();
    if(Math.abs(along.cross(axis))>.1 || sill+height>rise || width<=.02)return [];
    const dir=axis.clone().multiplyScalar(Math.sign(along.dot(axis)));
    const ends=[-1,1].map(sign=>center.clone().sub(a).addScaledVector(dir,sign*width/2));
    const depths=ends.map(p=>along.cross(p));
    const score=Math.max(...depths.map(Math.abs));
    const left=along.dot(ends[0]),right=along.dot(ends[1]);
    if(score>.4 || left<.002 || right>span-.002)return [];
    return [{i,score,cut:{left,right,bottom:Math.max(.001,sill),top:Math.min(rise-.001,sill+height),depths}}];
  }).sort((a,b)=>a.score-b.score);
  if(!candidates.length || (candidates[1] && candidates[1].score-candidates[0].score<.1))return;
  return candidates[0];
}

export function cutWall({a,b,height}:Wall,base:number,cuts:Cut[]) {
  const span=a.distanceTo(b);
  const outline=new THREE.Shape([new THREE.Vector2(),new THREE.Vector2(span,0),
    new THREE.Vector2(span,height),new THREE.Vector2(0,height)]);
  const returns:number[]=[];
  for(const {left:l,right:r,bottom:y,top:t,depths:[dl,dr]} of cuts) {
    const corners=[[l,y,dl],[l,t,dl],[r,t,dr],[r,y,dr]];
    outline.holes.push(new THREE.Path(corners.map(([x,y])=>new THREE.Vector2(x,y))));
    // Return the wall into the opening up to the measured plane of the glass.
    for(let i=0;i<4;i++) {
      const [x1,y1,z1]=corners[i],[x2,y2,z2]=corners[(i+1)%4];
      returns.push(x1,y1,0,x2,y2,0,x2,y2,z2, x1,y1,0,x2,y2,z2,x1,y1,z1);
    }
  }
  const flat=new THREE.ShapeGeometry(outline);
  const vertices=flat.toNonIndexed();
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute("position",new THREE.Float32BufferAttribute(
    [...vertices.getAttribute("position").array,...returns],3));
  vertices.dispose();
  flat.dispose();
  geometry.rotateY(-Math.atan2(b.y-a.y,b.x-a.x)).translate(a.x,base,a.y);
  geometry.computeVertexNormals();
  return geometry;
}

export type WallPanel=Wall & { cuts:Cut[]; draw:(shape?:THREE.BufferGeometry)=>void };
