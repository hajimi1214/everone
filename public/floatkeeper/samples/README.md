# Open drafts / 开放样稿

`pankratz-herringbone.wif` transcribes the complete 48-end × 24-pick
2×2 twill herringbone example by **Elizabeth Pankratz (2022)** from
[`draftmaker.py`, commit 0eaf8fc4454376f675d1ca017e11194ab0f043fb](https://github.com/elizabethpankratz/weaving-draft-generator/blob/0eaf8fc4454376f675d1ca017e11194ab0f043fb/draftmaker.py).
The upstream [README](https://github.com/elizabethpankratz/weaving-draft-generator/blob/0eaf8fc4454376f675d1ca017e11194ab0f043fb/README.md)
licenses the work under **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)**;
its [license text](https://github.com/elizabethpankratz/weaving-draft-generator/blob/0eaf8fc4454376f675d1ca017e11194ab0f043fb/LICENSE.txt)
applies to this adaptation, not the repository's default MIT license.

EVERDAY Lab changed the representation, not the published design parameters:
zero-based shaft/treadle indices become one-based WIF numbers; source tie-up
matrix columns become WIF treadle-to-shaft lists. The source `gen_fabric`
defines 1 as warp on top, so the WIF uses rising-shed semantics. Threading
is `([0,1,2,3] * 2 + [1,0,3,2] * 2) * 3`, **48**, not 36, ends.
Treadling is `[[0],[1],[2],[3]] * 6`. No yarn colors, physical dimensions,
sett, material or loom compatibility are inferred from the black/white plot.

This is an author's published design example, not a user's defective draft,
repair request, adoption evidence or physical weaving trial. At F=3 the
finite nonperiodic scan has zero over-limit spans and maximum warp/weft
lengths of 2. That is a valid result: no automatic repair is necessary.
The sample allows a first-time visitor to inspect, edit a pick, preview,
adopt or undo, save a project and export a WIF or reading sheet without
finding a third-party file or uploading anything. Changes are explicit.

Retain the author, source, license and adaptation notice when redistributing
the WIF or derived copies, and indicate any additional changes. WIF edits
and liftplan conversion preserve the original NOTES. The known sample's
reading-sheet export also retains a fixed public attribution notice;
unrelated private WIF metadata is not added to sheets.

## Diamond liftplan

[weavedraft-diamond-liftplan.wif](weavedraft-diamond-liftplan.wif) is the
30-end × 24-pick, four-shaft native liftplan from **weaveDraft 0.1.0**,
copyright (c) 2026 Mark Joshua R. Secretario. See the pinned [upstream
draft](https://github.com/cran/weaveDraft/blob/3d377a2fe21ac499fc6b17cb768b0dd8755d7202/inst/extdata/diamond_liftplan.wif),
[package metadata](https://github.com/cran/weaveDraft/blob/3d377a2fe21ac499fc6b17cb768b0dd8755d7202/DESCRIPTION)
and [copyright record](https://github.com/cran/weaveDraft/blob/3d377a2fe21ac499fc6b17cb768b0dd8755d7202/LICENSE).
The full MIT notice is included in the downloaded WIF's NOTES. The sole
adaptation is adding NOTES and its CONTENTS flag; threading, actions and
colors are unchanged, and the upstream omission of action flags is retained.

Use the workbench's **打开菱形修补样稿** button to set F=2, then open
**全稿修补** for the bounded stepwise liftplan preview. Eight greedy steps
lower the whole-draft penalty from 213 to 137 with 45 crossing edits over
eight picks. The limit is an exercise setting, not evidence of a faulty
upstream draft, a global optimum, a CAD round trip or a weaving trial.
