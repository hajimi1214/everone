# Open drafts / 开放样稿

## Turkey-Foot

[atwater-turkey-foot.wif](atwater-turkey-foot.wif) is the pattern-only WIF
transcription of No. 3, **Turkey-Foot**, in Mary Meigs Atwater,
*The Shuttle-Craft Book of American Hand-Weaving* (Macmillan, 1928), printed
pages 157–158. The repository links the scanned [p. 157 draft and its written
directions](https://archive.org/download/shuttlecraftbook028554mbp/page/n176_w1200.jpg),
the [p. 158 draft and common tie-up](https://archive.org/download/shuttlecraftbook028554mbp/page/n177_w1800.jpg),
and [p. 115's explanation of omitted alternating tabby shots](https://archive.org/download/shuttlecraftbook028554mbp/page/n136_w1200.jpg).

The chart reads from its right-hand “Begin” toward the left. Its 24 warp
ends thread shafts `1,2,1,2,1,2,3,4,3,4,3,4,3,2,3,2,3,2,1,4,1,4,1,4`.
The p. 157 written instruction takes pattern treadles `1, 3, 2, 4`, six
shots each, and repeats. This explicit instruction controls this transcription;
it is not reconstructed from the threading. The WIF records the p. 158
down-shed tie-up unchanged and `Rising Shed=no`. Treadles 5 and 6 preserve
the chart's down-pairs `2+4` and `1+3` for tabby; they are not invoked by
the 24 pattern rows. Page 115 confirms that the alternating tabby shots are
intended but omitted from written pattern treadlings.

Use **打开 Turkey-Foot 补梭样稿** in the full workbench. It loads the 24
pattern shots and pre-fills explicit tabby actions A=5 and B=6, one pattern
shot per group, alternating with A first, before each group. Starting with A
is a declared transcription and preview convention: the cited pages specify
alternation but not its starting phase. The preview should produce 24
insertions and a 48-pick draft, with each pattern shot retained in its
original relative order. The local crossing-based structural advisory reports
whether both tabby actions form successive alternating crossings; it is a
mathematical check of these represented inputs, not a loom or fabric test.
At the included F=3 diagnostic the 48-pick transcription reports 48 finite
over-limit segments. This records long floats in the source pattern; it is
not evidence of a defect and the tabby exercise does not alter the flower
actions to make that count disappear.

This is a complete and reproducible drawing-based workflow, not an identified
case report, user's request, CAD round trip, yarn specification or physical
weaving trial. The source names no color, yarn, width, sett or cloth
dimensions. Do not infer those details or a correct starting phase.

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
