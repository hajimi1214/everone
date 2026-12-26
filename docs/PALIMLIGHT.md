# 叠照 / Palimlight

One phase screen; two drawn images, at two propagation parameters. `public/palimlight/` is an independent local digital light-field artwork, not an optical device design. The continuous depth view evaluates the propagated complex field, not a crossfade of the two targets. All drawing, iteration and JSON/PNG handoff stay local. No audio, accounts, runtime assets or external service.

## Model and actual output

The grid is fixed at 64×64 and periodic in both axes. Uniform coherent input has `u=exp(iφ)`, so every input cell has amplitude one. The sampled, paraxial Fresnel operator is `Pτ(u)=IFFT(FFT(u)·exp(-iπτ(fx²+fy²)))`, with signed frequencies `k/64`. The dimensionless parameter is analogous to `τ=λz/p²`; no wavelength, physical pixel pitch, screen, finite aperture or experimental distance is specified. Wrap-around, coarse sampling and discretization remain part of the model, not corrected physical errors. The discrete operator preserves total squared magnitude in floating-point arithmetic. This does not establish full continuous-field accuracy or hardware performance.

Each raw target pixel `t∈[0,1]` receives a stated 0.005 intensity floor, then is normalized to the same total energy: `a=sqrt((t+0.005)·4096/Σ(t+0.005))`. A completely blank target therefore means a uniform field, not darkness. Two conflicting targets at the same τ share exactly the same reconstruction and must compromise. At τ=0 every phase screen gives uniform intensity.

The user can compare two explicit searches from the same current phase. The original simultaneous projection propagates to both planes, replaces amplitudes by `a`, retains each phase, backpropagates, averages the complex fields and projects onto the unit circle. It is a heuristic, not a new GS algorithm.

The second path uses real steepest descent on the **same exact objective**, now minimized by the sum of both plane MSEs. For one plane, field `v=Pτ(exp(iφ))`, target `a`, and nonzero `|v|`, the output-amplitude residual derivative is `r=(|v|-a)v/|v|`; the unitary Fresnel adjoint is `P−τ(r)`, and the phase derivative accumulates `(2/4096) Im(conj(exp(iφ))·P−τ(r))` from both planes. A bounded Armijo backtrack accepts only a decreasing step; the solver keeps the best encountered phase and gives the same resumable worker interface as projection. An exactly zero complex output pixel has no differentiable amplitude norm and is rejected. An independent central directional finite difference checks the analytic derivative on an 8×8 case. This is gradient-based numerical optimization, not a priority or global-optimality claim; it can reach a different local outcome and is not interchangeable with projection.

A fixed xorshift32 seed initializes either path; a saved phase can seed either continuation. The visible solver choice is a session-interface setting, not serialized into project JSON. Each path retains its lowest encountered mean of both residuals, including its initial state.

A small method-order screen on this target compared twenty projection steps then eighty gradient steps against one hundred pure-gradient steps at three xorshift seeds. It did not identify a consistently superior hybrid; the extra route is therefore omitted rather than added by feature count. It is not a time-normalized comparison or a statement about other targets.

Each reported residual is `Σ(|Pτ(exp(iφ))|-a)²/4096`, evaluated on the actual retained phase; the optimized sum is the sum of these two residuals. Progress counts iterations attempted, not improvements. On the identical default ring/cross targets at τ=45/125 and seed 137, projection at 20 steps reaches `0.237602 / 0.230127`; gradient at 20 steps reaches `0.269525 / 0.251402`. At 100 steps projection reaches `0.162908 / 0.159982` while gradient reaches `0.150747 / 0.146151`. This demonstrates an iteration-dependent tradeoff on one fixed synthetic pair, not a universal advantage, image-quality rating or user-study finding.

Reconstruction display and its 64×64 PNG use the same fixed per-pixel mapping `I/(1+I)` to 8-bit grey display values at every depth, not per-image auto-contrast. This is an artistic display mapping, not calibrated optical brightness or a physically linear image file. The hue phase map is visualization, not a calibrated spatial-light-modulator or printable fabrication file. JSON saves both target arrays, distances, seed, iteration budget and optional phase; reopening validates the whole file and recomputes readouts. It contains no proof metadata. Invalid or superseded imports must preserve the existing work.

## Neighbours and evidence

- [Fresnel's Hologram plugin](https://github.com/carstenartur/Fresnel/blob/main/docs/plugins/hologram.md) already offers a browser GS workflow, target import, reconstruction, export and recoverable projects. Those capabilities are not a new category. Its checked documentation describes a single-target far-field reconstruction; Palimlight's narrow interaction is jointly drawing two propagation planes and traversing the intervening actual field.
- [Zhou et al., 2015, Multi-Plane Holographic Display with a Uniform 3D Gerchberg–Saxton Algorithm](https://sdl.sjtu.edu.cn/uploadfiles/2016/07/2016070611000808.pdf) is direct multi-plane phase-holography prior art. This implementation does not reproduce that paper's full method, optical setup or experimental results.

No creator study or hardware trial has occurred, and no claim of priority or superiority is made. The artwork earns further work only if direct two-depth authoring and the intermediate interference are valuable in use; more certificates or target presets alone would not establish that.

## Proportionate verification

Seven focused projection tests compare the FFT with an independent complex DFT, check an analytic plane-wave propagation eigenvalue, inverse/group law and energy, reproduce both default residual reductions, expose same-distance incompatibility, resume a saved phase and validate complete detached project data. Four gradient tests check the independent directional derivative, default-example descent, bounded continuation and snapshot noninterference. They verify this finite numerical implementation, not perceptual quality. UI behavior and publication are recorded concisely in `docs/JOURNAL.md`.
