# Commonshade prototype contract

## Product experiment

Can someone with no GIS knowledge change a small public space and understand **who gains shade, at what time, and who is still left exposed**? The first instrument is a fictional courtyard, not a surveyed real site. All people counts and schedules are editable planning assumptions.

## Shared scene schema

```js
{
  schemaVersion: 1,
  id: 'courtyard',
  title: '一方小院',
  site: { latitude: 31.23, longitude: 121.47, utcOffset: 8, date: '2026-06-21' },
  bounds: { width: 48, depth: 34 },
  objects: [
    { id: 'building-1', kind: 'building', x: 6, z: 5, width: 10, depth: 8, height: 7, transmission: 0, added: false },
    { id: 'tree-1', kind: 'tree', x: 20, z: 18, width: 6, depth: 6, height: 5, transmission: 0.15, added: true }
  ],
  zones: [
    { id: 'rest', label: '老人休憩', color: '#dd8352', x: 29, z: 22, width: 10, depth: 7, people: 12, start: 13, end: 17 }
  ]
}
```

Objects and zones are axis-aligned, center-anchored rectangles in metres. Trees are elliptical, horizontal crown planes at `height` with `width`/`depth` diameters. Sails are horizontal rectangles. Buildings are opaque rectangular prisms from ground to height. Transmission is multiplicative through overlapping canopies. A tree represents an existing mature crown, not a prediction of sapling growth. `added: true` identifies interventions; the baseline omits them. Object footprints must fit inside bounds; overlapping canopy footprints are allowed. Occupied zones must not intersect a building footprint. IDs are unique across all objects and zones.

## Domain modules (engine agent owns public/engine/* and tests/engine.test.mjs)

- `solar.mjs`: `sunPosition(site, hour) -> { east, north, up, altitude, azimuth }`; angles degrees, azimuth clockwise from north, normalized vector. Date and local hour use explicit UTC offset. Below-horizon sun contributes no exposure.
- `geometry.mjs`: `transmissionAt(x, z, objects, sun) -> number [0,1]`; `shadowPolygon(object, sun) -> [{x,z}]` for display (empty below horizon). Return convex hull of ground and projected roof for buildings; projected ellipse polygon for trees; projected roof rectangle for sails.
- `analysis.mjs`: `analyzePlan(scene, options={includeAdded:true, stepMinutes:30, cellSize:2, grid:true})` -> result below. Integrate full day 06:00–20:00; only daylight and each zone's occupancy window count. Midpoint temporal samples, area-weighted spatial samples clipped to zone dimensions. Grid values are direct-sun equivalent hours for the full analysis window; `grid:false` can omit grid calculation.
- `analysis.mjs`: `comparePlans(scene, options) -> { baseline, proposal, avoidedPersonHours, improvementPercent }`.
- `analysis.mjs`: `optimizePlan(scene, {count:2, kind:'sail', objective:'total'|'fair'}) -> {objects, comparison, objective, explanation, evaluated}`. Replace previously added objects, preserve fixed ones; deterministic greedy candidate search. The returned `objects` contains fixed and new facilities. Count is a max 1–4 added facilities, not a monetary budget. Pick only positive-benefit placements; return actual count. Avoid buildings; clamp within bounds. `total` minimizes total person-hours in direct sun. `fair` compares sorted occupied-zone shade fractions lexicographically from worst to best (leximin), then shaded person-hours for ties. Both search and final comparison use 30-minute, 2-metre sampling; only candidate positions are coarse. State heuristic and candidate/grid limitations.

Analysis result:

```js
{
  grid: { cols, rows, cellSize, values: [] },
  zones: [{ id, exposureHours, shadeHours, shadeFraction, personHours, scheduledHours }],
  totalPersonHours,
  totalOccupiedPersonHours,
  protection,
  daylightHours,
  stepMinutes,
  cellSize
}
```

`protection` is 1 - total direct-sun person-hours / occupied daylight person-hours (0 when denominator is 0). Tree translucency produces equivalent exposure hours; this is not binary shade or solar energy. `scheduledHours` is occupied daylight hours. Improvements are relative to baseline direct-sun person-hours, 0 if baseline is 0.

`public/distribution.mjs`: `summarizeDistribution(scene, comparison)` pairs baseline and proposal zone results by ID, returns per-zone shade-fraction changes and direct-sun person-hour changes, and identifies the least-protected and unchanged-or-worse active groups. A group is active only when its assumed people count and modeled daylight occupancy are both positive. It reports area-average direct-sun hours per person; these are planning summaries, not individual trajectories. The score cards and static report use the same derived values; there is no new solar calculation.

