import os
import sys
import tempfile
from unittest.mock import AsyncMock, patch

import numpy as np
import pytest
import rasterio
from fastapi.testclient import TestClient
from rasterio.transform import from_bounds

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.main import app
from app.ml.preprocessing import PRITHVI_BANDS, preprocess_satellite_image
from app.services.stac_service import (
    StacUnavailableError,
    build_aoi_bbox,
    stac_service,
)

client = TestClient(app)


def _make_mock_stac_item(
    scene_id: str = "S2A_MSIL2A_20261110_MOCK",
    cloud_cover: float = 8.5,
    missing_band: str = None,
    bbox=None,
):
    bbox = bbox or [91.6, 25.1, 91.9, 25.4]
    assets = {}
    for band_key in ["B02", "B03", "B04", "B08", "B11", "B12"]:
        if band_key == missing_band:
            continue
        assets[band_key] = {
            "href": f"https://sentinel2l2a01.blob.core.windows.net/mock/{scene_id}/{band_key}.tif"
        }
    return {
        "id": scene_id,
        "collection": "sentinel-2-l2a",
        "bbox": bbox,
        "geometry": {
            "type": "Polygon",
            "coordinates": [
                [
                    [bbox[0], bbox[1]],
                    [bbox[2], bbox[1]],
                    [bbox[2], bbox[3]],
                    [bbox[0], bbox[3]],
                    [bbox[0], bbox[1]],
                ]
            ],
        },
        "properties": {
            "datetime": "2026-11-10T04:30:00Z",
            "eo:cloud_cover": cloud_cover,
            "platform": "sentinel-2a",
        },
        "assets": assets,
    }


def test_aoi_bbox_construction_and_validation():
    bbox = build_aoi_bbox(25.2702, 91.7323, 2.0)
    assert len(bbox) == 4
    assert bbox[0] < 91.7323 < bbox[2]
    assert bbox[1] < 25.2702 < bbox[3]

    with pytest.raises(ValueError):
        build_aoi_bbox(95.0, 91.7323, 2.0)
    with pytest.raises(ValueError):
        build_aoi_bbox(25.2702, 200.0, 2.0)
    with pytest.raises(ValueError):
        build_aoi_bbox(25.2702, 91.7323, 50.0)


def test_invalid_coordinates_api_validation():
    resp = client.post(
        "/satellite/scenes/search",
        json={"latitude": 120.0, "longitude": 91.7323, "aoi_radius_km": 2.0},
    )
    assert resp.status_code == 422

    resp2 = client.post(
        "/satellite/analyze-location",
        json={"latitude": 25.27, "longitude": 91.73, "aoi_radius_km": 25.0},
    )
    assert resp2.status_code == 422


