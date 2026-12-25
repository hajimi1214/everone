# 同瓶 / Same Bottle

## What the instrument asks

For one archived water-filter sample, which exact taxonomic labels appear under each of three marker outputs, which rank-and-name strings are shared, and which names stop appearing in the displayed union when one assay is hidden? The page answers only from the published classification rows. It does not rerun a classifier, infer a biological negative, rank read counts, or validate identifications.

The user can select one of 39 ROV sample IDs that have 12S, 18S and COI rows in the archive. The join key is materialSampleID; date, depth, position, collection device and extracted-water volume must agree. The archive eventID differs by marker, so the original event ID is retained inside each marker record rather than collapsed into a synthetic shared ID.

## Reproducible source slice

The source is Coclet C, Thompson L, Miller N, Marranzino A, Green J, Kline L, Collins A, Auscavitch S (2026), *NOAA Ocean Exploration seawater eDNA metabarcoding (EX2301)*, version 1.4, DOI [10.15468/a6r5cr](https://doi.org/10.15468/a6r5cr), distributed under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). The pinned [NOAA Ocean Exploration / OBIS-USA IPT record](https://ipt-obis.gbif.us/resource?r=noaa-oer-okeanos-ex2301&v=1.4) describes the expedition sample set and the three marker families. The page's local subset is smaller than the full archive and should not be read as the complete cruise record.

Download the pinned [Darwin Core Archive v1.4](https://ipt-obis.gbif.us/archive.do?r=noaa-oer-okeanos-ex2301&v=1.4), extract it, then run:

    node research/samebottle/derive.mjs <extracted-archive-directory> <archive.zip>

The dependency-free derivation reads the archive's EML first and refuses to proceed unless its embedded citation identifies Version 1.4, then reads the dnaDerivedData extension to identify each marker and recorded classifier/reference database before joining by occurrenceID to the occurrence core. It keeps the 39 EX2301_D* sample IDs with all three marker rows and consistent sample metadata. public/samebottle/data.json stores the compact result plus source-file, archive and selected-sample SHA-256 values. The source archive SHA-256 is 2677a45f5f4c1907d9f979bc6ba9ae18c5d2ee4555ca454b1d68d6563ac02d09; the v1.4 EML SHA-256 is 153471925f95822c8cdf95d3da7de441d1071b9a5731f8ba7d76ed89682399e0; the source occurrence table SHA-256 is 9098a553ce4a3385ca3f944ec89760a9643fd162eae10b2a0cfaa6b9047721fc; the source DNA-derived table SHA-256 is f6f7110e6721c832fe0e466151cbdcbb83b2bfc726e06fc4117bbb803047a5b3. The page recomputes the canonical subset fingerprint before displaying any results.

The archive's sampleSizeValue / sampleSizeUnit fields describe DNA sequence reads, not a water-volume measurement, and differ by assay. They, organismQuantity and all DNA sequences are deliberately excluded from the shipped subset and export. The reported extraction volume is instead read from dnaDerivedData.samp_vol_we_dna_ext. A marker's recordCount means source occurrence rows, not reads, taxa abundance or a sequencing-depth comparison.

## Exact calculations

Within each sample and chosen rank, the engine groups by the exact (taxonRank, scientificName) string from the source. It records which marker output contains that label and preserves each marker's distinct higherClassification paths. A shared label is only an exact same-rank name string reported in at least two marker outputs; when parent strings differ the page says so. No fuzzy synonym matching, taxonomic tree repair, reference-sequence comparison or biological occurrence inference is performed.

For the default sample EX2301_D01_01W (2023-04-15 18:10:05 UTC, 558.1539917 m), the species-label union is 101 exact names. Four names appear in two marker outputs and none in all three; the remaining 97 are marker-exclusive in this archive slice. Hiding 12S removes 6 labels from the displayed union, hiding 18S removes 87, and hiding COI removes 4. These counts answer what the chosen archive outputs show, not which species would be absent from seawater or which assay is better.

Across the 39 common-marker samples, summed per-sample label-union / shared-label counts are:

| Rank | Label sample-incidences | Same-rank exact names in 2+ markers | Exact names in all 3 |
| --- | ---: | ---: | ---: |
| Species | 3,449 | 42 | 0 |
| Genus | 3,189 | 157 | 0 |
| Family | 1,906 | 116 | 2 |
| Order | 1,263 | 57 | 0 |
| Class | 766 | 119 | 3 |

An incidence is one exact label counted once in one sample's union, even if two assays wrote it. These are finite string-set summaries, not pooled richness or prevalence estimates. They do not correct for marker choice, primer bias, classifier limits, reference-database coverage or sampling design.

One rejected interpretation is documented in the extraction work: the archive also has two 12S source groups, but the ROV and CTD outputs cover different sample IDs; no exact sample-ID-plus-sequence pair was shared between those groups. Their existence therefore does not establish that the same sequences were reclassified by a new pipeline.

## Prior art and limits

This is not an eDNA database or taxonomy browser. The [OBIS eDNA Expeditions dashboard](https://shiny.obis.org/edna-dashboard/) already supports browsing taxonomic levels, samples, locations, target genes and reads. [ranacapa](https://ranacapa.eeb.ucla.edu/) and other established tools visualize uploaded sample/taxon tables, and [Tourmaline 2](https://tourmalinedocs.readthedocs.io/en/latest/quick_start.html) supplies taxonomy-assignment and visualization workflows. Those precedents cover the broad eDNA analysis and display space. Same Bottle deliberately narrows to a single, byte-pinned multi-marker archive, exact within-sample rank/name intersections, marker-specific source IDs, and a visible omission counterfactual. It claims no algorithm novelty, superiority or user-tested value.

The output is a local interpretation aid for a fixed public snapshot. Same-rank name agreement is not confirmation that two amplicons are the same sequence; different labels are not a contradiction; a missing label is not a negative assay result. No contamination, organism presence, local population, biomass, ecosystem condition, conservation, safety or management conclusion is made.
