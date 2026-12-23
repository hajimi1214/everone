# 借位 / Borrowspace

An EVERONE work about the small, reversible arrangements that decide who can pass. Commonshade remains available unchanged; this is a separate instrument at `public/borrowspace/index.html`.

The interaction is not another floor-plan renderer: when no route is found, search combinations of movable objects and return a minimum-cardinality intervention witness on the same graph. Two successive blocked openings demonstrate why removing either obstacle alone may achieve nothing. A person can drag objects instead, compare the proposed removal with the untouched arrangement, undo it, and carry away an SVG or local project file. Usefulness to actual occupants is not yet validated.

## Geometry and evidence

Metres, x right/east and y down; center-anchored axis-aligned rectangles. A moving person/device is represented only by a **disc**, whose diameter is a manually chosen geometric envelope, not a wheelchair standard. No rotation, door swing, slopes, surfaces, passing, human behavior, real measurements or building-code assessment.

`engine.mjs` exports `validateScene(scene)`, `analyzeSpace(scene,{diameter,cellSize})`, `segmentRectangleDistance(start,end,object)` and `pathClearance(scene,path,{removedIds})`. The DOM-free engine validates the complete scene, constructs a finite eight-neighbor lattice with unsnapped endpoint connectors and checks the swept disc on every segment. A returned positive route is a geometric witness; failure is **no route found on this graph**, not continuous-space impossibility. Removal count is exhaustive/optimal only among movable-object subsets on this graph. Route length is not a continuous shortest-path claim.

Scene: `{schemaVersion:1,title,room:{width,height},start:{x,y},goal:{x,y},objects:[{id,label,x,y,width,height,movable}]}`. Bounds: rooms 2–20 m per axis, 14 rectangles maximum / eight movable, 45,000 lattice nodes maximum. Diameter 0.3–1.8 m. Default lattice 0.1 m.

Analysis result: `{status:'open'|'repairable'|'unresolved',diameter,cellSize,original:{found,path,length,clearance},proposal:{found,path,length,clearance,removedIds},minimalRemovalCount,subsetsEvaluated,nodeCount,explanation,limitations}`. `clearance` is the minimum **radius** from the route centerline to all retained geometry/boundaries. Proposal removes objects from this room; it does not decide a new storage location.

## Keep movable objects in the room

`rearrange.mjs` exports `rearrangeSpace(scene,{diameter,cellSize,placementStep,analysis})` and `translationIsClear(scene,id,path)`. The search takes the minimum-removal set and its independently checked human-route witness from `analyzeSpace`, then considers sequential, non-rotating rectangular translations to in-room positions that leave that route clear. Every mover sweep is checked against current obstacles and room edges. A returned arrangement is a finite-grid witness, not a globally shortest plan. Overlapping initial objects are unsupported; at most three selected objects, a 12-state beam, and a bounded placement grid are explored. `not-found` means this bounded search returned no arrangement, not that the room has no possible arrangement. It does not simulate a person reaching, lifting, turning, carrying, or storing furniture, simultaneous moves, human clearance while moving furniture, or any real-world access/safety standard. The UI keeps the proposal detached until explicit reversible application.

## Input-edge uncertainty

robustness.mjs exports analyzeEdgeUncertainty(scene,{diameter,cellSize,edgeTolerance,analysis}). It treats every room-edge and axis-aligned object-edge coordinate as independently uncertain by up to edgeTolerance in any direction, clips the conservative obstacle envelope to the guaranteed inward-shrunk room, and reruns the finite-grid route/removal search. The circle size and chosen start/goal points stay exact. This is a deterministic worst-case geometric envelope, not a probability or an estimate of real measuring habits. A positive route still depends on the finite graph; no route found on that graph is not proof of continuous-space failure. It does not assess accessibility, safety or engineering.

## Local use

`npm start`, then `/borrowspace/index.html`. No accounts, uploads, analytics, external runtime assets or paid API. Analysis runs in a cancellable module worker. The scene lives in tab memory, with undo. Import validates the whole new project before replacing the current one; export creates a separate file. Project envelope: `{format:'everone-borrowspace',version:1,diameter,scene}`. The optional service worker caches only this work's program files, not user plans.
