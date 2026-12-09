import time
import asyncio
import statistics
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Dict, Any, List

import httpx
import numpy as np
from fastapi.testclient import TestClient

from evaluation.metrics import compute_segmentation_metrics, compute_classification_metrics
from app.ml.landslide_weather_analyzer import analyze_rainfall
from app.ml.landslide_risk_engine import DEFAULT_FACTOR_WEIGHTS, compute_dynamic_risk
from app.services.weather_service import WeatherService


def evaluate_satellite_segmentation_synthetic(seed: int = 42) -> Dict[str, Any]:
    """
    Demonstrate pixel-level Prithvi segmentation evaluation pipeline on clearly labeled
    synthetic fixtures with NoData masking and class imbalance.
    NOTE: Real-world ground-truth Sentinel-2 landslide masks are not bundled in this repo.
    """
    rng = np.random.default_rng(seed)
    scenes = []
    agg_tp = agg_fp = agg_tn = agg_fn = 0

    for idx, pos_frac in enumerate([0.04, 0.08, 0.12], start=1):
        gt = np.zeros((128, 128), dtype=np.float32)
        side = int(np.sqrt(pos_frac) * 128)
        gt[20 : 20 + side, 25 : 25 + side] = 1.0

        # Simulate realistic prediction with boundary noise + 5% NoData border
        pred = gt.copy()
        noise_flip = rng.random((128, 128)) < 0.015
        pred[noise_flip] = 1.0 - pred[noise_flip]
        valid = np.ones((128, 128), dtype=bool)
        valid[:6, :] = False  # NoData strip

        m = compute_segmentation_metrics(pred, gt, valid_mask=valid)
        cm = m["confusion_matrix"]
        agg_tp += cm["tp"]
        agg_fp += cm["fp"]
        agg_tn += cm["tn"]
        agg_fn += cm["fn"]
        scenes.append({"scene_id": f"synthetic_scene_{idx}", "threshold": 0.5, **m})

    denom = agg_tp + agg_fp + agg_fn
    agg_iou = round(agg_tp / denom, 4) if denom else 1.0
    agg_prec = round(agg_tp / (agg_tp + agg_fp), 4) if (agg_tp + agg_fp) else 0.0
    agg_rec = round(agg_tp / (agg_tp + agg_fn), 4) if (agg_tp + agg_fn) else 0.0
    agg_f1 = round((2 * agg_prec * agg_rec) / (agg_prec + agg_rec), 4) if (agg_prec + agg_rec) else 0.0

    return {
        "experiment": "satellite_segmentation_evaluation",
        "is_synthetic_fixture": True,
        "dataset_id": "synthetic_128x128_nodata_fixture_v1",
        "threshold_selected": 0.5,
        "threshold_rationale": "Default binary probability cutoff (0.5) matching Phase 1 inference postprocessing.",
        "limitation": "Real-world labeled Sentinel-2 landslide ground-truth masks are not present in the repo.",
        "aggregate": {
            "confusion_matrix": {"tp": agg_tp, "fp": agg_fp, "tn": agg_tn, "fn": agg_fn},
            "iou": agg_iou,
            "precision": agg_prec,
            "recall": agg_rec,
            "f1_score": agg_f1,
        },
        "scenes": scenes,
    }


