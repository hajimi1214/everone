# 层间 / Between Ages source archive

This source-only production slice pins two original PANGAEA table downloads from the same 2015 Chile-margin study. Both PANGAEA records name Anne Bernhardt, Daniel Melnick, Dierk Hebbeln, Andreas Lückge and Manfred R. Strecker and specify CC BY 3.0. Cite the corresponding record and authors when redistributing a derived display. Do not replace, normalise or re-save the bundled TSV bytes.

| Record | Original title | Download URL | PANGAEA size | Archived UTF-8 bytes | SHA-256 |
| --- | --- | --- | ---: | ---: | --- |
| [10.1594/PANGAEA.853962](https://doi.pangaea.de/10.1594/PANGAEA.853962) | (Appendix A) Radiocarbon ages of sediment cores along the continental margin of Chile | [text-file download](https://doi.pangaea.de/10.1594/PANGAEA.853962?format=textfile) | 626 data points | 12,501 | `51be097d8b95dd23c0a77098980f6a6a0f64224f86a46c45eb9f633312d81d9d` |
| [10.1594/PANGAEA.853961](https://doi.pangaea.de/10.1594/PANGAEA.853961) | (Table 2) Turbidite events in the northern study area and their occurrence across cores | [text-file download](https://doi.pangaea.de/10.1594/PANGAEA.853961?format=textfile) | 80 data points | 3,624 | `d4bc6469757a460bf24f89c3b88e123cd86fdc4a46e4fb814c4e397b4eb7db37` |

The source table sizes are the publisher's stated **data-point** counts, not TSV record-row counts. Byte counts and hashes describe the exact `text/tab-separated-values; charset=UTF-8` response archived on 2026-12-27. The parser pins the complete original header for each table and verifies the width of every physical data row before extracting any selected core rows.

## Extracted source rows

`GeoB7138-2` is the source-listed offshore-Chile core at latitude `-30.13333`, longitude `-71.86866`. The age table contributes 10 dated control rows, original physical lines **48–57**, and the paired event table contributes 12 rows marked `Occur = x`, physical lines **33–44**. Their source depths range from 1.05 to 5.75 m for controls and from 1.18 to 4.5 m for events. The event table supplies the literal labels `T1`–`T11` with separate labels `T6 A` and `T6B`; it does not supply event ages.

The age table fields selected by `source.mjs` are `Event`, `Depth sed [m]`, the lower and upper `Age dated ... 95.4 % (2s)` columns, and `Med Prob age [ka BP]`. `reference` is the latter original median-probability value; it is not a newly interpolated point age. Each control `id` is the derived locator `ages.tsv:<sourceRow>` because this source contains no unique sample identifier. Event IDs preserve the literal source `Comment` value. Depths remain unrounded metres; calibrated ages remain unrounded ka BP. `sourceRow` counts physical file lines from 1, including the PANGAEA metadata block and header.

## Calibration and limits

The PANGAEA age-table header states that marine 14C ages were calibrated with **Marine13** using **CALIB 7.0**, applying **ΔR = 61 ± 50 years**, attributed to Ingram and Southon (1996), [*Reservoir Ages in Eastern Pacific Coastal and Estuarine Waters*](https://doi.org/10.1017/S0033822200030101). `parseChronologySources` preserves this publication statement and the measured file values. It does not rerun a calibration, assign an event age, build a model, infer a probability distribution, or interpret an event's cause.

The correction needs transparent provenance. A later regional Chilean relative-sea-level assessment by Garrett et al. (2020), [*Holocene relative sea-level change along the tectonically active Chilean coast*](https://doi.org/10.1016/j.quascirev.2020.106281), reports two contrasting Valparaíso offsets, 61 ± 50 and 313 ± 76 years, and uses their weighted mean, 137 ± 164 years, south of 28.5°S. That assessment has a different study context; it is a documented regional comparison, not an automatic recalibration of the original foraminifera ages in this table. Any later chronology work must identify which correction and source-age product it uses. Marine20 was published later as an updated marine calibration curve ([Heaton et al., 2020](https://doi.org/10.1017/RDC.2020.68)); replacing Marine13 likewise requires recalibrating dated samples, not relabeling these archived bounds.

The 95.4% brackets are marginal calibrated-age ranges reported separately for dated samples. Treating the interval hulls as hard bounds and adding non-decreasing age with depth defines a finite conditional envelope; this alone is **not** a joint 95.4% Bayesian age model. Counts under that envelope are conditional scenarios, not event probabilities, palaeoclimate reconstructions, or seismic-causation findings.

The paired datasets are supplements to Bernhardt et al. (2015), [*Turbidite paleoseismology along the active continental margin of Chile – Feasible or not?*](https://doi.org/10.1016/j.quascirev.2015.04.001). The study itself discusses limits on interpreting this record as a paleoseismic archive. Preserve the table's event-category meaning and do not promote individual turbidite labels into earthquake identifications.

The companion order panel extracts all twelve GeoB7136-2 dated controls, physical lines 36–47, from this same pinned age file. It quotes lines 40–41 as a sufficient inconsistency certificate for the page's hard bounds plus monotonicity model, not a critique of the authors' full interpretation or a claim that the source is wrong. It neither derives companion event ages nor silently removes the 1.92 m date.
