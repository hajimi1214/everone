# Prospective zone-geometry phase and time-step study

Twelve fixed PRNG seeds generate valid, non-overlapping activity-zone geometries. Site, date, buildings, tree crowns, assumed people and schedules stay fixed. Each scenario receives an exhaustive 2m/30min two-sail floor search; every coarse-feasible layout is held fixed across sixteen 1m phases at both 30min and 15min temporal steps. These related fictional scenes are not field samples.

| Scenario (seed) | Generated zone footprints and centers | 2m feasible layouts | 1m phase-robust at 30min | 1m phase-robust at 15min | Production layout: phase pass 30m → 15m; 30m worst shade range |
|---|---|---:|---:|---:|---|
| prospective-zone-1-4e12a001 (seed 0x4e12a001) | older-rest 11×4m @ (42,23.5)m; child-play 8×5m @ (20.5,18.5)m; bus-queue 9×7m @ (19,5)m | 342 | 323/342 | 323/342 | 16/16 → 16/16; 30m worst 26.935–28.173% |
| prospective-zone-2-4e12a002 (seed 0x4e12a002) | older-rest 7×7m @ (9.5,7)m; child-play 7×6m @ (33.5,22.5)m; bus-queue 8×4m @ (10,16)m | 387 | 0/387 | 0/387 | 7/16 → 11/16; 30m worst 3.954–5.740% |
| prospective-zone-3-4e12a003 (seed 0x4e12a003) | older-rest 8×7m @ (12,5.5)m; child-play 7×7m @ (6.5,20)m; bus-queue 10×4m @ (34.5,31)m | 0 | 0/0 | 0/0 | — |
| prospective-zone-4-4e12a004 (seed 0x4e12a004) | older-rest 7×7m @ (8.5,13)m; child-play 8×7m @ (21,21)m; bus-queue 10×4m @ (28.5,14.5)m | 224 | 224/224 | 224/224 | 16/16 → 16/16; 30m worst 11.648–13.213% |
| prospective-zone-5-4e12a005 (seed 0x4e12a005) | older-rest 8×6m @ (15,6)m; child-play 7×4m @ (7,13)m; bus-queue 10×4m @ (23,32)m | 143 | 122/143 | 130/143 | 16/16 → 16/16; 30m worst 30.937–33.060% |
| prospective-zone-6-4e12a006 (seed 0x4e12a006) | older-rest 11×4m @ (7,3.5)m; child-play 11×7m @ (19,17.5)m; bus-queue 7×6m @ (29,15.5)m | 240 | 240/240 | 240/240 | 16/16 → 16/16; 30m worst 23.354–24.792% |
| prospective-zone-7-4e12a007 (seed 0x4e12a007) | older-rest 7×6m @ (29,29)m; child-play 9×5m @ (6,13)m; bus-queue 7×6m @ (17,22.5)m | 0 | 0/0 | 0/0 | — |
| prospective-zone-8-4e12a008 (seed 0x4e12a008) | older-rest 8×5m @ (4,5)m; child-play 7×5m @ (16.5,12.5)m; bus-queue 7×5m @ (29.5,20.5)m | 108 | 108/108 | 108/108 | 16/16 → 16/16; 30m worst 18.050–19.300% |
| prospective-zone-9-4e12a009 (seed 0x4e12a009) | older-rest 11×5m @ (7.5,17.5)m; child-play 8×6m @ (34,14)m; bus-queue 9×4m @ (8.5,13)m | 1305 | 230/1305 | 230/1305 | 16/16 → 16/16; 30m worst 15.980–22.045% |
| prospective-zone-10-4e12a00a (seed 0x4e12a00a) | older-rest 9×4m @ (43.5,17.5)m; child-play 9×7m @ (30.5,26)m; bus-queue 9×7m @ (27,12.5)m | 0 | 0/0 | 0/0 | — |
| prospective-zone-11-4e12a00b (seed 0x4e12a00b) | older-rest 8×4m @ (20.5,22.5)m; child-play 11×4m @ (22,28)m; bus-queue 9×7m @ (5.5,8.5)m | 140 | 140/140 | 140/140 | 16/16 → 16/16; 30m worst 47.301–51.389% |
| prospective-zone-12-4e12a00c (seed 0x4e12a00c) | older-rest 11×5m @ (13.5,10.5)m; child-play 10×5m @ (29,3)m; bus-queue 7×5m @ (19,15.5)m | 108 | 64/108 | 72/108 | 16/16 → 16/16; 30m worst 14.524–17.590% |

Reproduce with a new output path:

```sh
node research/floors/prospective-zone-geometry.mjs --preflight
node research/floors/prospective-zone-geometry.mjs --out research/floors/prospective-zone-geometry-reproduction.json
node research/floors/prospective-zone-geometry.mjs --verify research/floors/prospective-zone-geometry-v3.json
```
