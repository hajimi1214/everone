# 回墨 / Inkback

An original, local-first vector-print composer. Its purpose is making and keeping a drawn composition, not certifying a physical fluid or inventing a deformation algorithm. The artist starts with a bundle of vertical lines and writes a score of horizontal and vertical pushes. Order is an expressive choice: different-axis pushes generally do not commute. An explicit reverse-and-negate command appends the analytic return route to the score.

## The gesture model

Coordinates live on the plane, not a wrapped square. A horizontal gesture changes only x:

`x' = x + a exp(−(y−c)²/(2w²)), y' = y`.

A vertical gesture interchanges the roles of x and y. Centers are c in [−1.2,1.2], widths w in [0.06,0.8], and amplitudes a in [−0.65,0.65]. Each transformation is a smooth bijection whose inverse negates a; the inverse of a score reverses order as well. In exact real arithmetic its Jacobian determinant is 1. This is not a numerical simulation of incompressible flow, ink mass, diffusion, paper fibers, friction, drag or drying.

The paper maps the coordinate square [−1,1]² into an 890×890 SVG window, clipping display only. Coordinates outside the frame are retained through all later operations. Returning to the original coordinates and seeing the same clipped paper are therefore separate from destroying or restoring image pixels.

## Make a print

- Drag a horizontal or vertical push on the paper. Its center is the perpendicular coordinate at pointer-down; amplitude is the corresponding drag distance, bounded to the stated interval. Pointer-up commits one gesture, cancellation leaves the score untouched. Equivalent center/width/amplitude controls support non-pointer use.
- Reorder, sign-flip or remove gestures, with up to 24 operations. Undo/redo is session-only. Loading the demo, clearing the score and successful JSON replacement are also undoable in the current page; failed or superseded imports keep the composition.
- Scrub a fractional position in the score or play it forward/backward. Fractional progress scales just the next gesture. Appending a return route adds an actual reversed sign-negated sequence, up to the same 24-operation total. This is different from sign-negating in the original order.
- SVG describes the current cursor position as sampled vector paths, not a screenshot. JSON stores the whole score and appearance, including operations after the cursor, and can be reopened locally. Nothing uploads, automatically persists, uses audio or loads external runtime assets.

## Representation limits

Curves are adaptively sampled polylines, with finite starting intervals, midpoint/quarter-point tests and a per-line point budget. The paper and SVG do not claim exact curve topology, line separation, continuous error certification, area preservation of the polygons, equal ink deposition or physical plotter suitability. Hitting a sampling budget with unresolved curvature disables SVG export rather than silently presenting it as complete. Five forward/inverse sample points provide a numerical round-trip check only, not a certificate for every rendered curve.

The source format is a versioned dense JSON record: title (up to 80 characters), seed, 12–64 lines, palette, and at most 24 finite-valued gesture records. Inputs are validated before replacing or saving state. JSON export preserves source parameters; SVG remains an independent artwork output, not an importable or executable program. All source and style decisions are synthetic and original to this work; no externally sourced images, recordings or fonts are embedded.

## Neighbors, not novelty claims

[Ando & Tsuruno, Vector Fluid (2009)](https://ryichando.graphics/vecfluid/index.html) already depicts advected closed contours as vector graphics and exports SVG; [SVGeometric](https://svgeom.jarvisar.com/about/) already offers browser-based generative line art and plotter-oriented exports. Plane shears, invertible maps, ordered deformation and vector-print tools are established ideas. Inkback is an independently composed small artwork centered on making a reversible score. It has no creator-use study, superiority finding or physical-material validation.