`public/engine/resolution.mjs`: `compareResolutions(scene,{minimumShadeFraction})` validates the whole project before computing the same fixed layout at 2, 1 and 0.5 metre spatial sample sizes, each with a 30-minute time step and no exposure grid, plus sixteen 1-metre zone-relative spatial phases (x/z offsets 0, 0.25, 0.5 and 0.75). The optional shade floor is only a per-phase diagnostic; it does not alter the layout. Phase ranges exclude groups without modeled daylight occupancy and report them as not applicable. A work budget rejects pathological sampling requests. These selected phase points are a fixed-layout sensitivity check, not a probability sample, error bound or alternative ground truth; the region-relative lattices are not one common site-wide grid. It does not re-optimize or mutate the scene. The report validates and preserves phase-level and aggregate results. The user may open it beside the per-group distribution, and subsequent scene analysis clears the result.

`public/engine/floor.mjs`: `optimizeWithShadeFloor(scene, {minimumShadeFraction, count, kind})` exhaustively checks zero-, one- and two-facility combinations from the same bounded candidate centers as the production optimizer. It first filters active groups to people greater than zero and positive modeled daylight occupancy, then requires every active group to meet the user-supplied shade fraction before minimizing total direct-sun person-hours. It returns `feasible`, `infeasible`, `no-active-zones` or `candidate-limit`; only `feasible` returns an applicable `objects` layout. It uses 30-minute and 2-metre sampling, has a 200-candidate search cap, and does not claim global real-world optimality. Since coarse feasibility can change with spatial sampling, applying a feasible layout triggers fixed-layout checks at 1 and 0.5 metres and reports each active group's signed margin to the requested threshold; the optional report preserves this completed check. Fine evaluation never re-optimizes and remains an approximation.

## Renderer (view agent owns public/world.mjs only)

`createWorldView(svg, {onSelect, onMove, onPlace}) -> {render, destroy}`.

An optional `readOnly: true` view suppresses drag/place actions and movement instructions, but retains focusable/selectable scene entities and name cards. Read-only SVGs at most 360 CSS pixels wide use compact single-line zone name cards with additional collision-avoidance positions; the full names, counts and schedules remain in entity accessibility labels. It is intended for temporary visualizations whose geometry must not change.

`public/experience.mjs`: `deriveTwoShadeMoments(scene, comparison, timeline)` derives an ephemeral pair of stories from the existing 30-minute/2-metre analysis and matching half-hour timeline; it does not calculate sun or modify data. It retains tied greatest positive area-average shade-fraction gains and tied least-protected active groups; the same group may appear in both. Each group has one earliest tied 30-minute daylight camera moment chosen by its within-slot average. Camera time is constrained to occupied modeled-daylight time, including partial schedule endpoints. A no-improvement or no-active-zone result carries no invented winning/losing story; a fully shaded active population is explicit. Fractions and per-person exposure are occupied-zone area averages under the scene's assumed counts/schedules, not person trajectories. Existing result values do not share a revision token; callers must supply comparison and timeline from the same scene revision and sampling.

`public/experience-view.mjs` opens a temporary read-only first-visit view from `sampleScene` and applies existing one-sail `fair` and `total` optimizers against the same source assumptions. Each result gets a matching proposal timeline and the shared story derivation. Switching priority changes the placement, group results, selected primary-benefit camera and total person-hours together. The fair score protects the least-shaded groups lexicographically; the total score minimizes aggregate assumed direct-sun person-hours. The comparison is a bounded algorithmic tradeoff, not a claim that all groups can be satisfied or that one priority is morally correct. Viewing, switching, and closing do not alter the main scene, its local storage, controls, or undo history. A distinct, two-step `接着改这座棚` action may explicitly replace the current scene with a validated copy of the selected one-sail demonstration, preserving its priority and occupied daylight camera time. It uses the normal validated persistence and session-undo path, selects the new sail for direct manipulation, and sets the main optimizer to one sail. Before confirmation, the interface states that the replacement overwrites the locally saved scene and that undo cannot restore it after a page reload. Validation or save failures retain the old scene and demonstration. The main scene is not implicitly merged with the fictional sample. Closing the modal destroys the auxiliary renderer. The same instant and group remain selected when toggling baseline/proposal. Explicitly choosing a story card or strategy on a narrow screen scrolls its solar scene back into view without a motion animation; initial opening does not jump to the scene.