def run_historical_backtest() -> Dict[str, Any]:
    """
    Reproducible temporal backtesting over 8 curated Meghalaya & Sikkim benchmark episodes.
    Strictly enforces temporal cutoff: forecast series contains ONLY timestamps after ref_time,
    and observed series contains ONLY timestamps <= ref_time (zero future data leakage).
    """
    episodes = [
        # (id, region, lat, lon, obs_24h_mm, fcst_24h_mm, sm, elev, slope, expected_cat, is_heavy_event)
        ("ep_sohra_monsoon_1", "Cherrapunji, Meghalaya", 25.270, 91.732, 192.0, 96.0, 0.43, 1484.0, 34.0, "CRITICAL", True),
        ("ep_sohra_monsoon_2", "Mawsynram, Meghalaya", 25.298, 91.582, 168.0, 84.0, 0.41, 1400.0, 30.0, "CRITICAL", True),
        ("ep_gangtok_rain_1", "Gangtok, Sikkim", 27.339, 88.606, 115.0, 55.0, 0.36, 1650.0, 32.0, "HIGH", True),
        ("ep_shillong_mod_1", "Shillong, Meghalaya", 25.579, 91.893, 48.0, 28.0, 0.28, 1496.0, 22.0, "MODERATE", False),
        ("ep_kohima_mod_1", "Kohima, Nagaland", 25.675, 94.109, 42.0, 22.0, 0.26, 1444.0, 20.0, "MODERATE", False),
        ("ep_guwahati_dry_1", "Guwahati, Assam", 26.145, 91.736, 2.4, 1.2, 0.11, 55.0, 5.0, "LOW", False),
        ("ep_agartala_dry_1", "Agartala, Tripura", 23.832, 91.287, 0.0, 0.0, 0.09, 13.0, 3.0, "LOW", False),
        ("ep_imphal_dry_1", "Imphal, Manipur", 24.817, 93.937, 4.8, 2.4, 0.14, 786.0, 8.0, "LOW", False),
    ]

    ref_base = datetime(2026, 7, 15, 12, 0, tzinfo=timezone.utc)
    y_true: List[str] = []
    y_pred: List[str] = []
    records: List[Dict[str, Any]] = []
    tp = fp = fn = tn = 0

    for idx, (eid, region, lat, lon, obs24, fc24, sm, elev, slope, exp_cat, is_event) in enumerate(episodes):
        ref_t = ref_base + timedelta(days=idx)
        bundle = {
            "location_id": f"bt_{eid}",
            "latitude": lat,
            "longitude": lon,
            "reference_time_utc": ref_t.isoformat(),
            "retrieved_at": ref_t.isoformat(),
            "cached": False,
            "sources": ["Curated Synthetic Benchmark Episode"],
            "current": {"observation_time": ref_t.isoformat(), "is_stale": False},
            "soil_moisture": {
                "available": True,
                "soil_moisture_m3_m3": sm,
                "depth_cm": "0-3 cm",
                "observation_time": ref_t.isoformat(),
                "source": "Synthetic Benchmark",
            },
            # Strictly observed <= ref_t and forecast > ref_t
            "observed_hourly": {ref_t - timedelta(hours=h): round(obs24 / 24.0, 3) for h in range(24)},
            "forecast_hourly": {ref_t + timedelta(hours=h + 1): round(fc24 / 24.0, 3) for h in range(24)},
            "warnings": [],
        }
        rain = analyze_rainfall(bundle, persist=False)
        res = compute_dynamic_risk(
            latitude=lat,
            longitude=lon,
            location_id=f"bt_{eid}",
            location_name=region,
            weather_bundle=bundle,
            rainfall_analysis=rain,
            elevation_m=elev,
            slope_deg=slope,
            persist=False,
        )
        pred_cat = res["risk_category"]
        y_true.append(exp_cat)
        y_pred.append(pred_cat)

        pred_high = pred_cat in {"HIGH", "CRITICAL"}
        if is_event and pred_high:
            tp += 1
        elif not is_event and pred_high:
            fp += 1
        elif is_event and not pred_high:
            fn += 1
        else:
            tn += 1

        records.append(
            {
                "event_id": eid,
                "date": ref_t.isoformat(),
                "region": region,
                "observed_24h_mm": obs24,
                "forecast_24h_mm": fc24,
                "soil_moisture_m3_m3": sm,
                "risk_score": res["risk_score"],
                "predicted_category": pred_cat,
                "expected_category": exp_cat,
                "completeness": res["completeness_score"],
                "ground_truth_source": "synthetic_curated_benchmark_not_official_inventory",
            }
        )

    clf = compute_classification_metrics(y_true, y_pred)
    hit_rate = round(tp / (tp + fn), 4) if (tp + fn) else 0.0
    false_alarm_rate = round(fp / (fp + tn), 4) if (fp + tn) else 0.0

    return {
        "experiment": "historical_event_backtesting",
        "is_synthetic_fixture": True,
        "dataset_id": "curated_ne_india_8_episodes_v1",
        "temporal_leakage_guard": "Strictly enforces observed_hourly <= reference_time_utc and forecast_hourly > reference_time_utc.",
        "hit_rate_high_or_critical": hit_rate,
        "false_alarm_rate": false_alarm_rate,
        "classification_metrics": clf,
        "events": records,
        "limitation": "Curated synthetic rainfall/terrain benchmark; not validated against an official GSI/NDMA landslide event inventory.",
    }


