# Creation journal

## 2026-12-14 — starting from an empty repository

Explored service navigation, accessible-place maps, emergency alert rendering and small-site shade planning. The first three rely heavily on maintained real-world content or restricted integrations. Existing shade tools (ShadeMap, CanopyCast Pro) already cover solar geometry; repeating them is not enough.

Chosen experiment: **共荫 / Commonshade**. Make the distribution of shade tangible: a tree's area is not its human benefit; time, location and who occupies a space matter. Compare total exposure reduction with improving the least protected group, using transparent deterministic geometry and editable assumptions. No temperature or health claims.

Working instrument: native browser modules, editable isometric SVG courtyard, NOAA approximate solar vector, building/tree/sail ray occlusion, area- and time-weighted exposure, people counts and schedules, two optimization priorities, baseline toggle, location/date/geometry editing, local storage, undo, validated JSON round trips, and standalone printable reports. No external runtime assets or backend. Local start: `node server.mjs`; verification: `node --test tests/*.test.mjs`.

Observed defects and discoveries:

- The first courtyard fixture placed a waiting zone inside a building footprint. Full-project validation caught it; the fixture was corrected before any scenario export. Never bypass a failed preflight.
- The first fairness score broke ties using unweighted total shade; it left one initially unshaded group at 0%. Coarser search sampling also disagreed with the displayed result. Replaced score with leximin zone fractions and aligned search/report sampling to 30 minutes, 2 metres. Important: an optimization objective must preserve the human priority it claims.
- Current default two-sail comparison: baseline 141.732 direct-sun person-hours; fair 108.762, total 91.095. Fair group shade fractions are approximately 8.33%, 41.21%, 7.13%; total 0%, 70.33%, 6.30%. These are fictional-input model results, not field measurements. Fair trades aggregate reduction for distributed shade; it does not make every group well shaded.
- Browser checks found stale-result and rejected-edit state risks. Scene revisions and validate-before-replace keep old calculations/import failures from altering current data. Native module worker has a fallback if the browser blocks or stalls it.
- GitHub push initially failed because a GitHub-specific global helper referenced a missing `gh.exe`. Fixed only this repo's helper to use the already installed GCM; no global modification or new credentials. Initial commit successfully pushed.

28 targeted tests pass as of this entry (physical invariants, nontrivial priority differences, import/storage atomicity, report integrity/escaping). The built-in browser has demonstrated optimization and rejected invalid edits; narrow-screen document width stays within its viewport. No actual target-user study or field measurement has been run.

The first runnable instrument was committed and pushed as `d26e1e5`. Both priorities are now calculated together and shown side by side, with one-click application to the actual scene. The default comparison explicitly exposes the approximately 17.7 person-hour aggregate tradeoff. Browser interaction verified both switches change the plotted scene and displayed totals. Manual edits invalidate comparison alternatives; saved scenes never retain stale optimization labels.

Free GitHub Pages demo is live at `https://hajimi1214.github.io/everone/`. First workflow passed all tests and uploaded its static artifact, but immediate deployment reported no artifact even though the API subsequently listed it. Separated build/upload and deployment into dependent jobs following the official deploy-pages recommendation. Run `49310591025` for commit `9737a15` succeeded; HTTP 200 and a real two-priority comparison were verified in the built-in browser, with no console errors.

The time-domain increment now has 28 half-hour bins per group, sharing the existing solar/spatial integration. Default timeline calculation was measured at about 7 ms locally; summed person-hours exactly reproduce the day analysis within numerical tolerance, including fractional occupancy windows. Native tests now total 31 passing cases. Real built-in browser checks confirmed an occupied slot click sets 14:15, and a 12:20–12:30 partial window selects 12:25. Keyboard navigation has three Tab stops for three groups rather than 84. The slider accepts precise intermediate instants.

Activity footprints and label cards can now be dragged or moved with arrow keys. A real pointer drag changed the older-rest zone to approximately x=12.6,z=10.3; keyboard movement changed it to x=13.5,z=16.5 while focus stayed on the SVG entity. Test edits were then undone. All moves pass full scene validation before persistence; open position fields stay synchronized. Numeric activity fields are drafts until “应用活动假设”, avoiding invalid intermediate edits or focus jumps.

Standalone report export was exercised in the built-in browser. The resulting HTML contains the scene SVG, all three groups, baseline 141.73 and proposal 108.76, and no active script. Read-only preflight verified the exported artifact before copying it to `public/examples/courtyard-report.html`; the original download was preserved.

Next valuable work: quantify sensitivity to editable occupancy assumptions and reveal where a recommendation is fragile, rather than implying exact data. Maintain the accessible direct-manipulation loop and avoid new infrastructure without clear value. No user validation or field survey yet.
