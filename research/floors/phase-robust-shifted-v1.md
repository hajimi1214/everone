# Shifted-zone phase-robust transfer check

This post-hoc transfer check shifts all activity centers +0.75m east and +0.5m south. The 2m/30min floor optimizer selects a fixed two-sail layout; that layout is assessed at sixteen predeclared 1m grid phases. The same pair is then held fixed while each of 125 candidate centers is tested for one additional sail. This is a second synthetic variant, not independent real-site validation.

The fixed two-sail proposal passes **16/16** phases. At 2m it reduces total direct-sun exposure by 48.363 person-hours. Adding a third sail yields 125 positions that pass all phases; the lowest 2m total-exposure robust placement is (31.75, 14.5), with 73.617 person-hours.

| 1m grid phase (x,z) in cell fractions | Worst-group shade | Result |
|---|---:|---|
| 0, 0 | 0.087500 | pass |
| 0, 0.25 | 0.089250 | pass |
| 0, 0.5 | 0.090125 | pass |
| 0, 0.75 | 0.091875 | pass |
| 0.25, 0 | 0.089250 | pass |
| 0.25, 0.25 | 0.091109 | pass |
| 0.25, 0.5 | 0.089031 | pass |
| 0.25, 0.75 | 0.091328 | pass |
| 0.5, 0 | 0.090125 | pass |
| 0.5, 0.25 | 0.092969 | pass |
| 0.5, 0.5 | 0.093188 | pass |
| 0.5, 0.75 | 0.085969 | pass |
| 0.75, 0 | 0.091437 | pass |
| 0.75, 0.25 | 0.095703 | pass |
| 0.75, 0.5 | 0.095813 | pass |
| 0.75, 0.75 | 0.087719 | pass |

Phase samples are designed perturbations, not probabilities or confidence intervals. Fine spatial sampling does not validate solar geometry, 30m temporal quadrature, activity counts/schedules, field geometry, comfort or health. All conclusions remain conditional on this model and the explicitly selected candidate set.

Reproduce with a new output name:

```sh
node research/floors/phase-robust-shifted.mjs --preflight
node research/floors/phase-robust-shifted.mjs --out research/floors/phase-robust-shifted-reproduction.json
node research/floors/phase-robust-shifted.mjs --verify research/floors/phase-robust-shifted-v1.json
```
