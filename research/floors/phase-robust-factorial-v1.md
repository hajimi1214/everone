# Footprint × translation phase-sensitivity factorial

Four related synthetic geometries cross two footprint scales (1.0, 0.75) with two center translations ((0,0), (+0.75m,+0.5m)). Each receives an exhaustive 2m/30min search over 8,001 layouts; every coarse-feasible layout is evaluated unchanged at sixteen 1m within-cell phase pairs. The transformations were selected from earlier post-hoc exploration, so this is a mechanism decomposition, not independent validation.

| Cell | Footprint scale | Center translation x,z (m) | 2m-feasible layouts | 1m phase-robust layouts | Production layout: phases passing; worst shade range |
|---|---:|---:|---:|---:|---|
| full-centered | 1 | 0, 0 | 456 | 396 | 16/16; 7.077–8.203% |
| full-shifted | 1 | 0.75, 0.5 | 418 | 418 | 16/16; 8.597–9.581% |
| narrow-centered | 0.75 | 0, 0 | 272 | 0 | 5/16; 4.356–5.172% |
| narrow-shifted | 0.75 | 0.75, 0.5 | 289 | 289 | 16/16; 6.106–7.156% |

The sixteen phases are designed perturbations without probability interpretation. The comparison isolates these two input transformations only within this fictional courtyard, current 6m sail, 2m candidate centers, 5% floor and 30-minute time integration. It does not justify a population rate, universal margin, field truth or claims about temperature, UV, health, comfort or engineering suitability.

Reproduce with a new output file:

```sh
node research/floors/phase-robust-factorial.mjs --preflight
node research/floors/phase-robust-factorial.mjs --out research/floors/phase-robust-factorial-reproduction.json
node research/floors/phase-robust-factorial.mjs --verify research/floors/phase-robust-factorial-v1.json
```
