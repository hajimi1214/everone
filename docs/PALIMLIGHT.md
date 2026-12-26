# 叠照 / Palimlight

One phase screen; two drawn images, at two propagation parameters. `public/palimlight/` is an independent local digital light-field artwork, not an optical device design. The continuous depth view evaluates the propagated complex field, not a crossfade of the two targets. All drawing, iteration and JSON/PNG handoff stay local. No audio, accounts, runtime assets or external service.

## Model and actual output

The grid is fixed at 64×64 and periodic in both axes. Uniform coherent input has `u=exp(iφ)`, so every input cell has amplitude one. The sampled, paraxial Fresnel operator is `Pτ(u)=IFFT(FFT(u)·exp(-iπτ(fx²+fy²)))`, with signed frequencies `k/64`. The dimensionless parameter is analogous to `τ=λz/p²`; no wavelength, physical pixel pitch, screen, finite aperture or experimental distance is specified. Wrap-around, coarse sampling and discretization remain part of the model, not corrected physical errors. The discrete operator preserves total squared magnitude in floating-point arithmetic. This does not establish full continuous-field accuracy or hardware performance.

Each raw target pixel `t∈[0,1]` receives a stated 0.005 intensity floor, then is normalized to the same total energy: `a=sqrt((t+0.005)·4096/Σ(t+0.005))`. A completely blank target therefore means a uniform field, not darkness. Two conflicting targets at the same τ share exactly the same reconstruction and must compromise. At τ=0 every phase screen gives uniform intensity.

Each iteration propagates the current unit-amplitude screen to both target planes, replaces amplitudes by `a`, retains each phase, backpropagates, averages the two complex fields and projects back onto the unit circle. A fixed xorshift32 seed initializes phase; a saved phase can instead seed a continuation. This is a simultaneous projection heuristic, not convex optimization, an exact inverse, a new GS algorithm or a proof of global optimality. It may stall, improve one plane at the expense of the other or fail to resemble an arbitrary drawing. The worker retains the lowest encountered **mean of both residuals**, including its initial state.

Each reported residual is `Σ(|Pτ(exp(iφ))|-a)²/4096`, evaluated on the actual retained phase. Progress counts iterations attempted, not improvements. The default ring/cross pair at τ=45/125 and seed 137 changes residuals from `1.0931063942 / 1.1072293002` to `0.1629080067 / 0.1599824262` in 100 iterations on the recorded implementation; these are numerical examples, not image-quality or user-study findings.

Reconstruction display and its 64×64 PNG use the same fixed per-pixel mapping `I/(1+I)` to 8-bit grey display values at every depth, not per-image auto-contrast. This is an artistic display mapping, not calibrated optical brightness or a physically linear image file. The hue phase map is visualization, not a calibrated spatial-light-modulator or printable fabrication file. JSON saves both target arrays, distances, seed, iteration budget and optional phase; reopening validates the whole file and recomputes readouts. It contains no proof metadata. Invalid or superseded imports must preserve the existing work.

## Neighbours and evidence

- [Fresnel's Hologram plugin](https://github.com/carstenartur/Fresnel/blob/main/docs/plugins/hologram.md) already offers a browser GS workflow, target import, reconstruction, export and recoverable projects. Those capabilities are not a new category. Its checked documentation describes a single-target far-field reconstruction; Palimlight's narrow interaction is jointly drawing two propagation planes and traversing the intervening actual field.
- [Zhou et al., 2015, Multi-Plane Holographic Display with a Uniform 3D Gerchberg–Saxton Algorithm](https://sdl.sjtu.edu.cn/uploadfiles/2016/07/2016070611000808.pdf) is direct multi-plane phase-holography prior art. This implementation does not reproduce that paper's full method, optical setup or experimental results.

No creator study or hardware trial has occurred, and no claim of priority or superiority is made. The artwork earns further work only if direct two-depth authoring and the intermediate interference are valuable in use; more certificates or target presets alone would not establish that.

## Proportionate verification

Seven focused tests compare the FFT with an independent complex DFT, check an analytic plane-wave propagation eigenvalue, inverse/group law and energy, reproduce both default residual reductions, expose same-distance incompatibility, resume a saved phase and validate complete detached project data. They verify this finite numerical implementation, not perceptual quality. UI behavior and publication are recorded concisely in `docs/JOURNAL.md`.