def run_weight_sensitivity() -> Dict[str, Any]:
    """
    One-at-a-time (OAT) perturbation of Phase 3 production weights (+/- 0.05 and +/- 0.10),
    re-normalizing remaining weights to sum to 1.00 across two reference scenarios:
    1) Full 6-factor scenario (near MODERATE/HIGH boundary)
    2) Partial 4-factor scenario (missing baseline_susceptibility & satellite_detection)
    """
    baseline = dict(DEFAULT_FACTOR_WEIGHTS)
    ref_t = datetime(2026, 7, 15, 12, 0, tzinfo=timezone.utc)
    bundle = {
        "location_id": "sens_test",
        "latitude": 25.58,
        "longitude": 91.89,
        "reference_time_utc": ref_t.isoformat(),
        "retrieved_at": ref_t.isoformat(),
        "cached": False,
        "sources": ["Sensitivity Fixture"],
        "current": {"observation_time": ref_t.isoformat(), "is_stale": False},
        "soil_moisture": {"available": True, "soil_moisture_m3_m3": 0.34, "observation_time": ref_t.isoformat(), "source": "Fixture"},
        "observed_hourly": {ref_t - timedelta(hours=h): 2.5 for h in range(24)},  # 60mm
        "forecast_hourly": {ref_t + timedelta(hours=h + 1): 1.5 for h in range(24)},  # 36mm
        "warnings": [],
    }
    rain = analyze_rainfall(bundle, persist=False)

    def _eval_weights(w: Dict[str, float]) -> Dict[str, Any]:
        r = compute_dynamic_risk(
            25.58, 91.89, "sens_test", "Sensitivity Point",
            bundle, rain, elevation_m=1500.0, slope_deg=26.0, custom_weights=w, persist=False,
        )
        return {"score": r["risk_score"], "category": r["risk_category"], "completeness": r["completeness_score"]}

    base_out = _eval_weights(baseline)
    rows: List[Dict[str, Any]] = []
    max_abs_delta_by_factor: Dict[str, float] = {k: 0.0 for k in baseline}

    for factor in baseline:
        for delta in (-0.10, -0.05, 0.05, 0.10):
            new_w_val = round(max(0.01, min(0.80, baseline[factor] + delta)), 4)
            others = {k: v for k, v in baseline.items() if k != factor}
            other_sum = sum(others.values())
            rem = 1.0 - new_w_val
            perturbed = {k: round((v / other_sum) * rem, 4) for k, v in others.items()}
            perturbed[factor] = round(1.0 - sum(perturbed.values()), 4)

            out = _eval_weights(perturbed)
            score_delta = round(out["score"] - base_out["score"], 2)
            max_abs_delta_by_factor[factor] = max(max_abs_delta_by_factor[factor], abs(score_delta))
            rows.append(
                {
                    "perturbed_factor": factor,
                    "delta": delta,
                    "new_weight": perturbed[factor],
                    "risk_score": out["score"],
                    "score_delta": score_delta,
                    "risk_category": out["category"],
                    "category_changed": out["category"] != base_out["category"],
                }
            )

    top_driver = max(max_abs_delta_by_factor.items(), key=lambda x: x[1])[0]
    return {
        "experiment": "risk_weight_sensitivity",
        "baseline_weights": baseline,
        "baseline_output": base_out,
        "top_sensitivity_driver": top_driver,
        "max_abs_delta_by_factor": max_abs_delta_by_factor,
        "category_flips_count": sum(1 for r in rows if r["category_changed"]),
        "perturbations": rows,
    }


