import os
import sys
import csv
import json
import platform
from datetime import datetime, timezone

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from evaluation.experiments import (
    evaluate_satellite_segmentation_synthetic,
    run_historical_backtest,
    run_weight_sensitivity,
    run_weather_fault_injection,
    run_api_load_test,
)


def _plot_confusion_matrix(clf_metrics: dict, out_path: str) -> None:
    cm = np.array(clf_metrics["confusion_matrix"])
    labels = clf_metrics["labels"]
    fig, ax = plt.subplots(figsize=(5.5, 4.5))
    im = ax.imshow(cm, cmap="Blues")
    ax.set_xticks(range(len(labels)))
    ax.set_yticks(range(len(labels)))
    ax.set_xticklabels(labels)
    ax.set_yticklabels(labels)
    ax.set_xlabel("Predicted Category")
    ax.set_ylabel("Expected Benchmark Category")
    ax.set_title("Backtest Confusion Matrix (Synthetic Benchmark)")
    for i in range(len(labels)):
        for j in range(len(labels)):
            ax.text(j, i, str(cm[i, j]), ha="center", va="center", color="black")
    fig.colorbar(im, ax=ax)
    fig.tight_layout()
    fig.savefig(out_path, dpi=140)
    plt.close(fig)


def _plot_weight_sensitivity(sens: dict, out_path: str) -> None:
    drivers = list(sens["max_abs_delta_by_factor"].keys())
    deltas = [sens["max_abs_delta_by_factor"][k] for k in drivers]
    fig, ax = plt.subplots(figsize=(7, 4))
    ax.barh(drivers, deltas, color="#0D8A5E")
    ax.set_xlabel("Max |Risk Score Delta| (pts) under +/-0.10 Weight Perturbation")
    ax.set_title("Phase 3 Risk-Weight Sensitivity Analysis (OAT)")
    fig.tight_layout()
    fig.savefig(out_path, dpi=140)
    plt.close(fig)


def _plot_api_latency(load_res: dict, out_path: str) -> None:
    lat = load_res["latency_ms"]
    names = ["p50 (Median)", "p95", "p99", "Max"]
    vals = [lat["p50"], lat["p95"], lat["p99"], lat["max"]]
    fig, ax = plt.subplots(figsize=(6, 4))
    ax.bar(names, vals, color=["#10b981", "#38bdf8", "#f59e0b", "#ef4444"])
    ax.set_ylabel("Latency (ms)")
    ax.set_title(f"Read-Only API Load Test ({load_res['total_requests']} reqs, c={load_res['concurrency']})")
    fig.tight_layout()
    fig.savefig(out_path, dpi=140)
    plt.close(fig)


