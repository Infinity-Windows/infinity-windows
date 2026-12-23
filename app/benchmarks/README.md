# Map geometry regression benchmark

Run from `app` with Forge's Node version and installed dependencies.

```powershell
npm test -- benchmarks/mapGeometry.test.ts
```

Six checks run without customer files. Five raycast through sample openings and solid jambs on constructed wall segments. One keeps three office assemblies off the exterior. Five PDF cases skip unless the private pack is configured.

## Before accepting a geometry change

Use the private **Geometry benchmark v2** folder outside Git. It contains one marked PDF and one JSON file per job. Richardson also has a second saved perimeter reply in `Richardson.alternate.json`. Point at the folder containing the nine files. A missing file or changed fingerprint fails the replay.

```powershell
$env:FORGE_GEOMETRY_PACK = (Resolve-Path "../../../../output/Forge-import-check/Geometry benchmark v2").Path
npm test -- benchmarks/mapGeometry.test.ts --maxWorkers=1 --disableConsoleIntercept
```

Require **11 passes with zero skips**. The five cases read the PDF lines, levels and elevations, validate the saved Astra perimeter replies, and run Forge's drawingGeometry, assembleModel and wallCut. The pack freezes the plan pins, unmatched anchors and selected CAD inputs from prior imports. Units use inches, pins use normalized sheet coordinates. No upload, database, live model call or supplier parsing occurs. A second assembly uses the delayed build’s mapGeometryPins with reversed matches and serialized units. It checks that unmatched sheet anchors survive and the floor output stays the same. Test actual delayed builds and save/reopen separately on dev.

| Job and PDF sheet | Area m² | Checked frames | Both ends within 100 mm | Checked elevations | Landmarks |
|---|---:|---:|---:|---:|---|
| Richardson 1 | 257.5 | 15 | 13 | 0 | Five 41A windows on one diagonal |
| Richardson 2 | 529.2 | 38 | 27 | 14 | Five 21s, courtyard 28–33, east and southwest |
| Dunes 1 | 326.9 | 6 | 3 | 0 | 15 and the opposing 18/19 diagonals |
| Dunes 2 | 448.5 | 13 | 12 | 4 | 14 pair on one slope, left elevation |
| Majestic 1 | 520.7 | 13 | 9 | 2 | Four 11s on the garage wall, front elevation |
| Mad Moose 1 | 772.8 | 1 | 0 | 0 | 104 × 80 ft shell, three interior assemblies |

Run both Richardson replies against the same inputs and thresholds. The alternate guide has a corner past the usual trace envelope. Before checking the PDF wall strokes, the lower floor retained only 9 of 13 close fits. The extra replay keeps that failure visible without calling an AI service.

The baseline is a regression alarm. Areas are previous traced areas with a 5% review band. Landmark positions are prior fits checked against sheet layout, with 50 mm drift allowed. Counts are per-sheet minimums. A checked frame passes Forge's 30 mm plan test. Horizontal fit requires both ends on one eligible wall with a 100 mm maximum offset, using a neutral sill and wall height. Arcs and courtyard members are excluded from that score. A checked elevation also needs a saved projection within 30 mm. These columns overlap and do not establish a percentage of correct installations.

For example, Dunes 19-1 can have a sound frame but miss the wall. Mad Moose has one checked interior frame and two estimates. Its nine extra first-sheet marks help locate walls without becoming units. Richardson includes a provisional mark 6. Review new or lost matches against the sheets, especially when one match displaces another. Inspect actual facing, sill, clipping and selection in Forge. Change a reference only with the drawing evidence and a recorded reason. Keep the pack and any customer screenshots out of Git.
