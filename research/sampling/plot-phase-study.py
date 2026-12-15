"""Render descriptive phase-sensitivity panels from the validated local JSON."""

import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.patches import Rectangle


ROOT = Path(__file__).resolve().parent
if len(sys.argv) > 1:
    OUTPUT = Path(sys.argv[1]).resolve()
    INPUTS = [Path(value).resolve() for value in sys.argv[2:]]
else:
    OUTPUT = ROOT / "phase-sensitivity.png"
    INPUTS = [ROOT / "phase-study-seed-5a17c0de-v2.json"]
OFFSETS = [0.0, 0.5, 1.0, 1.5]
EXPECTED_SCENARIOS = 60
EXPECTED_RECORDS = 120


def preflight(data: dict) -> None:
    if data.get("records") != EXPECTED_RECORDS or len(data.get("rows", [])) != EXPECTED_RECORDS:
        raise ValueError(f"records expected={EXPECTED_RECORDS}; reported={data.get('records')!r}, actual={len(data.get('rows', []))}")
    scenarios = data.get("scenarios")
    if not isinstance(scenarios, list) or len(scenarios) != EXPECTED_SCENARIOS:
        raise ValueError(f"scenarios expected={EXPECTED_SCENARIOS}; actual={len(scenarios) if isinstance(scenarios, list) else type(scenarios).__name__}")
    flags = data.get("outputPreflight", {})
    if not all(flags.get(key) is True for key in ("compoundIdsUnique", "sourceScenarioReferencesValid",
                                                   "zeroPhaseMatchesExistingGrid", "fairTotalRegretIsNotApplicable")):
        raise ValueError(f"study output preflight flags are incomplete: {flags!r}")
    scenario_ids = [scene.get("id") for scene in scenarios]
    if len(set(scenario_ids)) != EXPECTED_SCENARIOS or any(not isinstance(item, str) for item in scenario_ids):
        raise ValueError(f"scenario IDs are missing or duplicated: {scenario_ids!r}")
    for index, scene in enumerate(scenarios):
        if scene.get("id") != f"synthetic-{index + 1:03d}" or not isinstance(scene.get("zones"), list):
            raise ValueError(f"scenario[{index}] has an unresolved ID or zone list: {scene!r}")
        for zone_index, zone in enumerate(scene["zones"]):
            if not isinstance(zone.get("id"), str) or not all(
                isinstance(zone.get(field), (int, float)) and np.isfinite(zone[field])
                for field in ("x", "z", "width", "depth", "people", "start", "end")
            ):
                raise ValueError(f"scenario[{index}].zones[{zone_index}] has invalid fields: {zone!r}")
    keys = set()
    for index, row in enumerate(data["rows"]):
        key = (row.get("scenarioId"), row.get("objective"))
        if key in keys or key[0] not in set(scenario_ids) or key[1] not in ("total", "fair"):
            raise ValueError(f"row[{index}] has duplicate, unknown, or invalid identity: {key!r}")
        keys.add(key)
        phases = row.get("phaseWinners")
        if not isinstance(phases, list) or len(phases) != 16:
            raise ValueError(f"row[{index}].phaseWinners expected 16 records; actual={phases!r}")
        if row.get("selectedGridIndex") != phases[0].get("winnerIndex"):
            raise ValueError(f"row[{index}] zero phase does not match the production grid winner: {phases[0]!r}")
        for phase_index, phase in enumerate(phases):
            x = OFFSETS[phase_index // len(OFFSETS)]
            z = OFFSETS[phase_index % len(OFFSETS)]
            if phase.get("offsetX") != x or phase.get("offsetZ") != z:
                raise ValueError(f"row[{index}].phaseWinners[{phase_index}] offset mismatch: {phase!r}")
            if row["objective"] == "total":
                value = phase.get("exactRegretPersonHours")
            else:
                loss = phase.get("fairDecisionRegret")
                value = loss.get("leximinFractionLoss") if isinstance(loss, dict) else None
            if not isinstance(value, (int, float)) or not np.isfinite(value) or value < 0:
                raise ValueError(f"row[{index}].phaseWinners[{phase_index}] has invalid objective loss: {phase!r}")
            if row["objective"] == "total" and (not isinstance(row.get("exactBaselinePersonHours"), (int, float))
                or not np.isfinite(row["exactBaselinePersonHours"])):
                raise ValueError(f"row[{index}] has invalid baseline: {row!r}")
    if len(keys) != EXPECTED_RECORDS:
        raise ValueError(f"unique scenario/objective keys expected={EXPECTED_RECORDS}; actual={len(keys)}")


def make_metrics(rows: list[dict], objective: str) -> tuple[np.ndarray, np.ndarray]:
    mean_loss = np.zeros((len(OFFSETS), len(OFFSETS)))
    threshold_share = np.zeros_like(mean_loss)
    subset = [row for row in rows if row["objective"] == objective]
    for xi in range(len(OFFSETS)):
        for zi in range(len(OFFSETS)):
            losses = []
            above_threshold = []
            for row in subset:
                phase = row["phaseWinners"][xi * len(OFFSETS) + zi]
                if objective == "total":
                    loss = phase["exactRegretPersonHours"]
                    above = loss > 0.01 * row["exactBaselinePersonHours"]
                else:
                    loss = 100 * phase["fairDecisionRegret"]["leximinFractionLoss"]
                    above = loss > 1.0
                losses.append(loss)
                above_threshold.append(above)
            mean_loss[zi, xi] = float(np.mean(losses))
            threshold_share[zi, xi] = 100 * float(np.mean(above_threshold))
    return mean_loss, threshold_share


def phase_average_metrics(rows: list[dict]) -> dict[str, float]:
    total_rows = [row for row in rows if row["objective"] == "total"]
    fair_rows = [row for row in rows if row["objective"] == "fair"]
    return {
        "total grid": float(np.mean([row["exactRegretPersonHours"] for row in total_rows])),
        "total 16-phase": float(np.mean([row["phaseAverageExactTotalRegretPersonHours"] for row in total_rows])),
        "fair grid": 100 * float(np.mean([row["fairDecisionRegret"]["leximinFractionLoss"] for row in fair_rows])),
        "fair 16-phase": 100 * float(np.mean([row["phaseAverageFairDecisionRegret"]["leximinFractionLoss"] for row in fair_rows])),
    }


documents = []
for input_path in INPUTS:
    with input_path.open("r", encoding="utf-8") as file:
        document = json.load(file)
    preflight(document)
    documents.append(document)
if not documents:
    raise ValueError("Pass at least one validated study JSON input.")
rows = [row for document in documents for row in document["rows"]]
scenario_count = sum(len(document["scenarios"]) for document in documents)
record_count = len(rows)
if OUTPUT.exists():
    raise FileExistsError(f"Refusing to replace existing figure: {OUTPUT}")

total_mean, total_threshold = make_metrics(rows, "total")
fair_mean_pp, fair_threshold = make_metrics(rows, "fair")
panels = [
    (total_mean, "Total objective: mean exact regret", "Person-hours"),
    (total_threshold, "Total objective: scenarios above 1% baseline", "Scenarios (%)"),
    (fair_mean_pp, "Fair objective: mean first-loss fraction", "Percentage points"),
    (fair_threshold, "Fair objective: scenarios above 1 pp loss", "Scenarios (%)"),
]
summary = phase_average_metrics(rows)

plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9, "axes.titlesize": 10})
figure, axes = plt.subplots(2, 3, figsize=(14.8, 7.6), constrained_layout=True)
for axis, (matrix, title, colorbar_label) in zip(axes.flat[:4], panels):
    image = axis.imshow(matrix, origin="lower", cmap="magma", interpolation="nearest", aspect="equal")
    axis.set_xticks(range(4), [f"{value:g}" for value in OFFSETS])
    axis.set_yticks(range(4), [f"{value:g}" for value in OFFSETS])
    axis.set_xlabel("Grid offset x (m)")
    axis.set_ylabel("Grid offset z (m)")
    axis.set_title(title, loc="left", pad=8)
    axis.add_patch(Rectangle((-0.49, -0.49), 0.98, 0.98, fill=False,
                             edgecolor="#00fff0", linewidth=1.5))
    for yi in range(4):
        for xi in range(4):
            label = f"{matrix[yi, xi]:.2f}" if colorbar_label != "Scenarios (%)" else f"{matrix[yi, xi]:.0f}%"
            axis.text(xi, yi, label, ha="center", va="center", color="white", fontsize=8)
    figure.colorbar(image, ax=axis, shrink=0.83, label=colorbar_label)

