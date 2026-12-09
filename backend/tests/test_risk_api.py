import os
import sys
from datetime import datetime, timezone, timedelta
import pytest
from fastapi.testclient import TestClient

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.main import app
from app.ml.landslide_weather_analyzer import analyze_rainfall
from app.ml.landslide_risk_engine import compute_dynamic_risk, classify_risk_score

client = TestClient(app)


def _make_synthetic_bundle(
    obs_hourly_map,
    fc_hourly_map,
    ref_time=None,
    lat=25.5788,
    lon=91.8933,
    sources=None,
):
    """Deterministic synthetic test fixture for rainfall/risk unit tests."""
    ref = ref_time or datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)
    return {
        "location_id": f"loc_{lat:.3f}_{lon:.3f}",
        "latitude": lat,
        "longitude": lon,
        "reference_time_utc": ref.isoformat(),
        "retrieved_at": ref.isoformat(),
        "cached": False,
        "sources": sources if sources is not None else ["Synthetic Test Fixture"],
        "current": {
            "precipitation_mm": 0.0,
            "temperature_c": 20.0,
            "relative_humidity_pct": 80,
            "wind_speed_kmh": 5.0,
            "weather_code": 0,
            "weather_condition": "Clear sky",
            "observation_time": ref.isoformat(),
            "is_stale": False,
        },
        "observed_hourly": obs_hourly_map,
        "forecast_hourly": fc_hourly_map,
        "forecast_available": len(fc_hourly_map) > 0,
        "archive_available": len(obs_hourly_map) > 0,
        "warnings": [],
    }


def test_risk_ui_endpoint():
    resp = client.get("/risk-ui")
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]
    assert "GeoSense" in resp.text


def test_live_open_meteo_current_and_rainfall_shillong():
    """Verify real Open-Meteo Forecast + Archive integration for Shillong, Meghalaya."""
    cur_resp = client.get("/weather/current", params={"latitude": 25.5788, "longitude": 91.8933})
    assert cur_resp.status_code == 200
    cur = cur_resp.json()
    assert cur["location_id"] == "loc_25.579_91.893"
    assert "Open-Meteo" in cur["source"]
    assert cur["temperature_c"] is not None

    rain_resp = client.get("/weather/rainfall", params={"latitude": 25.5788, "longitude": 91.8933})
    assert rain_resp.status_code == 200
    rain = rain_resp.json()
    for w in ("1h", "3h", "6h", "24h", "72h", "7d", "15d", "30d"):
        assert w in rain["observed_windows"]
        assert rain["observed_windows"][w]["contains_forecast"] is False
    for fw in ("next_3h", "next_6h", "next_24h", "next_72h"):
        assert fw in rain["forecast_windows"]
        assert rain["forecast_windows"][fw]["contains_forecast"] is True
    assert "NOT a measured soil moisture" in rain["awi_proxy"]["proxy_disclaimer"]


def test_synthetic_no_rainfall_and_heavy_rainfall():
    ref = datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)
    # 1. Zero rainfall fixture
    obs_zero = {ref - timedelta(hours=i): 0.0 for i in range(72)}
    fc_zero = {ref + timedelta(hours=i + 1): 0.0 for i in range(72)}
    b_zero = _make_synthetic_bundle(obs_zero, fc_zero, ref)
    r_zero = analyze_rainfall(b_zero, persist=False)
    assert r_zero["observed_windows"]["24h"]["rainfall_mm"] == 0.0
    assert r_zero["observed_windows"]["24h"]["is_complete"] is True
    assert r_zero["observed_rainfall_score"] == 0.0

    risk_zero = compute_dynamic_risk(
        25.5788, 91.8933, "loc_test_zero", "Test Zero", b_zero, r_zero, persist=False
    )
    assert risk_zero["risk_category"] == "LOW"
    assert risk_zero["risk_score"] == 0.0

    # 2. Heavy short-duration rainfall + heavy forecast fixture
    obs_heavy = {ref - timedelta(hours=i): (35.0 if i < 3 else 2.0) for i in range(72)}
    fc_heavy = {ref + timedelta(hours=i + 1): 5.0 for i in range(72)}
    b_heavy = _make_synthetic_bundle(obs_heavy, fc_heavy, ref)
    r_heavy = analyze_rainfall(b_heavy, persist=False)
    assert r_heavy["intensity"]["heavy_rainfall_detected"] is True
    assert r_heavy["observed_windows"]["3h"]["rainfall_mm"] == 105.0
    assert r_heavy["forecast_windows"]["next_24h"]["rainfall_mm"] == 120.0

    risk_heavy = compute_dynamic_risk(
        25.5788, 91.8933, "loc_test_heavy", "Test Heavy", b_heavy, r_heavy,
        elevation_m=1800.0, slope_deg=42.0, persist=False
    )
    assert risk_heavy["risk_category"] in {"HIGH", "CRITICAL"}
    assert risk_heavy["risk_score"] >= 70.0


