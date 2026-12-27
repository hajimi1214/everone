# 余地 / Map Margin

## The operation

Given one proposed target-landmark edit, an explicit finite set of protected image-grid vertices, and a displacement budget, compute the largest fraction of that edit that keeps every protected vertex within budget. Report the vertex that limits the fraction, not just a distortion picture. TPS and affine moving least squares at α=1 and α=2 are independently refit to the same 13 source/target pairs; they are not new transformation algorithms or the archived author's chosen transform. The interface also checks when each selected finite mesh triangle first reaches zero oriented area along the proposed edit path. This topology check is separate from the protected-point budget.

For fixed image landmarks, all three transforms are linear in the target coordinates. A single target edit δ therefore changes grid vertex j by λ c_j δ. Its movement is λ times the complete-edit movement. If M is the maximum complete-edit movement over a nonempty protected set, the budget maximum is min(1, B/M), with M=0 allowing the full edit. This is a maximum only for the declared finite protected set and this one-dimensional edit path, not for all possible revisions or all continuous image positions.

An oriented triangle area along a general linear vertex path is quadratic in λ. A single target-landmark edit makes all vertex displacement vectors parallel, so its quadratic term vanishes in exact arithmetic. A first zero-area endpoint is not included in a noncollapse interval. Meeting the displacement budget does not authorize crossing that endpoint or repair pre-existing geometry problems. Lack of a sampled triangle collapse is not proof that the continuous transformation is locally injective or that remote parts never overlap.

## Frozen source and rights

- [Allmaps coordinate annotation, exact version](https://annotations.allmaps.org/maps/48da96d9296515a6@cbd8273e25cd5aca), modified 2026-07-29, archived unchanged in public/mapmargin/source.json (6,919 bytes). SHA-256: `603a3b3993702a38c641ebeb8514466ea7854aa6b5104ba208852e3cab6ac2c5`.
- [Library of Congress catalogue](https://www.loc.gov/item/90680339/): Aerial survey, Manhattan Island, New York City, 1921. No image tiles or basemap are bundled or requested at runtime.
- [Pinned Allmaps license declaration](https://github.com/allmaps/allmaps/blob/a53c11fca912113363dd75784280e596916ba94a/README.md#license): georeference data published through Allmaps is CC0. This is not a rights assertion about the original map image. No Allmaps application code is copied.
- The source annotation specifies a first-order polynomial transform. Its archived analysis also contains `constructingtriangulatedwarpedmapfailed`, `constructingwarpedmapfailed`, and `gcpincompletegeo`. Their causes were not reconstructed. This page displays those flags, does not reuse their analysis, and does not claim to have fixed them.

Targets are longitude/latitude projected to EPSG:3857 using the spherical Web Mercator definition. Values are **projected metres**, not ground-distance metres. Source pixels define the grid, mask and protection distance; they are not geographic metres. The preserved coordinate annotation has no independent ground-truth check here.

## Why this direction

[Allmaps #362](https://github.com/allmaps/allmaps/issues/362), created 2026-03-09 and still open when checked on 2026-12-27, asks for alternative rubber-sheet transforms because TPS distortion is global. Its suggested MLS family comes from [Schaefer, McPhail and Warren, Image Deformation Using Moving Least Squares](https://people.engr.tamu.edu/schaefer/research/mls.pdf). [Allmaps](https://docs.allmaps.org/packages/analyze), [MapAnalyst](https://mapanalyst.org/) and [Fiji Interactive MLS](https://imagej.net/plugins/interactive-moving-least-squares) already cover substantial transformation, distortion-display and interactive deformation capabilities.

The specific design inference here is a **revision fraction under a finite protected-point budget plus a limiting witness**, not that the established tools cannot draw a displacement field or represent local transforms. No actual-user effectiveness, comparative geographic accuracy, continuous no-fold guarantee or superiority over these projects is claimed. Smaller edit propagation does not imply a more accurate historical map.

## Local use and handoff

Open public/mapmargin/index.html through the repository's static server. The page verifies the local source length and hash before analysis. Source coordinates never change. Draft or invalid inputs retain the last accepted result and block evidence export. Export JSON carries the source identity, edit options, finite-grid geometry, all three results and the budget/topology distinction; it is an evidence report, not a patched Allmaps annotation or a georeferencing project file.
