# 余白 / Left Unsaid

An independent EVERONE local-first experiment about cross-announcement constraint reasoning. It is not an anonymity guarantee, a disclosure-control certification, a statistical release reviewer, or a tool for real personal data.

## Defined model

The synthetic population contains exactly 12 fictional records. Each record falls into one of eight cells: group A/B, support yes/no and channel X/Y. A population model is a nonnegative integer count for each cell whose sum is 12. An announcement is an exact integer linear count constraint over those cells. The target is another nonzero integer expression over the same cells.

public/leftunsaid/engine.mjs exports cellIds, createExample, validateCase, enumerateCompatible, analyzeCase, addAnnouncement, removeAnnouncement and findLockWitness. The engine enumerates all 50,388 compositions of 12 across 8 cells, then keeps only those satisfying every announcement. It reports the exact compatible count, target-value distribution, minimum/maximum target, uniqueness and up to two detached witnesses: the minimum-target and maximum-target populations when they differ. A result with no compatible population is incompatible in the witness explanation; it is not treated as a unique target.

The seed case announces total support of 7 and leaves A-point support at 0–7 across 8 possible values and 6,720 compatible populations. Adding B-point support of 5 leaves 1,008 compatible populations but forces A-point support to 2. The two witness populations remain different in their cell allocations; only the target expression is locked. These numbers are deterministic synthetic results, not probabilities or estimates.

## Interaction protocol

The page uses a worker for complete enumeration. It shows the announcement stack, exact compatible population count, target values and two target-different witness populations. Catalog announcements can be added once; a compose panel permits a user to create another exact count constraint over selected cells. Undo removes only page-level trial announcements. Invalid imports leave the current model unchanged, and export is a separate JSON file. Nothing is stored, uploaded or populated with names.

When the target is unique, the page says it is unique only within this finite model and current announcements. When announcements are contradictory, it says there is no compatible population rather than displaying a false unique answer. Multiple compatible values do not imply anonymity, and a single compatible value does not identify any person by itself; external knowledge, other releases, rounded counts, sampling error and disclosure rules are outside the model.

## Boundary and prior art

The [UK Government Analysis Function guidance](https://analysisfunction.civilservice.gov.uk/policy-store/statistical-disclosure-control-for-tables-produced-from-surveys/) explicitly discusses checking marginal totals and linked tables so hidden values cannot be recovered by arithmetic. The [Australian Bureau of Statistics DataLab clearance guide](https://www.abs.gov.au/statistics/microdata-tablebuilder/datalab-user-guide/datalab-clearance) describes first and secondary suppression and checks across tables and subpopulations. [Statistics Norway easySdcTable](https://statisticsnorway.github.io/ssb-easysdctable/) and [GaussSuppression](https://github.com/statisticsnorway/ssb-gausssuppression) are existing implementations and precedents. Left Unsaid does not claim novelty for disclosure control, linear constraints, exhaustive enumeration or secondary suppression. Its narrower unresolved hypothesis is interactional: preserving two concrete counterexample populations may help a publisher notice cross-table locking better than reading a static warning. That requires comparison with ordinary explanation and real operator evidence.
