import { expect,it } from "vitest";
import { cleanCross, crossRequest, CROSS_INSTRUCTIONS, visionRequest } from "../../../../supabase/functions/_shared/cadReviewPrompt.mts";
import { comparisonAxes, checkedAxis, sizeConflict } from "./crossDrawing";

const images=["YQ==","Yg==","Yw==","ZA=="].map(x=>"data:image/png;base64,"+x);
const [planCrop,overview,drawing,elevation]=images;
const input={planCrop,overview,drawing,elevation,mark:"B-8",pin:[500,500],axes:[[250,500,750,500]]};
const response={shape:"straight",status:"supported",candidate:0,x1:250,y1:500,x2:750,y2:500,
  wall:"east",widthMm:1270,heightMm:null,left:100,right:300,top:80,bottom:400,reason:"both jambs visible"};
const request=crossRequest(input)!;

it("keeps hosted evidence ordered and excludes job, filename and arbitrary extra context",()=>{
  const req=crossRequest({...input,secret:"ignored",job:"ignored"})!;
  expect(req).toEqual(request);
  const payload=visionRequest(CROSS_INSTRUCTIONS,req.context,req.images);
  expect(payload.input[0].content.slice(1)).toEqual(images.map(image_url=>({type:"input_image",image_url,detail:"high"})));
  expect(req.context.axes[0]).toEqual({index:0,endpoints:input.axes[0]});
  expect(cleanCross(response,req)).toMatchObject({box:[100,80,300,400],endpoints:input.axes[0],candidate:0});
});
it("withholds invalid and unsupported suggestions",()=>{
  for(const body of [{drawing:"https://example.invalid"},{axes:Array(9).fill(input.axes[0])},{pin:[-1,30]},{overview:null},{mark:"bad mark"}]){
    expect(crossRequest({...input,...body})).toBeNull();
  }
  const noView=crossRequest({...input,elevation:undefined})!;
  expect(cleanCross(response,noView).box).toBeNull();
  expect(cleanCross({...response,candidate:4,left:500},request)).toMatchObject({candidate:null,box:null});
  expect(cleanCross({...response,status:"conflict"},request)).toMatchObject({box:null,endpoints:null,candidate:null});
  expect(cleanCross({...response,x2:2000},request).endpoints).toBeNull();
});
it("requires matching linework and both independent jambs even for a supported answer",()=>{
  const line=(x1:number,y1:number,x2:number,y2:number)=>({x1,y1,x2,y2,width:.6,fill:false,color:"#000000"});
  const lines=[line(.25,.48,.75,.48),line(.25,.52,.75,.52),line(.25,.48,.25,.52),line(.75,.48,.75,.52)];
  const page={width:100,height:100,scale:6,lines},crop={left:0,right:1,top:0,bottom:1};
  const axes=comparisonAxes(page,crop,{x:.5,y:.5},50);
  const note=cleanCross(response,request);
  expect(checkedAxis(page,crop,axes,note,50)?.jambErrorMm).toBeCloseTo(0);
  expect(checkedAxis({...page,lines:lines.slice(1,3)},crop,axes,note,50)).toBeUndefined();
  expect(checkedAxis(page,crop,axes,{...note,endpoints:[0,500,500,500]},50)).toBeUndefined();
  expect(checkedAxis(page,crop,axes,{...note,status:"conflict"},50)).toBeUndefined();
});

it("accepts either printed arc length or chord without accepting unrelated frame sizes",()=>{
  const dimensions={widthMm:950,heightMm:1600,arcMm:1180};
  expect(sizeConflict({widthMm:950},dimensions)).toBe(false);
  expect(sizeConflict({widthMm:1180},dimensions)).toBe(false);
  expect(sizeConflict({widthMm:1180,heightMm:1650},dimensions)).toBe(true);
  expect(sizeConflict({widthMm:1100},dimensions)).toBe(true);
});