def test_scene_search_ranking_and_compatibility():
    stac_service._search_cache.clear()
    stac_service._item_cache.clear()

    cloudy_item = _make_mock_stac_item("S2_CLOUDY", cloud_cover=28.0)
    clear_item = _make_mock_stac_item("S2_CLEAR", cloud_cover=4.0)
    incomplete_item = _make_mock_stac_item("S2_MISSING_SWIR", cloud_cover=1.0, missing_band="B12")

    with patch.object(
        stac_service,
        "_post_with_retries",
        new=AsyncMock(return_value={"features": [cloudy_item, incomplete_item, clear_item]}),
    ):
        resp = client.post(
            "/satellite/scenes/search",
            json={
                "latitude": 25.2702,
                "longitude": 91.7323,
                "aoi_radius_km": 2.0,
                "max_cloud_cover": 30.0,
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["count"] == 3
        # Compatible clear scene should rank first; incompatible scene should be marked false and ranked last
        assert data["scenes"][0]["scene_id"] == "S2_CLEAR"
        assert data["scenes"][0]["is_compatible"] is True
        assert data["scenes"][-1]["scene_id"] == "S2_MISSING_SWIR"
        assert data["scenes"][-1]["is_compatible"] is False
        assert "SWIR_2" in data["scenes"][-1]["missing_required_bands"]
        # Ensure no SAS token or signed URLs leak in response
        assert "sig=" not in resp.text and "sv=" not in resp.text


def test_scene_validation_and_provider_timeout():
    stac_service._item_cache.clear()
    valid_item = _make_mock_stac_item("S2_VALID_TEST", cloud_cover=5.0)
    with patch.object(stac_service, "_get_with_retries", new=AsyncMock(return_value=valid_item)):
        resp = client.get("/satellite/scenes/S2_VALID_TEST?latitude=25.2702&longitude=91.7323")
        assert resp.status_code == 200
        body = resp.json()
        assert body["scene"]["is_compatible"] is True
        assert body["required_bands"] == PRITHVI_BANDS
        assert body["asset_mapping"]["SWIR_1"] == "B11"

    with patch.object(
        stac_service,
        "_post_with_retries",
        new=AsyncMock(side_effect=StacUnavailableError("Catalog timed out")),
    ):
        stac_service._search_cache.clear()
        resp_err = client.post(
            "/satellite/scenes/search",
            json={"latitude": 25.2702, "longitude": 91.7323},
        )
        assert resp_err.status_code == 503


def test_no_suitable_scene_returns_404():
    stac_service._search_cache.clear()
    with patch.object(stac_service, "_post_with_retries", new=AsyncMock(return_value={"features": []})):
        resp = client.post(
            "/satellite/analyze-location",
            json={"latitude": 25.2702, "longitude": 91.7323, "aoi_radius_km": 2.0},
        )
        assert resp.status_code == 404


def test_analyze_location_end_to_end_with_mocked_raster():
    """
    Create a genuine 6-band georeferenced GeoTIFF (simulating cropped Sentinel-2 L2A reflectance),
    mock only the network STAC/COG fetch, and run real preprocessing + Prithvi inference + postprocessing.
    """
    stac_service._search_cache.clear()
    stac_service._item_cache.clear()
    mock_item = _make_mock_stac_item("S2_E2E_MOCK", cloud_cover=3.2)

    with tempfile.TemporaryDirectory() as tmpdir:
        tif_path = os.path.join(tmpdir, "s2_e2e_6band.tif")
        transform = from_bounds(91.71, 25.25, 91.75, 25.29, 128, 128)
        data = np.random.uniform(0.02, 0.45, (6, 128, 128)).astype(np.float32)
        with rasterio.open(
            tif_path,
            "w",
            driver="GTiff",
            height=128,
            width=128,
            count=6,
            dtype=np.float32,
            crs="EPSG:4326",
            transform=transform,
        ) as dst:
            dst.write(data)
            dst.descriptions = tuple(PRITHVI_BANDS)

        pre = preprocess_satellite_image(tif_path)
        assert tuple(pre.tensor.shape) == (1, 6, 224, 224)

        aoi_bbox = build_aoi_bbox(25.2702, 91.7323, 2.0)
        meta, _ = stac_service._evaluate_item(mock_item, aoi_bbox)

        with patch.object(
            stac_service,
            "fetch_scene_aoi_geotiff",
            new=AsyncMock(return_value=(tif_path, meta, aoi_bbox)),
        ):
            resp = client.post(
                "/satellite/analyze-location",
                json={"latitude": 25.2702, "longitude": 91.7323, "aoi_radius_km": 2.0},
            )
            assert resp.status_code == 200, resp.text
            res = resp.json()
            assert res["success"] is True
            assert res["scene_metadata"]["scene_id"] == "S2_E2E_MOCK"
            assert res["geospatial"]["has_georeference"] is True
            assert res["geospatial"]["wgs84_bounds"] is not None
            assert res["detection"]["total_pixels"] == 128 * 128

            # Verify detection history endpoint lists this run
            hist = client.get("/satellite/detections?limit=5")
            assert hist.status_code == 200
            assert hist.json()["count"] >= 1


def test_location_name_geocoding_fallback():
    resp = client.get("/satellite/geocode?q=Cherrapunji")
    assert resp.status_code == 200
    data = resp.json()
    assert data["count"] >= 1
    first = data["results"][0]
    assert 25.0 < first["latitude"] < 26.0
    assert 91.0 < first["longitude"] < 92.5