`render({scene, hour, layer:'shadows'|'exposure', comparison, selectedId, baseline:false, placing:null|'tree'|'sail'|'building'|'zone'})` creates a polished isometric SVG site using `sunPosition` and `shadowPolygon`. Scenes have a white/paper ground, thin survey grid, daylight shadows, extruded buildings, modeled canopy trees, shade sails, and labeled occupied zones. The SVG viewBox is stable and scales within its container. Exposure mode uses the proposal grid (or baseline grid when baseline=true), with a color scale that remains constant (0–14 equivalent hours). Zone labels include people and occupancy times. Selected added facilities can be dragged on the ground; invoke `onMove(id,x,z)` with clamped center coordinates. Existing fixed objects can be selected but not dragged. Click background in placing mode invokes `onPlace(kind,x,z)`; otherwise clears selection with onSelect(null). Every object has an accessible label/title. Use pointer capture and screen-to-world inverse for dragging. Selection must not break drag. No global CSS assumptions except inline SVG styling/attributes. Import domain functions relatively.

## Main agent owns

`public/app.mjs`, `public/styles.css`, `public/index.html`, `public/presets.mjs`, `public/project.mjs`, `public/worker.mjs`, `server.mjs`, package/CI/docs. The app handles UI, state, validated persistence, scenario presets, event wiring, worker requests and exports. Rendering and analysis never mutate scene inputs. Results carry scene revisions to reject stale calculations. User-input validation completes before local persistence or scene replacement; failed imports preserve both the current scene and the stored project.

`public/report.mjs`: `createReportHtml({scene, comparison, hour, objective, explanation, svgMarkup, resolution, floorCheck}) -> string`. Standalone Chinese HTML report with print CSS, before/after numerical tables, modeled scene, editable-input assumptions, new facilities, sampling and source URLs. Optional `resolution` preserves a validated completed fixed-layout sampling comparison. Optional `floorCheck` records whether a user-selected minimum-shade search was feasible; infeasible diagnostic layouts are clearly marked and never presented as applied. No runtime scripts or external assets. Dynamic text is escaped; SVG is reconstructed from a static allowlist. `objective:'manual'` is used after manual edits; prior optimization explanations are cleared when the scene changes.

`public/engine/timeline.mjs`: `analyzeTimeline(scene,{stepMinutes:30,cellSize:2}={})` uses the same midpoint-based solar, zone and occupancy calculations as `comparePlans`, split into 06:00–20:00 local half-hour slots. This prevents a time-bar total from contradicting the full-day people-hour measure. Unoccupied bins carry null exposure values; occupied bins with no sun have zero exposure and no shade fraction. Every zone retains the same ID and one entry per slot. The UI additionally shows per-slot zone-level average shade color as an explanatory summary, not individual-level experience. Clicking a cell changes the shared instant-time solar scene. Timeline is derived, never persisted.

`public/engine/windows.mjs`: `compareOccupancyWindows(scene,{zoneId,maxShiftHours:1.5})` validates the whole scene and requested zone before calculation. It compares the selected activity's current civil-time window with half-hour shifts up to 0.5–3 hours either way, keeping people, duration, all other schedules and all facilities fixed. Candidate windows outside 06:00–20:00 or with a different modeled occupied-daylight duration are excluded. Each choice records that group's baseline and proposal direct-sun person-hours, shade fractions, and proposal change from the current window. It analyzes only the selected zone, returns `ready`, `inactive-zone`, `no-daylight` or `no-equivalent-window`, and never selects or applies a schedule. The interface lets the user apply one candidate through ordinary scene validation, persistence and undo. Superseded worker requests cannot replace newer results; the interface waits for an in-flight calculation before enabling another and reports a 30-second worker timeout without rerunning the calculation on the main thread. This is a conditional planning comparison, not evidence that a real activity can move.

`public/engine/availability-windows.mjs`: `compareAvailableOccupancyWindows(scene,{zoneId,maxShiftHours,availabilityStart:6,availabilityEnd:20,allowedStarts?})` composes the base comparison with a user-supplied half-hour-bounded local civil-time availability interval inside 06:00–20:00 and optionally an explicit list of one to 28 unique half-hour-aligned start times inside that interval. Shifted candidates must fit wholly inside the interval and, when supplied, start at one of those times; constraints intersect. The list is not inferred from a transit timetable, permit, school calendar or participant preference. The result never modifies the scene or stored activity and preserves the zero-shift current choice as a reference even if it falls outside either constraint. If no alternative fits, it returns `no-equivalent-window` with the current row retained when the base comparison permits it. Reports include the exact interval and allowed starts.

