import os
import sys
import numpy as np
import pytest

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from evaluation.metrics import compute_segmentation_metrics, compute_classification_metrics
from evaluation.experiments import (
    evaluate_satellite_segmentation_synthetic,
    run_historical_backtest,
    run_weight_sensitivity,
    run_weather_fault_injection,
    run_api_load_test,
)


def test_segmentation_metrics_with_nodata_and_imbalance():
    gt = np.array([[0, 0, 1, 1], [0, 0, 1, 0], [0, 0, 0, 0]], dtype=np.float32)
    pred = np.array([[0, 1, 1, 1], [0, 0, 0, 0], [1, 0, 0, 0]], dtype=np.float32)
    valid = np.array([[True, True, True, True], [True, True, True, True], [False, True, True, True]])

    res = compute_segmentation_metrics(pred, gt, valid_mask=valid)
    assert res["excluded_nodata_pixels"] == 1
    # Valid pixels: TP=2, FP=1 (row 0 col 1; row 2 col 0 is masked as NoData), FN=1, TN=7
    assert res["confusion_matrix"] == {"tp": 2, "fp": 1, "tn": 7, "fn": 1}
    assert res["iou"] == 0.5
    assert res["precision"] == round(2 / 3, 4)
    assert res["recall"] == round(2 / 3, 4)


def test_classification_metrics_confusion_matrix():
    y_true = ["LOW", "MODERATE", "HIGH", "CRITICAL", "LOW"]
    y_pred = ["LOW", "MODERATE", "HIGH", "HIGH", "LOW"]
    res = compute_classification_metrics(y_true, y_pred)
    assert res["total_samples"] == 5
    assert res["accuracy"] == 0.8
    assert res["per_class"]["LOW"]["recall"] == 1.0
    assert res["per_class"]["CRITICAL"]["recall"] == 0.0


def test_phase10_evaluation_experiments():
    sat = evaluate_satellite_segmentation_synthetic(seed=42)
    assert sat["is_synthetic_fixture"] is True
    assert 0.0 <= sat["aggregate"]["iou"] <= 1.0

    bt = run_historical_backtest()
    assert bt["is_synthetic_fixture"] is True
    assert len(bt["events"]) == 8
    assert bt["hit_rate_high_or_critical"] == 1.0
    assert bt["false_alarm_rate"] == 0.0

    sens = run_weight_sensitivity()
    assert abs(sum(sens["baseline_weights"].values()) - 1.0) < 1e-6
    assert len(sens["perturbations"]) == 24

    faults = run_weather_fault_injection()
    assert faults["all_passed"] is True
    assert faults["passed_scenarios"] == faults["total_scenarios"]

    load = run_api_load_test(total_requests=18, concurrency=3)
    assert load["total_requests"] == 18
    assert load["success_rate"] == 1.0
    assert load["latency_ms"]["p50"] >= 0.0
