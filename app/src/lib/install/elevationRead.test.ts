import { describe, expect, it } from "vitest";
import { readElevationView } from "./elevationFit";
import { elevationViews, feetOf, storeyHeightsFeet } from "./elevationRead";

// Two stacked views as Building 3's sheet prints them: title under each view,
// a level's height under its name.
const sheet = [
  { text: "LEVEL 1", x: .5, y: .525 }, { text: "100' - 0\"", x: .5, y: .533 },
  { text: "LEVEL 2", x: .5, y: .454 }, { text: "113' - 8 1/2\"", x: .5, y: .462 },
  { text: "TOP OF PARAPET", x: .12, y: .367 }, { text: "130' - 5 1/2\"", x: .12, y: .375 },
  { text: "BUILDING 3 ELEVATION - WEST", x: .14, y: .583 },
  { text: "LEVEL 1", x: .44, y: .887 }, { text: "100' - 0\"", x: .44, y: .895 },
  { text: "BUILDING 3 ELEVATION - SOUTH", x: .14, y: .945 },
];

describe("elevation sheet text", () => {
  it("sorts levels and marks into the view titled beneath them and reads storey heights", () => {
    expect(feetOf("113' - 8 1/2\"")).toBeCloseTo(113.708, 3);
    const views = elevationViews(3, sheet, [{ mark: "1", x: .2, y: .39 }, { mark: "3", x: .36, y: .54 }, { mark: "24", x: .17, y: .905 }]);
    expect(views.map(view => [view.name, view.marks.map(mark => mark.mark)])).toEqual([["West", ["1", "3"]], ["South", ["24"]]]);
    const heights = storeyHeightsFeet(views);
    expect(heights.get(1)).toBeCloseTo(13.708, 3);
    expect(heights.get(2)).toBeCloseTo(16.75, 3);
  });

  it("measures a view: slides it onto the plan's corners and finds a unit by its own size", () => {
    // A 40 ft face drawn 10 ft in from the sheet's edge at 1 ft per sheet foot,
    // level 1 at y 50, with one 6 by 4 ft window whose sill is 3 ft up.
    const pen = { fill: false, width: .6, color: "#000000" };
    const line = (x1: number, y1: number, x2: number, y2: number) => ({ x1: x1 / 100, y1: y1 / 100, x2: x2 / 100, y2: y2 / 100, ...pen });
    const reading = readElevationView({
      levels: [{ name: "LEVEL 1", feet: 100, y: .498 }, { name: "TOP OF PARAPET", feet: 114, y: .358 }],
      marks: [{ mark: "7", x: .31, y: .52 }],
      segments: [line(10, 50, 50, 50), line(10, 36, 10, 50), line(50, 36, 50, 50), line(10, 36, 50, 36), line(27, 43, 27, 47), line(33, 43, 33, 47)],
      crop: { left: 0, top: 0, right: 1, bottom: 1 }, sheetFt: { wide: 100, tall: 100 },
      cornersFt: [.4, 39.7], spanFt: 40,
      units: [{ id: "a", mark: "7", level: 1, alongFt: 21, wideFt: 6, tallFt: 4, onFloor: false }],
    });
    expect(reading?.shift).toBeCloseTo(10, 0);
    expect(reading?.spots).toEqual([{ id: "a", alongFt: expect.closeTo(30 - reading!.shift, 2), sillFt: expect.closeTo(3, 2) }]);
    expect(reading?.roofline.map(run => run[2])).toEqual([14]);
  });
});

it("bounds continuous raked jambs by the outer frame on the correct level", () => {
  const line = (x1:number,y1:number,x2:number,y2:number,fill=false) => ({
    x1:x1/100,y1:y1/100,x2:x2/100,y2:y2/100,fill,width:.6,color:fill?"#ffffff":"#000000",
  });
  const run = 8 * Math.tan(Math.PI/9);
  const lines = [line(10,60,50,60),line(10,32,10,60),line(50,32,50,60),line(10,32,50,32),
    line(25+run,36,25-run,52),line(31+run,36,31-run,52)];
  const box = [line(25,44,31+run,44,true),line(31+run,44,31+run,36,true),
    line(31+run,36,25,36,true),line(25,36,25,44,true)];
  const fit = (segments:typeof lines) => readElevationView({
    levels:[{name:"LEVEL 1",feet:100,y:.598},{name:"LEVEL 2",feet:114,y:.458}],
    marks:[{mark:"11",x:.30,y:.39}],segments,crop:{left:0,top:0,right:1,bottom:1},
    sheetFt:{wide:100,tall:100},cornersFt:[0,40],spanFt:40,
    units:[{id:"I",mark:"11",level:2,alongFt:20,wideFt:6,tallFt:8,onFloor:false,lean:[20,20]}],
  });
  expect(fit(lines)?.missed).toEqual(["I"]);
  expect(fit([...lines,...box])?.spots[0]?.sillFt).toBeCloseTo(2,1);
  expect(fit([...lines.slice(0,4),...box])?.spots).toEqual([]);
});
