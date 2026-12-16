# Zone-reset versus common-site-origin spatial quadrature

The same four fixed production floor layouts are evaluated with sixteen 1m phase pairs under two spatial integration conventions. Zone-reset phases start the lattice at each activity rectangle's own boundary. Common-site-origin phases use one lattice origin at the scene's (0,0), then clip cells to each zone. Both preserve zone area and use the same 30-minute solar/time samples.

| Scenario | Zone-reset floor phases | Common-origin floor phases | Pass-count difference | Zone-reset worst-group range | Common-origin worst-group range | Mean person-hour difference (global−local) |
|---|---:|---:|---:|---:|---:|---:|
| full-centered | 16/16 | 16/16 | +0 | 7.077–8.203% | 7.077–8.203% | 0.0000 |
| full-shifted | 16/16 | 16/16 | +0 | 8.597–9.581% | 8.597–9.581% | -0.0000 |
| narrow-centered | 5/16 | 5/16 | +0 | 4.356–5.172% | 4.297–5.367% | -0.1174 |
| narrow-shifted | 16/16 | 16/16 | +0 | 6.106–7.156% | 6.242–7.311% | -0.1577 |

The result separates boundary convention from a single per-zone phase interpretation. It remains a numerical quadrature comparison for four related fictional layouts, not an error bound, probability, truth estimate or field validation. Neither convention models temperature, UV, comfort, health or engineering suitability.

Reproduce with a new output file:

```sh
node research/floors/global-grid-phase.mjs --preflight
node research/floors/global-grid-phase.mjs --out research/floors/global-grid-phase-reproduction.json
node research/floors/global-grid-phase.mjs --verify research/floors/global-grid-phase-v1.json
```
