import os
import sys
import numpy as np
import rasterio
from rasterio.transform import from_bounds
import pytest
from fastapi.testclient import TestClient

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.main import app
from app.gis.geo_utils import (
    validate_coordinates,
    parse_bbox,
    transform_bounds_to_wgs84,
    mask_to_geojson_polygons,
    geometry_intersects_bbox,
)

client = TestClient(app)


def test_gis_ui_and_health():
    ui = client.get("/gis-ui")
    assert ui.status_code == 200
    assert "text/html" in ui.headers["content-type"]
    assert "Leaflet" in ui.text or "L.map" in ui.text

    h = client.get("/gis/health")
    assert h.status_code == 200
    data = h.json()
    assert data["status"] == "healthy"
    assert data["ne_india_states_loaded"] is True
    assert data["postgis_schema_available"] is True


def test_ne_india_states_and_districts_boundaries():
    resp = client.get("/gis/regions/states")
    assert resp.status_code == 200
    gj = resp.json()
    assert gj["type"] == "FeatureCollection"
    names = {f["properties"]["shapeName"] for f in gj["features"]}
    assert names == {
        "Arunachal Pradesh", "Assam", "Manipur", "Meghalaya",
        "Mizoram", "Nagaland", "Sikkim", "Tripura",
    }

    # Filter single state
    m_resp = client.get("/gis/regions/states", params={"state": "Meghalaya"})
    assert m_resp.status_code == 200
    assert len(m_resp.json()["features"]) == 1

    # Districts endpoint reports honest limitation rather than fabricating boundaries
    d_resp = client.get("/gis/regions/districts", params={"state": "Meghalaya"})
    assert d_resp.status_code == 200
    assert d_resp.json()["available"] is False


def test_geo_utils_crs_transform_bbox_and_mask_polygons(tmp_path):
    validate_coordinates(25.5788, 91.8933)
    with pytest.raises(ValueError):
        validate_coordinates(95.0, 91.8)

    bbox = parse_bbox("91.0,25.0,92.5,26.0")
    assert bbox == (91.0, 25.0, 92.5, 26.0)
    assert geometry_intersects_bbox({"type": "Point", "coordinates": [91.89, 25.57]}, bbox) is True
    assert geometry_intersects_bbox({"type": "Point", "coordinates": [88.60, 27.33]}, bbox) is False

    # UTM Zone 46N (EPSG:32646) -> WGS84 (EPSG:4326)
    utm_bounds = {"left": 380000.0, "bottom": 2820000.0, "right": 385000.0, "top": 2825000.0}
    wgs = transform_bounds_to_wgs84(utm_bounds, "EPSG:32646")
    assert 91.0 < wgs["left"] < 92.5
    assert 25.0 < wgs["bottom"] < 26.0

    # Synthetic georeferenced mask -> GeoJSON polygons
    tif_path = str(tmp_path / "synthetic_mask.tif")
    mask = np.zeros((32, 32), dtype=np.uint8)
    mask[8:16, 8:16] = 1
    tr = from_bounds(91.85, 25.55, 91.90, 25.60, 32, 32)
    with rasterio.open(
        tif_path, "w", driver="GTiff", height=32, width=32, count=1,
        dtype=np.uint8, crs="EPSG:4326", transform=tr
    ) as dst:
        dst.write(mask, 1)

    polys = mask_to_geojson_polygons(tif_path)
    assert len(polys) >= 1
    assert polys[0]["geometry"]["type"] == "Polygon"


def test_gis_layers_features_pagination_and_missing_layer():
    lyrs = client.get("/gis/layers")
    assert lyrs.status_code == 200
    data = lyrs.json()
    assert data["count"] == 10
    ids = {l["layer_id"] for l in data["layers"]}
    assert "phase1_detections" in ids
    assert "phase2_susceptibility" in ids
    assert "phase3_dynamic_risk" in ids
    assert "emergency_resources" in ids
    assert "road_features" in ids
    assert "vulnerable_settlements" in ids

    assert client.get("/gis/layers/phase3_dynamic_risk").status_code == 200
    assert client.get("/gis/layers/nonexistent_layer").status_code == 404

    fc_resp = client.get(
        "/gis/layers/phase3_dynamic_risk/features",
        params={"bbox": "88.0,21.0,97.5,30.0", "limit": 5, "offset": 0},
    )
    assert fc_resp.status_code == 200
    fc = fc_resp.json()
    assert fc["type"] == "FeatureCollection"
    assert fc["returned_count"] <= 5


def test_gis_location_hotspots_and_summary():
    # Shillong, Meghalaya point-in-polygon check
    loc = client.get("/gis/location", params={"latitude": 25.5788, "longitude": 91.8933})
    assert loc.status_code == 200
    assert loc.json()["state"] == "Meghalaya"

    hs = client.get("/gis/hotspots", params={"state": "Meghalaya"})
    assert hs.status_code == 200
    assert "methodology" in hs.json()

    sm = client.get("/gis/summary")
    assert sm.status_code == 200
    assert len(sm.json()["states_supported"]) == 8


