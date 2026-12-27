# Jumpweave / Ink&Stitch source note

Read-only source review of the official `inkstitch/inkstitch` repository, `main` commit [`17704fb6ee8b0a73c3695f03b7f642389852b091`](https://github.com/inkstitch/inkstitch/commit/17704fb6ee8b0a73c3695f03b7f642389852b091), dated 2026-12-23. Source was retrieved for inspection only; no repository code was executed.

## What `manual_stitch` reads

`Stroke._get_paths()` special-cases `stroke_method == "manual_stitch"`: it parses the SVG path to an Inkex superpath, strips each node's Bézier control handles, and builds one coordinate path per subpath. For absolute `M`/`L` input, these are the explicit endpoints in the parsed subpath order. `to_stitch_groups()` converts that coordinate list directly to stitch-group points unless `max_stitch_length_mm` is set (then it subdivides long straight segments) or `bean_stitch_repeats` is nonzero. It does not call the ordinary running-stitch spacing generator. [`stroke.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/elements/stroke.py#L689) · [`manual_stitch` branch](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/elements/stroke.py#L913)

This establishes point-order construction in the source, **not** an exact end-to-end needle-command identity guarantee. Input coordinates pass through SVG transforms and the root `viewBox`; the stitch plan can add jumps/ties and filters short/duplicate stitches; machine-file writers may further encode/split commands. No Ink/Stitch or machine export was run for this note. [`path.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/svg/path.py#L14) · [`stitch_plan.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/stitch_plan/stitch_plan.py#L18)

In the plan, the first coordinate of each newly entered stitch group is emitted with `jump=True`; it is the jump destination, not by itself proof of a needle-down stitch at that coordinate. Subsequent path points become ordinary stitch entries unless short/duplicate filtering removes them. [`stitch_plan.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/stitch_plan/stitch_plan.py#L80) · [`color_block.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/stitch_plan/color_block.py#L117)

## Order and block boundaries

Ink/Stitch walks child nodes in postorder and appends embroiderable paths in that traversal order. With one direct SVG `<path>` per block, no groups, and one open subpath per path, the resulting manual stitch groups follow document path order. Multiple `M` subpaths in a single path also become separate groups. [`nodes.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/elements/utils/nodes.py#L75) · [`base.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/extensions/base.py#L81) · [`stroke.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/elements/stroke.py#L921)

Manual stitch disables object lock stitches unless `force_lock_stitches` is true. If consecutive same-colour groups are less than or equal to the document `collapse_len_mm` threshold, the stitch-plan code appends the next group's stitches without adding a jump; a gap greater than the threshold begins a new entry with a jump. The current document default is `collapse_len_mm = 3 mm`; the global duplicate/short-stitch filter default is `min_stitch_len_mm = 0.1 mm`. Thus a hand-drawn `M` between nearby blocks is **not by itself a promise of a jump**. [`stroke.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/elements/stroke.py#L924) · [`stitch_plan.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/stitch_plan/stitch_plan.py#L62) · [`settings.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/utils/settings.py#L7)

For a narrow, explicit Jumpweave profile: omit max-stitch-length and bean-repeat parameters; specify `ties=3` (neither) and `force_lock_stitches=false`; and set document metadata `collapse_len_mm=0` and `min_stitch_len_mm=0`. By the inspected threshold branch, a positive gap then takes the jump-entry route, while exactly coincident endpoints do not create a positive-length join. These settings avoid lock stitches and the default short-gap running join; they do **not** prove machine-level performance. Also reject `min_jump_stitch_length_mm`, trim/stop commands, command-symbol connectors, any forced lock/tie/custom lock path, and any extra path methods.

The `reverse` option is declared for ripple stitching, not the manual branch; `start_at_nearest_point` and `end_at_nearest_point` are satin-column parameters, not manual-stitch route reordering. Still reject these attributes and any start/end command objects instead of relying on their being ignored. [`tags.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/svg/tags.py#L57) · [`stroke.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/elements/stroke.py#L457) · [`commands.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/commands.py#L25)

## Small interoperable SVG shell

For a standalone document containing ordinary SVG paths, the smallest source-supported namespace shell is the SVG namespace plus Ink/Stitch's namespace. A direct path needs a visible stroke and `inkstitch:stroke_method="manual_stitch"`; no Inkscape layer, `sodipodi:namedview`, installed fonts, or Ink/Stitch metadata is required merely to discover and classify that path. Add `<metadata>` with the two explicit global JSON-number text values above to control short-stitch filtering and block-entry threshold. This is a source-derived minimal contract, **not** a claimed successful application round-trip. [`tags.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/svg/tags.py#L9) · [`nodes.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/elements/utils/nodes.py#L42) · [`metadata.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/metadata.py#L26)

```xml
<svg xmlns="http://www.w3.org/2000/svg"
     xmlns:inkstitch="http://inkstitch.org/namespace"
     width="100mm" height="60mm" viewBox="0 0 100 60">
  <metadata>
    <inkstitch:collapse_len_mm>0</inkstitch:collapse_len_mm>
    <inkstitch:min_stitch_len_mm>0</inkstitch:min_stitch_len_mm>
  </metadata>
  <path d="M 8 8 L 20 8 L 20 14" fill="none" stroke="#000000"
        inkstitch:stroke_method="manual_stitch"
        inkstitch:ties="3" inkstitch:force_lock_stitches="false"/>
</svg>
```

`PIXELS_PER_MM = 96 / 25.4`; `get_viewbox_transform()` maps the viewBox into physical SVG width/height, and `apply_transforms()` applies that transform to the path before stitching. Equal numeric mm dimensions in `width`/`height` and `viewBox` therefore make these path coordinates millimetres under the inspected source. Ink/Stitch's embroidery writer converts its internal pixel coordinates back to millimetres/tenths of millimetres and emits its own start jump/format processing; a `jump` is geometric travel in the planned stitch sequence, not a measured sewing-time, trim, or machine-path benefit. [`units.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/svg/units.py#L11) · [`path.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/svg/path.py#L37) · [`output.py`](https://github.com/inkstitch/inkstitch/blob/17704fb6ee8b0a73c3695f03b7f642389852b091/lib/output.py#L53)