def test_missing_hours_and_insufficient_data_handling():
    ref = datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)
    # Only 10 valid hours out of 24 -> must mark incomplete, NOT silently 0
    obs_partial = {ref - timedelta(hours=i): (None if i % 2 == 0 else 5.0) for i in range(24)}
    b_part = _make_synthetic_bundle(obs_partial, {}, ref)
    r_part = analyze_rainfall(b_part, persist=False)
    assert r_part["observed_windows"]["24h"]["is_complete"] is False
    assert r_part["observed_windows"]["24h"]["valid_hours"] == 12

    # Total weather failure -> INSUFFICIENT_DATA (no fabricated LOW fallback)
    b_empty = _make_synthetic_bundle({}, {}, ref, sources=[])
    r_empty = analyze_rainfall(b_empty, persist=False)
    risk_empty = compute_dynamic_risk(
        25.5788, 91.8933, "loc_empty", "Empty", b_empty, r_empty, persist=False
    )
    assert risk_empty["risk_category"] == "INSUFFICIENT_DATA"
    assert risk_empty["risk_score"] is None


def test_end_to_end_risk_analyze_history_explain_and_hotspots():
    resp = client.post(
        "/risk/analyze",
        json={
            "latitude": 25.5788,
            "longitude": 91.8933,
            "location_name": "Shillong, Meghalaya",
            "region_id": "meghalaya",
            "elevation_m": 1496.0,
            "slope_deg": 28.0,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["success"] is True
    assert data["is_calibrated_probability"] is False
    assert data["risk_category"] in {"LOW", "MODERATE", "HIGH", "CRITICAL"}
    assert "observed_rainfall" in data["factor_weights_effective"]
    assert abs(sum(data["factor_weights_effective"].values()) - 1.0) < 1e-3
    assert "baseline_susceptibility" in data["missing_factors"]
    assert "satellite_detection" in data["missing_factors"]

    aid = data["assessment_id"]
    loc_id = data["location_id"]

    assert client.get(f"/risk/{loc_id}").status_code == 200
    exp = client.get(f"/risk/{aid}/explain")
    assert exp.status_code == 200
    assert data["risk_category"] in exp.json()["explanation"]

    hist = client.get(f"/risk/{aid}/history")
    assert hist.status_code == 200
    assert hist.json()["count"] >= 1

    hs = client.get("/risk/hotspots")
    assert hs.status_code == 200


@pytest.mark.asyncio
async def test_weather_service_coordinate_validation():
    from app.services.weather_service import WeatherService

    ws = WeatherService()
    with pytest.raises(ValueError):
        await ws.fetch_weather_bundle(95.0, 91.7)
    with pytest.raises(ValueError):
        await ws.fetch_weather_bundle(25.2, -190.0)


@pytest.mark.asyncio
async def test_weather_service_retries_timeout_429_and_malformed_json(monkeypatch):
    import httpx
    from app.services.weather_service import WeatherService

    ws = WeatherService()

    class DummyTimeoutClient:
        async def get(self, url, params=None):
            raise httpx.TimeoutException("timeout")

    with pytest.raises(RuntimeError, match="timeout"):
        await ws._get_json_with_retries(DummyTimeoutClient(), "https://example.com", {})

    class Dummy429Client:
        async def get(self, url, params=None):
            req = httpx.Request("GET", url)
            return httpx.Response(429, request=req)

    with pytest.raises(RuntimeError, match="HTTP 429"):
        await ws._get_json_with_retries(Dummy429Client(), "https://example.com", {})

    class DummyBadJsonClient:
        async def get(self, url, params=None):
            req = httpx.Request("GET", url)
            return httpx.Response(200, text="not-json{", request=req)

    with pytest.raises(RuntimeError, match="Weather provider failed after retries"):
        await ws._get_json_with_retries(DummyBadJsonClient(), "https://example.com", {})


@pytest.mark.asyncio
async def test_stale_observation_detection(monkeypatch):
    from datetime import datetime, timedelta, timezone
    from app.services.weather_service import WeatherService

    ws = WeatherService()
    now = datetime.now(timezone.utc)
    stale_dt = now - timedelta(hours=5)
    stale_times = [(stale_dt - timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(9, -1, -1)]

    async def fake_retries(client, url, params):
        if "archive-api" in url:
            return {"hourly": {"time": [], "precipitation": []}}
        return {
            "current": {
                "time": stale_dt.strftime("%Y-%m-%dT%H:%M"),
                "temperature_2m": 20.0,
                "relative_humidity_2m": 85.0,
                "wind_speed_10m": 5.0,
                "precipitation": 1.0,
                "weather_code": 61,
            },
            "hourly": {
                "time": stale_times,
                "precipitation": [1.0] * 10,
                "soil_moisture_0_to_1cm": [0.25] * 10,
                "soil_moisture_1_to_3cm": [0.26] * 10,
            },
        }

    monkeypatch.setattr(ws, "_get_json_with_retries", fake_retries)
    bundle = await ws.fetch_weather_bundle(25.27, 91.73, use_cache=False)
    assert bundle["current"]["is_stale"] is True
    assert any("stale" in w.lower() for w in bundle["warnings"])


def test_six_factor_weights_soil_moisture_missing_and_thresholds():
    from app.ml.landslide_risk_engine import (
        DEFAULT_FACTOR_WEIGHTS,
        classify_risk_score,
        compute_dynamic_risk,
    )

    assert abs(sum(DEFAULT_FACTOR_WEIGHTS.values()) - 1.0) < 1e-6
    assert DEFAULT_FACTOR_WEIGHTS == {
        "baseline_susceptibility": 0.30,
        "observed_rainfall": 0.30,
        "forecast_rainfall": 0.10,
        "terrain": 0.15,
        "soil_moisture": 0.05,
        "satellite_detection": 0.10,
    }

    assert classify_risk_score(10.0) == "LOW"
    assert classify_risk_score(25.0) == "MODERATE"
    assert classify_risk_score(50.0) == "HIGH"
    assert classify_risk_score(75.0) == "CRITICAL"

    weather_bundle = {
        "cached": False,
        "reference_time_utc": "2026-07-01T12:00:00+00:00",
        "is_stale": False,
        "provider_status": {
            "open_meteo_forecast": "ok",
            "open_meteo_archive": "ok",
            "nasa_gpm": "not_configured",
            "imd_warnings": "not_configured",
        },
        "soil_moisture": {
            "soil_moisture_m3_m3": 0.40,
            "soil_moisture_0_to_1cm": 0.40,
            "soil_moisture_1_to_3cm": 0.40,
            "observation_time": "2026-07-01T12:00:00+00:00",
            "source": "Open-Meteo",
        },
    }
    rainfall_analysis = {
        "observed_rainfall_score": 78.0,
        "forecast_rainfall_score": 55.0,
        "observed_windows": {
            "24h": {"rainfall_mm": 90.0},
            "72h": {"rainfall_mm": 160.0},
        },
        "forecast_windows": {
            "next_24h": {"rainfall_mm": 60.0},
        },
        "awi_proxy": {"awi_value": 70.0},
        "is_stale": False,
        "data_completeness": 1.0,
        "warnings": [],
    }
    # Available factors: observed_rainfall, forecast_rainfall, terrain, soil_moisture (4/6)
    res_with_sm = compute_dynamic_risk(
        latitude=25.27,
        longitude=91.73,
        location_id="loc_cherrapunji",
        location_name="Cherrapunji",
        weather_bundle=weather_bundle,
        rainfall_analysis=rainfall_analysis,
        elevation_m=1484.0,
        slope_deg=28.0,
        persist=False,
    )
    assert res_with_sm["factor_scores"]["soil_moisture"] is not None
    assert "soil_moisture" in res_with_sm["factor_weights_effective"]
    assert abs(sum(res_with_sm["factor_weights_effective"].values()) - 1.0) < 1e-3

    # Missing soil_moisture & susceptibility: must NOT be treated as 0 risk
    weather_no_sm = dict(weather_bundle, soil_moisture={"soil_moisture_m3_m3": None, "soil_moisture_0_to_1cm": None, "soil_moisture_1_to_3cm": None})
    partial = compute_dynamic_risk(
        latitude=25.27,
        longitude=91.73,
        location_id="loc_cherrapunji",
        location_name="Cherrapunji",
        weather_bundle=weather_no_sm,
        rainfall_analysis=rainfall_analysis,
        elevation_m=1484.0,
        slope_deg=28.0,
        persist=False,
    )
    assert "soil_moisture" in partial["missing_factors"]
    assert "baseline_susceptibility" in partial["missing_factors"]
    assert "soil_moisture" not in partial["factor_weights_effective"]
    assert "baseline_susceptibility" not in partial["factor_weights_effective"]
    assert partial["factor_scores"]["soil_moisture"] is None
    assert abs(sum(partial["factor_weights_effective"].values()) - 1.0) < 1e-3


def test_invalid_coordinates_http_422():
    resp = client.post("/risk/analyze", json={"latitude": 120.0, "longitude": 91.7})
    assert resp.status_code == 422


def test_reproducible_rainfall_backtest():
    """
    Reproducible back-testing over curated Meghalaya monsoon vs dry-season rainfall episodes.
    Limitation: synthetic/curated benchmark episodes (not an official GSI landslide inventory),
    testing whether HIGH/CRITICAL classification triggers on extreme monsoon rainfall (>150mm/24h)
    and stays LOW/MODERATE during dry episodes (<5mm/24h).
    """
    from app.ml.landslide_risk_engine import compute_dynamic_risk

    episodes = [
        # (obs_24h, obs_72h, obs_score, fcst_24h, fcst_score, soil_m, expected_trigger)
        (180.0, 320.0, 92.0, 90.0, 80.0, 0.42, True),
        (210.0, 380.0, 96.0, 110.0, 88.0, 0.44, True),
        (160.0, 290.0, 85.0, 75.0, 72.0, 0.39, True),
        (2.0, 5.0, 5.0, 1.0, 3.0, 0.10, False),
        (0.0, 2.0, 0.0, 0.0, 0.0, 0.08, False),
        (4.0, 10.0, 8.0, 3.0, 6.0, 0.12, False),
    ]
    tp = fp = fn = tn = 0
    for obs24, obs72, obs_score, fc24, fc_score, sm, is_event in episodes:
        res = compute_dynamic_risk(
            latitude=25.27,
            longitude=91.73,
            location_id="loc_backtest",
            location_name="Backtest",
            weather_bundle={
                "cached": False,
                "reference_time_utc": "2026-07-01T12:00:00+00:00",
                "is_stale": False,
                "provider_status": {},
                "soil_moisture": {"soil_moisture_m3_m3": sm, "soil_moisture_0_to_1cm": sm, "soil_moisture_1_to_3cm": sm},
            },
            rainfall_analysis={
                "observed_rainfall_score": obs_score,
                "forecast_rainfall_score": fc_score,
                "observed_windows": {"24h": {"rainfall_mm": obs24}, "72h": {"rainfall_mm": obs72}},
                "forecast_windows": {"next_24h": {"rainfall_mm": fc24}},
                "awi_proxy": {"awi_value": obs72 * 0.4},
                "is_stale": False,
                "data_completeness": 1.0,
                "warnings": [],
            },
            elevation_m=1484.0,
            slope_deg=25.0,
            persist=False,
        )
        predicted_high = res["risk_category"] in {"HIGH", "CRITICAL"}
        if is_event and predicted_high:
            tp += 1
        elif not is_event and predicted_high:
            fp += 1
        elif is_event and not predicted_high:
            fn += 1
        else:
            tn += 1

    hit_rate = tp / (tp + fn)
    false_alarm_rate = fp / (fp + tn)
    assert hit_rate == 1.0
    assert false_alarm_rate == 0.0
