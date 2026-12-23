# 暗流 / Stillflow

An independent EVERONE local-first lab about choosing a discriminating observation when a stock level does not reveal its flows. It is not a toilet leak diagnosis tool or a claim of learning effectiveness.

## Model

The fictional tank starts at 6 L in a constant 0.06 m² cross-section, giving 10 cm. Four fixed candidate hidden worlds have outflow and, while refill is on, exactly equal inflow: 0, 0.02, 0.08 or 0.16 L/min. Each trial is a new identical initial-state copy. A maintained level only encodes net flow: dV/dt = inflow − outflow. With refill isolated, the model retains nonnegative volume; with dye it assumes a perfectly mixed, constant-volume tank and tracer-free refill. It omits float-valve cycling, changing head pressure, evaporation, adhesion, degradation and noisy instruments. Values are deterministic rounded readings, not probability distributions.

## Experiment protocol

The engine in public/stillflow/engine.mjs exports hypotheses, experimentTypes, simulateObservation, predictExperiment, compatibleHypotheses and sampleSeries. A sample has a fixed synthetic hidden state. Water level, higher-precision level, refill isolation, ideal mixed-tank dye and cumulative branch-meter reading are separate trials from the same initial state. Each observation is compared at its declared instrument step; experiment history only removes models inconsistent with that reading. Starting level and three identical initial level readings deliberately preserve all four candidates. Undo removes one observation; clear resets the synthetic case. Export contains measurements, not live sensor data. There is no storage, upload, account, API or external runtime asset.

The point is not that a level instrument is useless: an increased precision can distinguish changing levels under some regimes. For the explicitly balanced-flow candidates here, every level-only reading remains identical. Only a new observable or changed system can separate them within this ideal model.

## Real-world boundary and prior art

The ten-minute dye example links to current EPA WaterSense maintenance guidance: [home maintenance](https://www.epa.gov/watersense/home-maintenance). EPA's test checks whether dye appears in the bowl; the lab's returned percentage is an ideal mathematical quantity, not a visual color measurement or a diagnosis. This isn't an instruction to modify real plumbing.

The conservation relation is standard. Manchester University publishes a [tank-flow balance](https://personalpages.manchester.ac.uk/staff/david.d.apsley/lectures/hydraulics2/t1.pdf), and NASA's [continuity-equation notes](https://ntrs.nasa.gov/api/citations/19920024954/downloads/19920024954.pdf) independently state mass accumulation as inflow minus outflow. Existing systems-thinking work already has a [bathtub stock-and-flow simulation](https://dmccreary.github.io/systems-thinking/sims/bathtub/), including equal-level/different-flow examples. Stillflow does not claim a novel equation or general method; its experiment is to let someone select sequential tests and preserve all candidate mechanisms still consistent with rounded observations. No user-study result exists.
