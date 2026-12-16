# Spatial grid-phase sensitivity for a shade floor

Post-hoc mechanism study for the fixed 2m-optimized layout in the narrower-zone case. It enumerates 16 deterministic within-cell x/z phase pairs at each resolution; phase counts are a designed quadrature set, not probabilities or independent samples. All phases preserve each zone's area by clipping edge cells. Time sampling stays at 30 minutes.

The zero-offset custom integrator matched the production analysis at every resolution before other phases were accepted. The optimizer remains fixed; no layout is selected or re-optimized per phase.

| Cell size | Phases meeting the 5% floor | Zero-offset minimum group | Worst-group shade range across phases | Proposal person-hour range |
|---:|---:|---:|---:|---:|
| 2 m | 4/16 | 5.444% | 2.411% to 5.444% | 72.828 to 75.415 |
| 1 m | 5/16 | 4.589% | 4.356% to 5.172% | 73.936 to 74.855 |
| 0.5 m | 8/16 | 5.017% | 4.851% to 5.211% | 74.297 to 75.190 |
| 0.25 m | 14/16 | 5.036% | 4.973% to 5.131% | 74.586 to 75.083 |
| 0.125 m | 16/16 | 5.099% | 5.041% to 5.104% | 74.789 to 75.036 |
| 0.0625 m | 16/16 | 5.071% | 5.066% to 5.088% | 74.857 to 74.965 |

The spread shows sensitivity to sample alignment in this one selected synthetic scene. It does not estimate site-wide error or truth, and the phase distribution has no probability interpretation. Direct-sun-equivalent shade is not temperature, UV, comfort, health or engineering suitability.

Reproduce with a new output path:

```sh
node research/floors/phase-sensitivity.mjs --preflight
node research/floors/phase-sensitivity.mjs --out research/floors/phase-sensitivity-reproduction.json
node research/floors/phase-sensitivity.mjs --verify research/floors/phase-sensitivity-v3.json
```
