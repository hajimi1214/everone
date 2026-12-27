# 火点不是火灾数 / Hotspot Ledger

## The work

This is a local, auditable evidence-grouping instrument at public/hotspotledger/index.html. It freezes NASA FIRMS's official VIIRS/S-NPP sample CSV for 2023-07-12, verifies the downloaded bytes against a SHA-256 manifest, and keeps three counts separate:

1. raw thermal-anomaly detection rows;
2. observation-minute/satellite combinations, identified by date, UTC minute label and satellite code (not passes, overpasses or instantaneous simultaneous observations);
3. candidate event groups formed by an explicit time-window and geographic-radius connected-component rule.

The visitor can change the per-edge rule between 0/10/30/60 minutes and 0.5/1/2/5 km. Each candidate group exposes its member-row count, center, UTC time span, maximum and summed source FRP fields, confidence classes and source row IDs. The sample's `confidence=l/n/h` are low/nominal/high quality classes, not event probabilities. FRP is a pixel-level power estimate; this work's group maximum and sum are descriptive source-field summaries, not a single-time group power or integrated energy. A local detail plot draws a spanning tree of valid pairwise connections; both the source-row and exact-edge tables are paged without dropping members. Enter any CSV line number to find its group and keep following that same detection after a rule change. The before/after comparison counts exact unchanged memberships, old groups now spanning several new groups, and new groups combining several old groups. This is candidate-group lineage over identical source rows, not inferred fire-incident lineage. Temporary group IDs are not persistent event identities. JSON export preserves the source identity, rule, every group and each connectivity tree.

Distance is a great-circle calculation on a sphere with radius 6371 km. A 3D Cartesian spatial hash only screens pairs; exact spherical distance and absolute UTC-minute differences decide each edge. Every valid edge has time difference at most the selected window and distance at most the selected radius. Connected components use transitive closure: A–B and B–C can join three rows even when A–C fails either limit. The group-wide time span and geographic extent are therefore not bounded by the pairwise controls. A tree proves internal connectivity, not that the grouping is physically meaningful; maximal membership follows from rerunning the grouping algorithm, not the tree alone.

Source record IDs are zero-based, so ID + 2 is the CSV line number including its header. The original, unchanged CSV and the manifest are explicit downloads. Summed FRP is only a sum of instantaneous source fields in MW, not energy, integrated output, a deduplicated fire total or a propagation estimate. The local point-and-tree drawing is an unfolded latitude/longitude display, not a survey map.

## Why it exists

FIRMS maps are excellent for locating active-fire and thermal-anomaly detections, but a map dot is easy to read as a confirmed fire. The useful new operation here is not another map: it is the visible conversion from detection rows to a candidate grouping, with the conversion rule in the foreground and the source rows still recoverable. Changing the rule changes only the grouping, never the frozen source.

NASA states that a detection can represent a small intense fire or a wider burning area within a pixel, and that cloud/smoke and other heat sources create missed detections and false alarms. This work therefore never calls a group a fire, fire perimeter, burned area or safety signal. It is an evidence ledger for reading how much a conclusion depends on a grouping rule.

## Source and limits

- Source: [NASA FIRMS sample VIIRS S-NPP CSV](https://firms.modaps.eosdis.nasa.gov/content/notebooks/sample_viirs_snpp_071223.csv), described by the [FIRMS Data Academy](https://firms.modaps.eosdis.nasa.gov/content/academy/).
- The bundled sample has 74,605 rows, one acquisition date, the `N` S-NPP satellite code and 14 file columns. Recorded UTC minutes span 00:03–19:50; this is not a full day. The `version` column contains 69,507 `2.0NRT` and 5,098 `2.0URT` records; future processing may replace those products, so rediscovery is not guaranteed to produce these exact bytes. The app checks byte length and SHA-256 before enabling analysis. The sample has no source `type` field.
- The official FIRMS teaching walkthrough explicitly identifies the sample day as July 12, 2023. The CSV date was checked directly rather than inferred from the ambiguous `071223` portion of the filename. See [NASA FIRMS data-ingest tutorial](https://firms.modaps.eosdis.nasa.gov/content/academy/data_ingest/firms_data_ingest.html) and the official [VIIRS Collection 2 field definitions](https://modaps.modaps.eosdis.nasa.gov/services/about/products/viirs-land-c2-nrt/vnp14imgtdl_nrt.html).
- The spatial radius and time window are deliberately user-facing heuristics. They are not NASA event definitions and do not recover hidden fire boundaries.
- The page does not bundle basemaps, NASA logos, remote runtime assets or API credentials. NASA/FIRMS links and data-boundary notices remain visible.
- NASA science-data licensing and the official warning boundary are recorded through [NASA Science Data Portal licensing](https://science.data.nasa.gov/about/license) and [FIRMS map documentation](https://firms.modaps.eosdis.nasa.gov/map/).

## Current boundary

This is a fixed-source evidence instrument, not a live fire-monitoring service. It does not issue alerts or recommendations. Agriculture burning can be genuine detection without being wildfire; this source has no `type` column to distinguish that. NASA's separate Fire Events Data Suite warns that event clustering can combine incidents identified separately by agencies or split one incident. That warning motivates skepticism about event identity but does not certify this work's different connectivity rule: [NASA FEDS explanation](https://gis.earthdata.nasa.gov/portal/rest/services/FireTracking/Fire_Events_Data_Suite_New_Fire_Pixels_nrt/MapServer). A future extension would need a stronger reason than adding another CSV; the next worthwhile evidence would be an independently licensed multi-date slice where the grouping rule changes an interpretable question.