summary_axis = axes.flat[4]
summary_axis.bar([0, 1], [summary["total grid"], summary["total 16-phase"]],
                 color=["#b36b4d", "#427f73"], width=0.62, alpha=0.48)
for seed_index, document in enumerate(documents):
    per_seed = phase_average_metrics(document["rows"])
    summary_axis.plot([0, 1], [per_seed["total grid"], per_seed["total 16-phase"]],
                      marker="o", linewidth=1.4, markersize=4, color=f"C{seed_index}",
                      label=document["seed"])
summary_axis.set_xticks([0, 1], ["Single origin", "16-phase mean"])
summary_axis.set_ylabel("Mean exact regret (person-hours)")
summary_axis.set_title("Total objective: phase-averaged scoring", loc="left", pad=8)
for index, value in enumerate([summary["total grid"], summary["total 16-phase"]]):
    summary_axis.text(index, value, f"{value:.3f}", ha="center", va="bottom")
summary_axis.legend(title="Generator seed", frameon=False, fontsize=7)

fair_axis = axes.flat[5]
fair_axis.bar([0, 1], [summary["fair grid"], summary["fair 16-phase"]],
              color=["#b36b4d", "#427f73"], width=0.62, alpha=0.48)
for seed_index, document in enumerate(documents):
    per_seed = phase_average_metrics(document["rows"])
    fair_axis.plot([0, 1], [per_seed["fair grid"], per_seed["fair 16-phase"]],
                   marker="o", linewidth=1.4, markersize=4, color=f"C{seed_index}")
fair_axis.set_xticks([0, 1], ["Single origin", "16-phase mean"])
fair_axis.set_ylabel("Mean leximin first-loss (percentage points)")
fair_axis.set_title("Fair objective: phase-averaged scoring", loc="left", pad=8)
for index, value in enumerate([summary["fair grid"], summary["fair 16-phase"]]):
    fair_axis.text(index, value, f"{value:.3f}", ha="center", va="bottom")

figure.suptitle(
    "Decision sensitivity to a 2 m midpoint grid phase\n"
    f"{scenario_count} synthetic scenarios · {len(documents)} generator seeds · 16 spatial phases",
    fontsize=13,
)
figure.text(
    0.5, -0.012,
    "Cyan outline marks production phase (0,0). Spatial rectangle integration is exact for this sail model; temporal bins remain 30-minute midpoints. "
    "Thresholds are exploratory and were not preregistered.",
    ha="center", fontsize=8,
)
figure.savefig(OUTPUT, dpi=220, bbox_inches="tight")
print(json.dumps({"inputs": [str(path) for path in INPUTS], "output": str(OUTPUT),
                  "scenarios": scenario_count, "records": record_count, "phaseCells": 16,
                  "phaseAverageSummary": summary}, indent=2))