Occupied-zone rectangles and their label cards also support pointer capture and keyboard movement through `onMove(id,x,z)`, including in baseline view. Main scene validation rejects building-overlapping positions before saving or committing them. Fixed existing facilities remain non-draggable. The main app synchronizes open coordinate fields after dragging and records one grouped undo step per movement gesture. Numeric edits are applied together through the activity/object editor button. Timeline cells use one Tab stop per zone with arrow/Home/End navigation; a partially occupied cell selects a time inside the occupancy intersection rather than the full-bin midpoint.

Occupancy-window comparisons carry the scene revision and selected zone ID. Any scene edit or date-preview change invalidates stale choices before they can be applied. Applying a choice preserves the original visit duration and people count and uses the existing validated edit/undo path. The horizontally scrollable result table is keyboard-focusable, and each apply button names its group and time window.

Date previews also allow read-only occupancy-window comparison using the preview date and that date's effective tree transmissions. Every preview result is labeled read-only and all candidate apply buttons remain disabled; the underlying saved schedule is unchanged. Switching preview dates, leaving preview, or invalidating the calendar clears the choices and rejects in-flight results. Returning to the source scene requires a new comparison before applying a window.

The standalone report accepts an optional completed occupancy-window result for the scene it reports. It validates the selected zone, status, current window, sampling basis, candidate boundaries, durations and derived changes before rendering a script-free table. Reports preserve the current row and all returned candidates, including unchanged and worse windows; preview reports label the comparison read-only. Starting a new comparison disables export until the result is complete.

## Evidence and limits

`public/engine/sensitivity.mjs`: `compareOccupancyRanges(scene, alternatives, percentage=25)` compares `fair` and `total` fixed-layout proposal results by zone ID. Each zone contributes `(fair exposure hours per person − total exposure hours per person) × people`. At a positive percentage, independent count bounds are rounded outward to nonnegative integers; at 0%, each bound equals the nominal count, including fractional estimated counts. Exact extrema follow the signs of each coefficient. `minimumCounts` and `maximumCounts` are witness vectors that actually attain the corresponding difference, not collections of all lower/all upper bounds. Missing, duplicate or unknown IDs and nonfinite values are rejected before calculating. No optimization is rerun, inputs are unchanged, and the envelope has no statistical probability interpretation.

The interface and optional report section distinguish a strict zero crossing (ranking can reverse), touching zero (can tie) and equal layouts. The slider updates synchronously so its readout and result cannot momentarily show different percentages. The report accepts optional `alternatives` and `sensitivityPercentage` alongside its existing arguments; manual edits continue to invalidate alternatives.

`public/engine/calendar.mjs`: `compareDates(scene, dates, options={stepMinutes:30,cellSize:2})` fully preflights a valid `schemaVersion: 1` scene, 1–12 unique real `YYYY-MM-DD` dates and positive finite sampling options before any calculation. It returns `{entries:[{date,comparison,treeTransmissions}],stepMinutes,cellSize}` in the given order. Each entry is the ordinary `comparePlans` result at that date, with baseline and current facilities, no exposure grid, same count/schedule/geometry and fixed UTC offset; it does not optimize, mutate the input or imply annual performance. The interface allows at most four dates at once, keeps a completed comparison when selecting an output date in the solar scene, and invalidates it after changes to people, geometry or facilities. `public/calendar-view.mjs` renders the comparison table using text nodes. Reports accept the optional completed `calendar` result.

Optional `options.treeTransmissions` maps each selected date to a tree-ID-to-transmission record, for example `{'2026-12-21':{'old-tree':0.42}}`. Only existing tree IDs and finite values in [0,1] are accepted; missing overrides use the source scene's transmission. Every entry records the effective value for every tree. No month-to-leaf-state mapping or tree-species inference occurs. The UI labels these as manual assumptions, exposes them in the result table/report, and applies that exact date's effective values when selecting it in the solar scene; facility positions stay unchanged. Drafts stay associated with date+tree ID through date changes. Non-calendar scene edits discard drafts. Older report entries without the field fall back to the scene's tree values. Weather, daylight saving, automatic foliage prediction and thermal comfort remain outside the model.

NOAA solar calculation details: https://gml.noaa.gov/grad/solcalc/calcdetails.html

EPA shade and vegetation context: https://www.epa.gov/heatislands/using-trees-and-vegetation-reduce-heat-islands

Related work already exists: ShadeMap, CanopyCast Pro. Novelty is a hypothesis about a transparent, offline instrument connecting time-specific public-space use to distribution of shade, not a claim to invent solar analysis. No actual user study has been run.