def main() -> None:
    eval_dir = os.path.dirname(os.path.abspath(__file__))
    results_dir = os.path.join(eval_dir, "results")
    os.makedirs(results_dir, exist_ok=True)

    run_ts = datetime.now(timezone.utc).isoformat()
    sat_res = evaluate_satellite_segmentation_synthetic(seed=42)
    bt_res = run_historical_backtest()
    sens_res = run_weight_sensitivity()
    fault_res = run_weather_fault_injection()
    load_res = run_api_load_test(total_requests=60, concurrency=6)

    # Save JSON summary (excluding raw_latencies array from concise report if huge, keep in JSON)
    summary = {
        "generated_at": run_ts,
        "python_version": platform.python_version(),
        "platform": platform.platform(),
        "seed": 42,
        "satellite_segmentation": sat_res,
        "historical_backtest": bt_res,
        "weight_sensitivity": sens_res,
        "weather_fault_injection": fault_res,
        "api_load_test": load_res,
    }
    json_path = os.path.join(results_dir, "evaluation_summary.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    # Save CSV for weight sensitivity
    csv_path = os.path.join(results_dir, "weight_sensitivity.csv")
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=["perturbed_factor", "delta", "new_weight", "risk_score", "score_delta", "risk_category", "category_changed"],
        )
        writer.writeheader()
        writer.writerows(sens_res["perturbations"])

    # Generate measured plots
    _plot_confusion_matrix(bt_res["classification_metrics"], os.path.join(results_dir, "confusion_matrix.png"))
    _plot_weight_sensitivity(sens_res, os.path.join(results_dir, "weight_sensitivity.png"))
    _plot_api_latency(load_res, os.path.join(results_dir, "api_latency_percentiles.png"))

    # Generate Markdown report
    md_path = os.path.join(eval_dir, "EVALUATION_REPORT.md")
    md = f"""# GeoSense Phase 10 — Evaluation & Robustness Report

- **Generated At (UTC):** `{run_ts}`
- **Python / Platform:** `{platform.python_version()}` / `{platform.platform()}`
- **Random Seed:** `42`
- **Artifacts:** `results/evaluation_summary.json`, `results/weight_sensitivity.csv`, `results/confusion_matrix.png`, `results/weight_sensitivity.png`, `results/api_latency_percentiles.png`

## 1. Dataset Provenance & Limitations
- **Model Checkpoints Present:** `backend/model_weights/last.ckpt` (Prithvi-EO-2.0-300M) and `backend/model_weights/multimodal_stage2.pth` (Phase 2).
- **Ground-Truth Limitation:** No official GSI/NDMA landslide event inventory or labeled Sentinel-2 landslide test masks are bundled in this repository. Satellite segmentation and historical backtesting results below use **explicitly labeled synthetic/curated fixtures** and must **not** be interpreted as real-world predictive accuracy.

## 2. Satellite Segmentation Evaluation (Synthetic Fixture)
- **Dataset:** `{sat_res['dataset_id']}` (threshold={sat_res['threshold_selected']})
- **Aggregate Metrics:** IoU=`{sat_res['aggregate']['iou']}`, Precision=`{sat_res['aggregate']['precision']}`, Recall=`{sat_res['aggregate']['recall']}`, F1=`{sat_res['aggregate']['f1_score']}`

## 3. Historical Backtesting (Curated Benchmark, Zero Temporal Leakage)
- **Dataset:** `{bt_res['dataset_id']}` ({len(bt_res['events'])} episodes)
- **Hit Rate (HIGH/CRITICAL):** `{bt_res['hit_rate_high_or_critical']}` | **False Alarm Rate:** `{bt_res['false_alarm_rate']}`
- **Macro F1:** `{bt_res['classification_metrics']['macro_f1']}` | **Accuracy:** `{bt_res['classification_metrics']['accuracy']}`

## 4. Risk-Weight Sensitivity Analysis (OAT +/-0.05, +/-0.10)
- **Baseline Output:** score=`{sens_res['baseline_output']['score']}` (`{sens_res['baseline_output']['category']}`)
- **Top Sensitivity Driver:** `{sens_res['top_sensitivity_driver']}`
- **Category Flips Observed:** `{sens_res['category_flips_count']}` across `{len(sens_res['perturbations'])}` perturbations

## 5. Weather-Provider Fault Injection
- **Scenarios Passed:** `{fault_res['passed_scenarios']}/{fault_res['total_scenarios']}` (invalid coords, timeout, connect error, HTTP 429/500, malformed JSON, missing weather -> `INSUFFICIENT_DATA`, transient recovery)

## 6. API Load Test (Read-Only In-Process TestClient)
- **Requests:** `{load_res['total_requests']}` (concurrency={load_res['concurrency']})
- **Success Rate:** `{load_res['success_rate']*100:.1f}%` ({load_res['error_count']} errors)
- **Throughput:** `{load_res['throughput_rps']} req/s`
- **Latency (ms):** p50=`{load_res['latency_ms']['p50']}`, p95=`{load_res['latency_ms']['p95']}`, p99=`{load_res['latency_ms']['p99']}`, max=`{load_res['latency_ms']['max']}`
"""
    with open(md_path, "w", encoding="utf-8") as f:
        f.write(md)

    print(f"Phase 10 evaluation complete. Report written to {md_path}")


if __name__ == "__main__":
    main()
