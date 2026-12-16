# Phase-robust alternatives at one finer resolution

All 272 layouts that passed the aligned 2m 5% search in the narrower-zone scenario were checked at 1m across the same 16 predeclared phase pairs. The layout was fixed across phases; no phase-specific optimization was used.

Layouts passing all 16 1m phases: **0**. Best worst-phase minimum shade among these layouts: 4.356%. The phase counts are a designed quadrature set, not probabilities.

| Number of 1m phases meeting the floor | Layouts |
|---:|---:|
| 5/16 | 272 |

The production-selected layout indices [63,101] passed 5/16 phases; its worst-group shade ranged from 4.356% to 5.172%. Outcomes by phase pair: 0,0:fail; 0,0.25:fail; 0,0.5:fail; 0,0.75:fail; 0.25,0:fail; 0.25,0.25:pass; 0.25,0.5:pass; 0.25,0.75:pass; 0.5,0:fail; 0.5,0.25:fail; 0.5,0.5:fail; 0.5,0.75:fail; 0.75,0:fail; 0.75,0.25:pass; 0.75,0.5:pass; 0.75,0.75:fail.

Adding one third sail while retaining the production pair was screened at all 125 candidate centers. Positions meeting the 1m floor in every phase: **25**; the lowest 2m person-hour robust placement is at (28.5, 14).

This result concerns one selected fictional geometry, a finite candidate set, one 5% threshold and 1m phase perturbations. It is not a site-wide failure rate, an error bound, or evidence that a phase passing estimate is physically true. Finer spatial quadrature does not validate solar geometry, the 30m time step, occupancy assumptions or site inputs.

Reproduce with a new output file and verify this archived result:

```sh
node research/floors/phase-robust-layouts.mjs --preflight
node research/floors/phase-robust-layouts.mjs --out research/floors/phase-robust-layouts-reproduction.json
node research/floors/phase-robust-layouts.mjs --verify research/floors/phase-robust-layouts-v3.json
```
