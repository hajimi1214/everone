# 静隙 / Quietseam

An independent EVERONE local-first scheduling experiment about preserving a continuous empty interval without deleting the work that surrounds it. It is not an acoustic simulator, a health recommendation, a noise-compliance tool or evidence that a longer gap improves comfort.

## Defined model

The scene has one shared resource, a finite horizon in minutes, and at most twelve non-preemptive events. Each event has an ID, label, duration, release time, deadline and current start. The current scene must fit its own windows and contain no overlapping half-open intervals; touching endpoints are legal. The requested quiet interval is an open slot in this schedule, not a measurement of actual sound.

public/quietseam/engine.mjs exports validateScene, analyzeSchedule, reserveQuiet and createExample. validateScene validates the complete input and returns a detached whitelist scene. analyzeSchedule returns total busy time, total quiet time, the longest quiet interval and all quiet intervals. reserveQuiet either returns a detached feasible witness or returns infeasible with a minimum-cardinality jointly blocking subset under this exact model. A blocking subset does not mean each task individually blocks the gap.

The solver uses subset dynamic programming. For each completed task subset it keeps the earliest possible finish. It appends an unscheduled task at the later of that finish and its release time; if the placement crosses the requested gap, it moves the task to the gap end; it accepts only placements ending by the task deadline. This is an exact finite continuous-time model for the declared release/deadline constraints, not a time-grid approximation. The returned witness is an earliest-completion witness, not a minimum-displacement or nearest-to-current rearrangement.

## Interaction protocol

The UI lets a user drag the requested empty band, use bounded keyboard-friendly range controls, or edit a complete task table. It first shows the current schedule and a candidate schedule; applying is explicit and reversible in the current page. The same task IDs, durations and windows remain in a pure rearrangement. If a user changes task conditions, the whole scene is validated before replacing the active one. Invalid import leaves the active scene and preview untouched. Export is a separate JSON file; there is no storage, upload, account or audio asset.

The open fictional example has four one-minute tasks at 0, 3, 6 and 9 minutes over a twelve-minute horizon. A requested gap from 4 to 12 leaves total quiet time at 8 minutes but changes the longest quiet interval from 2 to 8 minutes. The constrained example has two two-minute tasks in [0,6] and two in [6,12]; a requested gap from 2 to 5 returns the first two tasks as a minimum jointly blocking set. These are constructed witnesses, not field evidence.

## Boundary and prior art

The US National Park Service [sound impact assessment](https://www.nps.gov/subjects/sound/rm47-part-5-impact.htm) reports noise-free interval measures alongside audibility measures; that does not make this browser model a sound measurement or an urban threshold. [AcousticRecord](https://github.com/dbetchkal/AcousticRecord) and [NoiseModelling](https://github.com/Universite-Gustave-Eiffel/NoiseModelling) are existing sound interval/simulation projects. Quietseam does not claim novelty for interval metrics, scheduling, subset dynamic programming or audio modeling. Its unresolved hypothesis is narrower: directly shaping a requested empty interval may help someone understand the constraints of rearrangement better than dragging event bars. A comparison with ordinary event-bar editing and real operator feedback would be needed to support that claim.
