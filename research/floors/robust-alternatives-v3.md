# Robust alternatives to a coarse-feasible shade floor

Post-hoc follow-up for the preselected narrower-zone variant: 8001 same-center-set layouts were exhaustively checked against a 5% threshold at 2m, 1m and 0.5m spatial sampling (30-minute time step). This is a diagnostic of one selected case, not independent validation.

At 2m, 272 layouts were feasible. Of these, 272 missed at 1m and 0 missed at 0.5m; 272 missed at at least one fine size. Layouts meeting all three resolutions: **0**.

The 2m-only optimum uses 2 facilities and yields 73.6938 direct-sun person-hours. No layout in this finite candidate set met the floor at every resolution.

No robust alternative exists in this finite candidate set; the table shows the 2m-only optimizer result for diagnosis.

| Resolution | Total direct-sun person-hours | Per-group shade and margin to target |
|---|---:|---|
| 2 m | 73.6938 | 老人休憩 68.056% (+63.056 pp); 儿童游戏 60.897% (+55.897 pp); 公交候车 5.444% (+0.444 pp) |
| 1 m | 74.7711 | 老人休憩 65.278% (+60.278 pp); 儿童游戏 61.218% (+56.218 pp); 公交候车 4.589% (-0.411 pp) |
| 0.5 m | 74.3671 | 老人休憩 65.972% (+60.972 pp); 儿童游戏 61.218% (+56.218 pp); 公交候车 5.017% (+0.017 pp) |

The table reports modeled area-average direct-sun-equivalent shade. It does not represent ground truth, individual trajectories, temperature, UV dose, health, comfort or engineering suitability. Candidate positions, time sampling and scenario were held to the production method; no finer-resolution re-optimization or layout extension was attempted.

Reproduce from the repository root (choose a new output name):

```sh
node research/floors/robust-alternatives.mjs --preflight
node research/floors/robust-alternatives.mjs --out research/floors/robust-alternatives-reproduction.json
node research/floors/robust-alternatives.mjs --verify research/floors/robust-alternatives-v3.json
```
