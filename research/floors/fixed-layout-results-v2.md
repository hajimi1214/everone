# Fixed-layout shade-floor sampling experiment

Eight deliberately selected fictional courtyard scenarios; 5% and 7% are exploratory inputs, not recommended standards. All 20 searches are retained. Up to two 6m × 6m facilities; trees additionally searched in default and wider-fractional only. Existing buildings and trees are retained.

Search uses the current optimizeWithShadeFloor at 2m/30min. Only its feasible returned layouts are evaluated, unchanged, through compareResolutions at 2m/1m/0.5m and 30min. Entire input and returned scenes pass validateProject. Strict unrounded >= threshold is used at every resolution. No fine-resolution reoptimization.

Search statuses: {"feasible":17,"infeasible":3,"candidate-limit":0,"no-active-zones":0}. Of 17 coarse-feasible searches, failures are 1/17 (5.9%) at 1m, 1/17 (5.9%) at 0.5m, and 2/17 (11.8%) at either resolution. 2/7 scenarios with coarse-feasible results have at least one fine-resolution failure. These overlapping counts must not be added.

Largest floor shortfall: 0.411111 percentage points in narrower-zones/sail, target 5.000%, 1m, bus-queue: 5.444% at 2m -> 4.589%. Largest per-group 2m-to-fine decrease: 8.333333 percentage points in spring-date/sail, target 5.000%, 1m, older-rest.

| Scenario | Kind | Floor % | Search | Minimum at 2m % | Minimum at 1m % | Minimum at 0.5m % |
|---|---|---:|---|---:|---:|---:|
| default | sail | 5.000 | feasible | 6.300 | 7.700 | 7.656 |
| default | sail | 7.000 | feasible | 7.133 | 8.742 | 8.594 |
| default | tree | 5.000 | feasible | 6.300 | 7.700 | 7.656 |
| default | tree | 7.000 | feasible | 7.362 | 8.408 | 8.276 |
| spring-date | sail | 5.000 | feasible | 27.300 | 26.425 | 26.119 |
| spring-date | sail | 7.000 | feasible | 27.300 | 26.425 | 26.119 |
| winter-date | sail | 5.000 | feasible | 30.769 | 33.654 | 33.207 |
| winter-date | sail | 7.000 | feasible | 30.769 | 33.654 | 33.207 |
| shifted-zones | sail | 5.000 | feasible | 8.750 | 8.750 | 9.275 |
| shifted-zones | sail | 7.000 | feasible | 8.750 | 8.750 | 9.275 |
| narrower-zones | sail | 5.000 | feasible | 5.444 | 4.589 FAIL | 5.017 |
| narrower-zones | sail | 7.000 | infeasible | — | — | — |
| wider-fractional | sail | 5.000 | feasible | 7.017 | 8.806 | 8.668 |
| wider-fractional | sail | 7.000 | feasible | 7.017 | 8.806 | 8.668 |
| wider-fractional | tree | 5.000 | feasible | 7.017 | 8.806 | 8.668 |
| wider-fractional | tree | 7.000 | feasible | 7.017 | 8.806 | 8.668 |
| morning-windows | sail | 5.000 | infeasible | — | — | — |
| morning-windows | sail | 7.000 | infeasible | — | — | — |
| late-windows | sail | 5.000 | feasible | 8.996 | 7.040 | 6.941 |
| late-windows | sail | 7.000 | feasible | 8.996 | 7.040 | 6.941 FAIL |

Limitations: eight related, hand-selected scenarios are not a population sample; thresholds and tree choices are exploratory. Candidate centers are finite and may change with zone geometry. Both fine evaluations remain spatial approximations; neither is ground truth or an error bound. Temporal sampling stays 30min, including partial occupancy bins. Results concern modeled area-average direct-sun-equivalent shade, not individual exposure, temperature, UV, health, or engineering suitability. Same-layout results across thresholds remain separate search records, not independent evidence.

Product implication: label feasibility with its 2m/30min method, then offer a fixed-layout finer-resolution check before treating a floor as stable. Show the failing groups and signed margins. Do not silently add a universal safety margin or change a layout on the basis of these eight cases. A useful next experiment independently refines time sampling and grid phase on prospectively fixed new cases.

The JSON contains complete input scenes, returned search objects/comparisons, per-group baseline/proposal metrics at every evaluated resolution, parameters, source snapshots/SHA-256 and runtimes. Nonfeasible searches have no applicable layout and no fine evaluation. No case is omitted.

Reproduce from repository root with a NEW output name:

```powershell
node research/floors/fixed-layout-sensitivity.mjs --preflight
node research/floors/fixed-layout-sensitivity.mjs --out research/floors/fixed-layout-results-reproduction.json
node research/floors/fixed-layout-sensitivity.mjs --verify research/floors/fixed-layout-results-v2.json
```

JSON and companion Markdown are created exclusively (wx); existing paths are rejected before numerical work. Verification checks source hashes, every stored search/resolution assessment and recomputes feasible fixed-layout comparisons; it does not rerun searches.
