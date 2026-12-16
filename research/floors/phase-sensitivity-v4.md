# Spatial grid-phase sensitivity for a shade floor

Post-hoc mechanism study for the fixed 2m-optimized layout in the narrower-zone case. It enumerates 16 deterministic within-cell x/z phase pairs at each resolution; phase counts are a designed quadrature set, not probabilities or independent samples. All phases preserve each zone's area by clipping edge cells. Time sampling stays at 30 minutes.

The zero-offset custom integrator matched the production analysis at every resolution before other phases were accepted. The optimizer remains fixed; no layout is selected or re-optimized per phase.

| Cell size | Phases meeting the 5% floor | Zero-offset minimum group | Worst-group shade range across phases | Proposal person-hour range |
|---:|---:|---:|---:|---:|
| 0.0625 m | 16/16 | 5.071% | 5.066% to 5.088% | 74.857 to 74.965 |
| 0.03125 m | 16/16 | 5.075% | 5.075% to 5.084% | 74.887 to 74.932 |
| 0.015625 m | 16/16 | 5.079% | 5.078% to 5.081% | 74.894 to 74.935 |

The spread shows sensitivity to sample alignment in this one selected synthetic scene. It does not estimate site-wide error or truth, and the phase distribution has no probability interpretation. Direct-sun-equivalent shade is not temperature, UV, comfort, health or engineering suitability.

Reproduce with a new output path:

```sh
node research/floors/phase-sensitivity.mjs --preflight
node research/floors/phase-sensitivity.mjs --out research/floors/phase-sensitivity-reproduction.json
node research/floors/phase-sensitivity.mjs --verify research/floors/phase-sensitivity-v4.json
```