def run_weather_fault_injection() -> Dict[str, Any]:
    """
    Exercise WeatherService + analyze_rainfall + compute_dynamic_risk under controlled
    failure modes (timeout, connect error, HTTP 429, HTTP 500, malformed JSON, invalid coords,
    missing rainfall values, stale observation, and recovery after outage).
    """
    async def _run_async() -> List[Dict[str, Any]]:
        results: List[Dict[str, Any]] = []
        ws = WeatherService()

        # 1. Invalid coordinates
        try:
            await ws.fetch_weather_bundle(95.0, 91.7, use_cache=False)
            results.append({"scenario": "invalid_coordinates", "passed": False})
        except ValueError:
            results.append({"scenario": "invalid_coordinates", "passed": True, "behavior": "Rejected with ValueError"})

        # 2. Timeout / ConnectError / HTTP 429 / HTTP 500 / Malformed JSON
        scenarios = [
            ("timeout", httpx.TimeoutException("simulated timeout")),
            ("connect_error", httpx.ConnectError("simulated network down")),
        ]
        for name, exc_obj in scenarios:
            class FailClient:
                async def get(self, url, params=None):
                    raise exc_obj
            try:
                await ws._get_json_with_retries(FailClient(), "https://example.com", {})
                results.append({"scenario": name, "passed": False})
            except RuntimeError as e:
                results.append({"scenario": name, "passed": True, "behavior": str(e)[:80]})

        for code in (429, 500):
            class HttpErrClient:
                async def get(self, url, params=None):
                    return httpx.Response(code, request=httpx.Request("GET", url))
            try:
                await ws._get_json_with_retries(HttpErrClient(), "https://example.com", {})
                results.append({"scenario": f"http_{code}", "passed": False})
            except RuntimeError as e:
                results.append({"scenario": f"http_{code}", "passed": True, "behavior": str(e)[:80]})

        class BadJsonClient:
            async def get(self, url, params=None):
                return httpx.Response(200, text="<html>bad</html>", request=httpx.Request("GET", url))
        try:
            await ws._get_json_with_retries(BadJsonClient(), "https://example.com", {})
            results.append({"scenario": "malformed_json", "passed": False})
        except RuntimeError as e:
            results.append({"scenario": "malformed_json", "passed": True, "behavior": str(e)[:80]})

        # 3. Missing rainfall values -> INSUFFICIENT_DATA (never zero-filled)
        now = datetime.now(timezone.utc)
        empty_bundle = {
            "location_id": "fault_empty",
            "latitude": 25.27,
            "longitude": 91.73,
            "reference_time_utc": now.isoformat(),
            "retrieved_at": now.isoformat(),
            "cached": False,
            "sources": [],
            "current": {"is_stale": True},
            "soil_moisture": {"available": False, "soil_moisture_m3_m3": None},
            "observed_hourly": {},
            "forecast_hourly": {},
            "warnings": ["Weather provider unavailable"],
        }
        rain_empty = analyze_rainfall(empty_bundle, persist=False)
        risk_empty = compute_dynamic_risk(25.27, 91.73, "fault_empty", "Fault Empty", empty_bundle, rain_empty, persist=False)
        results.append(
            {
                "scenario": "missing_weather_no_zero_fill",
                "passed": risk_empty["risk_category"] == "INSUFFICIENT_DATA" and risk_empty["risk_score"] is None,
                "behavior": f"category={risk_empty['risk_category']}, score={risk_empty['risk_score']}",
            }
        )

        # 4. Recovery after transient failure (fails attempt 1, succeeds attempt 2)
        class FlakyClient:
            def __init__(self):
                self.calls = 0
            async def get(self, url, params=None):
                self.calls += 1
                if self.calls == 1:
                    raise httpx.TimeoutException("transient 1")
                return httpx.Response(200, json={"ok": True}, request=httpx.Request("GET", url))

        flaky = FlakyClient()
        rec_out = await ws._get_json_with_retries(flaky, "https://example.com", {})
        results.append(
            {
                "scenario": "recovery_after_transient_outage",
                "passed": rec_out == {"ok": True} and flaky.calls == 2,
                "behavior": f"Succeeded on attempt {flaky.calls}",
            }
        )
        return results

    cases = asyncio.run(_run_async())
    passed_cnt = sum(1 for c in cases if c["passed"])
    return {
        "experiment": "weather_fault_injection",
        "total_scenarios": len(cases),
        "passed_scenarios": passed_cnt,
        "all_passed": passed_cnt == len(cases),
        "scenarios": cases,
    }


def run_api_load_test(total_requests: int = 60, concurrency: int = 6) -> Dict[str, Any]:
    """
    Safe in-process FastAPI TestClient load test over read-only endpoints
    (no production traffic, no real alerts created).
    """
    from app.main import app

    client = TestClient(app)
    endpoints = [
        "/health",
        "/gis/health",
        "/gis/summary",
        "/gis/hotspots",
        "/risk/hotspots",
        "/alerts/status",
    ]
    latencies_ms: List[float] = []
    errors = 0

    def _hit(idx: int) -> float:
        ep = endpoints[idx % len(endpoints)]
        t0 = time.perf_counter()
        resp = client.get(ep)
        dt = (time.perf_counter() - t0) * 1000.0
        if resp.status_code >= 400:
            raise RuntimeError(f"{ep} -> {resp.status_code}")
        return dt

    t_start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        futs = [pool.submit(_hit, i) for i in range(total_requests)]
        for f in as_completed(futs):
            try:
                latencies_ms.append(f.result())
            except Exception:
                errors += 1
    total_sec = max(0.001, time.perf_counter() - t_start)

    lat_sorted = sorted(latencies_ms)
    n = len(lat_sorted)
    p50 = round(statistics.median(lat_sorted), 2) if n else 0.0
    p95 = round(lat_sorted[min(n - 1, int(0.95 * n))], 2) if n else 0.0
    p99 = round(lat_sorted[min(n - 1, int(0.99 * n))], 2) if n else 0.0

    return {
        "experiment": "api_load_test_readonly_inprocess",
        "defined_target_note": "Practical local API target: >=99% HTTP 2xx on read-only endpoints, median < 250ms in-process.",
        "total_requests": total_requests,
        "concurrency": concurrency,
        "success_count": n,
        "error_count": errors,
        "success_rate": round(n / total_requests, 4) if total_requests else 0.0,
        "duration_seconds": round(total_sec, 3),
        "throughput_rps": round(total_requests / total_sec, 2),
        "latency_ms": {"p50": p50, "p95": p95, "p99": p99, "max": round(max(lat_sorted), 2) if n else 0.0},
        "raw_latencies_ms": [round(x, 2) for x in lat_sorted],
    }
