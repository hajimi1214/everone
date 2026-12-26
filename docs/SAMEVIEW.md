# 同景 / Same View

## The experiment

同景 asks whether two user-authored silhouette polylines can be the projections of one depth-bounded spatial line. Each view can have a different set of breakpoints: the solver merges the two lists of vertical coordinates, interpolates both contours at every resulting breakpoint, and reconstructs one version-1 wire stroke. All view coordinates and depths are normalized. The design camera is at x = 0; its parallel companion is at x = b.

The second station edits both target lines directly. Their horizontal coordinates can be changed by dragging or by numeric controls; the y coordinate also has a numeric control. A separate `everone-sameview-profiles` JSON file preserves the two whole source profiles and baseline—including a currently infeasible draft—without replacing an already placed sculpture. Import validates the complete size/schema/coordinate envelope before changing either profile. An impossible draft remains visible, but the candidate is disabled and the previously placed sculpture is untouched. A feasible witness can replace the upper stereo sculpture, where the pointwise depth editor and adjustable camera baseline remain available. The final witness can be exported as re-importable scene JSON or as a plain ASCII OBJ containing only 3D points and polyline records. The OBJ contains no cameras, surfaces, thickness, materials or printable solid.

This is not photo-to-3D inference, photogrammetry, mesh generation, occlusion reasoning, lighting, material reconstruction or an authoring replacement for a 3D package. The user authors both drawings and chooses the baseline; the solver derives only depths consistent with those specified inputs. A matching pair of projections is not proof that the line is a real-world object or the only possible geometry.

## Exact model

Each vertex stores a two-dimensional anchor projection (u,v) and positive normalized depth z. The model uses focal length f = 1 and camera x offset b. A world point is constructed as

    X = u z,  Y = v z,  Z = z

For a translated parallel pinhole camera the projected coordinates are

    u_b = (X - b) / Z = u - b / z,  v_b = Y / Z = v

At b = 0 the original (u,v) is retained by construction, apart from floating-point roundoff. Increasing depth cannot alter the anchor projection. At a fixed nonzero horizontal baseline, near vertices shift more because their image displacement is proportional to 1/z. For a profile pair, let `d(y) = u_anchor(y) - u_side(y)` at the same image height. A shared point with positive depth must satisfy `d(y) > 0`, and its unique depth for this fixed baseline is `z(y) = b / d(y)`. The declared depth limits `[z_min,z_max]` become an allowable disparity interval `[b/z_max,b/z_min]`. Values outside it fail visibly; the solver does not adjust the baseline, clamp a profile, or invent missing endpoints.

**Why all segment interiors are covered:** each input contour is piecewise linear in image height. Merging the exact breakpoints of both contours partitions their difference `d(y)` into intervals where it is linear. On any such interval, a straight 3D segment has projective y as a fractional-linear parameter; the two endpoint rays and depths are chosen from the same linear `u_anchor(y)`, `u_side(y)` and `d(y)`. Intermediate points on that 3D segment therefore project back onto both corresponding image intervals, not merely their end knots. Since `z(y)=b/d(y)` is monotone wherever positive `d(y)` is linear, checking every endpoint of every merged interval is sufficient for the entire closed interval's depth bound. A deterministic interior interpolation test independently checks both projected segment paths. This proof is exact for the declared continuous piecewise-linear profile and pinhole model, not a claim about rasterized artwork or physical objects.

The original one-view witness is still available at the top: two 1.8-unit diagonal anchor lines lie at z = 0.55 and z = 8, crossing at their common midpoint. At b = 1.3 their average horizontal positions differ by about 2.201 units, greater than each segment length, so they no longer intersect in the second view. The new two-profile example has 9 anchor knots and 6 side-view knots on the same y interval `[-1.3,1.3]`. Exact breakpoint merging reconstructs 13 3D knots, a minimum depth of about 0.739 and a maximum of about 2.317; both endpoint-profile projection errors are below `4e-16`. The original two-view crossing is unchanged. Neither example includes surfaces, physical occlusion or a claim that either 3D drawing is real.

## Prior art and decision

The core pinhole equations and moving camera are established. [MIT OpenCourseWare's visual-navigation lecture notes](https://ocw.mit.edu/courses/16-485-visual-navigation-for-autonomous-vehicles-vnav-fall-2020/4f2d6d81dcf47909969582fcdb49af0e_MIT16_485F20_lec11notes.pdf) cover projective camera geometry. [Perspective Plotter](https://perspective-plotter.readthedocs.io/en/latest/) uses a Blender camera matched to a drawing or photograph and includes a Move Along View tool; [Exploratorium's Distorted Room](https://www.exploratorium.edu/exhibits/distorted-room) is a viewpoint-dependent spatial illusion. A two-view inverse line projection and drawing editor are not claimed as a new class of reconstruction.

The limited question for this small local work is whether asking for two drawings, then revealing the one admissible bounded wire path between them, creates a useful creative constraint rather than a parallax toy. No creator-use study has established that value. If the exact failure boundary and interpolated bridge do not make the space between projections more legible, replace the direction rather than expanding into a generic 3D editor.

## Reproducibility and safety boundaries

The input and renderer use native Canvas 2D and dependency-free ES modules. There are no network fetches or runtime assets. Scene JSON import validates the whole scene and byte size before replacing the current sculpture; an invalid file preserves it. Profile JSON import separately retains temporarily unsolved sketch work. JSON and OBJ export are explicit file downloads; there is no account, upload, automatic local persistence, or invisible draft synchronization. OBJ carries only world positions `X=uz, Y=vz, Z=z` and line/point connectivity; opening it as an object in a 3D app does not make it a printable or manufactured article. The point, stroke, depth, camera, export and total-vertex bounds are specified in public/sameview/engine.mjs, public/sameview/stereo.mjs and public/sameview/obj.mjs.

This is normalized illustrative geometry. It is not camera calibration, a true 3D reconstruction, a manufacturable design, perspective correction for a real photograph, or evidence that one hypothetical form is more probable than another.
