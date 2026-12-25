# 同景 / Same View

## The experiment

同景 asks a deliberately narrow question: how many different depth arrangements can keep the same pinhole-camera drawing, and what does a translated, parallel camera reveal about those choices? The audience draws short line paths in normalized image coordinates, then assigns any positive depth between 0.5 and 8 to each vertex. The first camera remains at x = 0; the second camera translates along x. Points are selectable, adjustable by slider, and nudgeable with arrow keys. The resulting local line-wire projection sculpture can be exported and imported as a small JSON witness.

This is not photo-to-3D inference, photogrammetry, mesh generation, occlusion reasoning, lighting, material reconstruction or an authoring replacement for a 3D package. The user supplies the drawing and all depth values. Lines connect adjacent vertices. A different view is one possible consequence of that deliberately authored depth assignment, not proof that it is the real object behind an image.

## Exact model

Each vertex stores a two-dimensional anchor projection (u,v) and positive normalized depth z. The model uses focal length f = 1 and camera x offset b. A world point is constructed as

    X = u z,  Y = v z,  Z = z

For a translated parallel pinhole camera the projected coordinates are

    u_b = (X - b) / Z = u - b / z,  v_b = Y / Z = v

At b = 0 the original (u,v) is retained by construction, apart from floating-point roundoff. Increasing depth cannot alter the anchor projection. At a fixed nonzero horizontal baseline, near vertices shift more because their image displacement is proportional to 1/z. The view pair is a simple pinhole construction; offsets and depths use normalized units, not metres or a calibrated camera.

The default witness uses two 1.8-unit diagonal line segments whose anchor projections cross at the center. They lie at z = 0.55 and z = 8. At b = 1.3 their average horizontal positions differ by about 2.201 units, greater than each segment length, so the finite segments no longer intersect in the second view. The shared forward-view crossing is unchanged. This is intentionally a line drawing, so the second view demonstrates parallax and not hidden surfaces or physical occlusion.

## Prior art and decision

The core pinhole equations and moving camera are established. [MIT OpenCourseWare's visual-navigation lecture notes](https://ocw.mit.edu/courses/16-485-visual-navigation-for-autonomous-vehicles-vnav-fall-2020/4f2d6d81dcf47909969582fcdb49af0e_MIT16_485F20_lec11notes.pdf) cover projective camera geometry. [Perspective Plotter](https://perspective-plotter.readthedocs.io/en/latest/) uses a Blender camera matched to a drawing or photograph and includes a Move Along View tool; [Premation's 2.5D parallax workflow](https://www.premation.com/use-cases/parallax-animation) uses flat layers at different distances and a moving camera. Neither makes a broad “depth from one view” invention claim appropriate.

The limited question for this small local work is whether a user-authored wire drawing plus pointwise depth locks can make projection ambiguity feel direct without requiring a scene modeller or guessed depth. No creator-use study has established that value. If the two-view construction reads as only a toy variation on standard parallax or gives no useful “same image / different space” surprise, it should be replaced rather than expanded into a generic 3D editor.

## Reproducibility and safety boundaries

The input and renderer use native Canvas 2D and dependency-free ES modules. There are no network fetches or runtime assets. JSON import validates the whole scene and byte size before replacing the current sculpture; an invalid file preserves it. JSON export is a separate explicit action. The point, stroke, depth, camera and total-vertex bounds are specified in public/sameview/engine.mjs.

This is normalized illustrative geometry. It is not camera calibration, a true 3D reconstruction, a manufacturable design, perspective correction for a real photograph, or evidence that one hypothetical form is more probable than another.
