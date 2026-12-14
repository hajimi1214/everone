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

Next valuable work: show both priorities side by side so users can inspect the tradeoff; deploy a freely accessible static demo; then improve occupancy-time understanding rather than add generic project management features. Keep model limits visible. Publish each meaningful increment.