def test_geometry_validation_bbox_limits_and_convenience_routes():
    from app.gis.geo_utils import validate_geojson_geometry, validate_bbox_span

    # Valid polygon
    geom, bounds = validate_geojson_geometry(
        {"type": "Polygon", "coordinates": [[[91.7, 25.2], [91.8, 25.2], [91.8, 25.3], [91.7, 25.3], [91.7, 25.2]]]}
    )
    assert not geom.is_empty
    assert bounds == (91.7, 25.2, 91.8, 25.3)

    # Empty geometry
    with pytest.raises(ValueError):
        validate_geojson_geometry({"type": "Point", "coordinates": []})

    # Self-intersecting bowtie polygon
    with pytest.raises(ValueError):
        validate_geojson_geometry(
            {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]}
        )

    # Large-area bbox guard
    with pytest.raises(ValueError):
        validate_bbox_span((60.0, 10.0, 95.0, 35.0))

    assert client.get("/gis/risk", params={"bbox": "60.0,10.0,95.0,35.0"}).status_code == 400
    assert client.get("/gis/risk", params={"bbox": "88.0,21.0,97.5,30.0", "limit": 5}).status_code == 200
    assert client.get("/gis/susceptibility", params={"bbox": "88.0,21.0,97.5,30.0", "limit": 5}).status_code == 200
    assert client.get("/gis/detections", params={"bbox": "88.0,21.0,97.5,30.0", "limit": 5}).status_code == 200

    # Honest SQLite backend reporting (no false PostGIS claim)
    h = client.get("/gis/health").json()
    assert h["database_info"]["postgis_spatial_index_active"] is False


def test_osm_import_deduplication_and_proximity_exposure(monkeypatch):
    import httpx
    from app.db.database import get_db_connection

    synthetic_overpass = {
        "elements": [
            {
                "type": "way",
                "id": 999001,
                "tags": {"highway": "primary", "name": "Synthetic Test Highway SH-5"},
                "geometry": [{"lat": 25.270, "lon": 91.730}, {"lat": 25.275, "lon": 91.735}],
            },
            {
                "type": "way",
                "id": 999002,
                "tags": {"highway": "secondary", "name": "Synthetic Broken Road"},
                "geometry": [{"lat": 25.270, "lon": 91.730}],  # Invalid (< 2 points)
            },
            {
                "type": "node",
                "id": 999003,
                "lat": 25.271,
                "lon": 91.732,
                "tags": {"place": "village", "name": "Synthetic Sohra Village", "population": "1200"},
            },
        ]
    }

    class DummyResp:
        def raise_for_status(self):
            return None
        def json(self):
            return synthetic_overpass

    class DummyClient:
        def __init__(self, *args, **kwargs):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *args):
            return False
        async def post(self, url, data=None):
            return DummyResp()

    monkeypatch.setattr(httpx, "AsyncClient", DummyClient)

    # Clean up any prior synthetic test rows first
    conn = get_db_connection()
    conn.execute("DELETE FROM road_features WHERE external_id IN ('way/999001', 'way/999002')")
    conn.execute("DELETE FROM vulnerable_settlements WHERE external_id = 'node/999003'")
    conn.commit()
    conn.close()

    r1 = client.post("/gis/import-osm-infrastructure", params={"bbox": "91.70,25.25,91.76,25.30"})
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["roads_inserted"] == 1
    assert d1["settlements_inserted"] == 1
    assert d1["invalid_geometries_skipped"] == 1

    # Duplicate import must skip duplicates cleanly via UNIQUE constraint
    r2 = client.post("/gis/import-osm-infrastructure", params={"bbox": "91.70,25.25,91.76,25.30"})
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["roads_inserted"] == 0
    assert d2["roads_duplicates_skipped"] == 1
    assert d2["settlements_inserted"] == 0
    assert d2["settlements_duplicates_skipped"] == 1

    # Proximity-based exposure query
    exp = client.get("/gis/exposure", params={"latitude": 25.271, "longitude": 91.732, "radius_km": 3.0})
    assert exp.status_code == 200
    ed = exp.json()
    assert ed["exposure_classification"] == "proximity_based_exposure_only_not_confirmed_impact"
    assert ed["roads_count"] >= 1
    assert ed["settlements_count"] >= 1

    # Clean up synthetic test rows
    conn = get_db_connection()
    conn.execute("DELETE FROM road_features WHERE external_id IN ('way/999001', 'way/999002')")
    conn.execute("DELETE FROM vulnerable_settlements WHERE external_id = 'node/999003'")
    conn.commit()
    conn.close()


def test_hotspot_ordering_by_risk_and_freshness(monkeypatch):
    from app.services.gis_service import gis_service

    fake_feats = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [91.8, 25.5]},
            "properties": {
                "location_id": "loc_a", "location_name": "Loc A", "region": "Meghalaya",
                "risk_score": 60.0, "risk_category": "HIGH", "completeness_score": 0.8,
                "timestamp": "2026-12-01T10:00:00Z",
            },
        },
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [91.9, 25.6]},
            "properties": {
                "location_id": "loc_b", "location_name": "Loc B", "region": "Meghalaya",
                "risk_score": 82.0, "risk_category": "CRITICAL", "completeness_score": 1.0,
                "timestamp": "2026-12-02T10:00:00Z",
            },
        },
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [91.7, 25.3]},
            "properties": {
                "location_id": "loc_c", "location_name": "Loc C", "region": "Meghalaya",
                "risk_score": 60.0, "risk_category": "HIGH", "completeness_score": 0.9,
                "timestamp": "2026-12-03T10:00:00Z",
            },
        },
    ]
    monkeypatch.setattr(gis_service, "_get_phase3_risk_features", lambda kind="risk": fake_feats)
    hs = gis_service.get_hotspots(state="Meghalaya")
    ids = [h["location_id"] for h in hs["hotspots"]]
    assert ids == ["loc_b", "loc_c", "loc_a"]
