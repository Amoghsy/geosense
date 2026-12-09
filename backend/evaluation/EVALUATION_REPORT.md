# GeoSense Phase 10 — Evaluation & Robustness Report

- **Generated At (UTC):** `2026-12-09T18:52:54.801814+00:00`
- **Python / Platform:** `3.12.10` / `Windows-11-10.0.26300-SP0`
- **Random Seed:** `42`
- **Artifacts:** `results/evaluation_summary.json`, `results/weight_sensitivity.csv`, `results/confusion_matrix.png`, `results/weight_sensitivity.png`, `results/api_latency_percentiles.png`

## 1. Dataset Provenance & Limitations
- **Model Checkpoints Present:** `backend/model_weights/last.ckpt` (Prithvi-EO-2.0-300M) and `backend/model_weights/multimodal_stage2.pth` (Phase 2).
- **Ground-Truth Limitation:** No official GSI/NDMA landslide event inventory or labeled Sentinel-2 landslide test masks are bundled in this repository. Satellite segmentation and historical backtesting results below use **explicitly labeled synthetic/curated fixtures** and must **not** be interpreted as real-world predictive accuracy.

## 2. Satellite Segmentation Evaluation (Synthetic Fixture)
- **Dataset:** `synthetic_128x128_nodata_fixture_v1` (threshold=0.5)
- **Aggregate Metrics:** IoU=`0.8398`, Precision=`0.8533`, Recall=`0.9816`, F1=`0.913`

## 3. Historical Backtesting (Curated Benchmark, Zero Temporal Leakage)
- **Dataset:** `curated_ne_india_8_episodes_v1` (8 episodes)
- **Hit Rate (HIGH/CRITICAL):** `1.0` | **False Alarm Rate:** `0.0`
- **Macro F1:** `0.7` | **Accuracy:** `0.875`

## 4. Risk-Weight Sensitivity Analysis (OAT +/-0.05, +/-0.10)
- **Baseline Output:** score=`52.21` (`HIGH`)
- **Top Sensitivity Driver:** `soil_moisture`
- **Category Flips Observed:** `1` across `24` perturbations

## 5. Weather-Provider Fault Injection
- **Scenarios Passed:** `8/8` (invalid coords, timeout, connect error, HTTP 429/500, malformed JSON, missing weather -> `INSUFFICIENT_DATA`, transient recovery)

## 6. API Load Test (Read-Only In-Process TestClient)
- **Requests:** `60` (concurrency=6)
- **Success Rate:** `100.0%` (0 errors)
- **Throughput:** `16.62 req/s`
- **Latency (ms):** p50=`158.17`, p95=`1413.34`, p99=`1662.47`, max=`1662.47`
