import os
import sys
import pytest
from fastapi.testclient import TestClient

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.main import app

client = TestClient(app)


def test_resources_ui_endpoint():
    resp = client.get("/resources-ui")
    assert resp.status_code == 200
    assert "text/html" in resp.headers["content-type"]


def test_resource_lifecycle_verification_and_role_access():
    # 1. Citizen cannot create a resource -> 403
    c_forb = client.post(
        "/resources?role=citizen",
        json={
            "resource_name": "Test Facility",
            "resource_type": "HOSPITAL",
            "latitude": 25.576,
            "longitude": 91.882,
        },
    )
    assert c_forb.status_code == 403

    # 2. Field officer registers a candidate hospital (starts PENDING & UNKNOWN)
    create_resp = client.post(
        "/resources?role=field_officer",
        json={
            "resource_name": "Test Shillong Hospital Fixture",
            "resource_type": "HOSPITAL",
            "state": "Meghalaya",
            "district": "East Khasi Hills",
            "latitude": 25.5760,
            "longitude": 91.8820,
            "contact_number": "+91-0000-000001",
            "is_public_contact": False,
            "capacity": None,
        },
    )
    assert create_resp.status_code == 201
    res = create_resp.json()
    rid = res["resource_id"]
    assert res["verification_status"] == "PENDING"
    assert res["operational_status"] == "UNKNOWN"
    assert res["availability_status"] == "UNKNOWN"
    assert res["capacity"] is None

    # 3. Citizen cannot see PENDING resource
    assert client.get(f"/resources/{rid}?role=citizen").status_code == 404

    # 4. Field officer cannot verify (Authority only) -> 403
    assert client.post(
        f"/resources/{rid}/verify?role=field_officer",
        json={"verification_status": "VERIFIED"},
    ).status_code == 403

    # 5. Authority verifies resource and sets operational & availability
    ver_resp = client.post(
        f"/resources/{rid}/verify?role=authority",
        json={
            "verification_status": "VERIFIED",
            "operational_status": "OPERATIONAL",
            "availability_status": "LIMITED",
            "notes": "Confirmed via test fixture",
        },
    )
    assert ver_resp.status_code == 200
    assert ver_resp.json()["verification_status"] == "VERIFIED"
    assert ver_resp.json()["last_verified_at"] is not None

    # 6. Citizen now sees VERIFIED resource, but private contact is redacted
    cit_get = client.get(f"/resources/{rid}?role=citizen")
    assert cit_get.status_code == 200
    assert "Restricted" in cit_get.json()["contact_number"]

    # 7. Edit & availability update + history check
    patch_resp = client.patch(
        f"/resources/{rid}?role=authority",
        json={"description": "Updated trauma fixture"},
    )
    assert patch_resp.status_code == 200

    avail_resp = client.patch(
        f"/resources/{rid}/availability?role=authority",
        json={"availability_status": "AVAILABLE", "capacity": 50, "current_occupancy": 10},
    )
    assert avail_resp.status_code == 200
    assert avail_resp.json()["remaining_capacity"] == 40

    hist_resp = client.get(f"/resources/{rid}/history?role=authority")
    assert hist_resp.status_code == 200
    assert hist_resp.json()["count"] >= 4

    # 8. Nearby spatial search, radius filtering, and recommendations
    near = client.get(
        "/resources/near",
        params={"latitude": 25.5788, "longitude": 91.8933, "radius_km": 10.0, "resource_type": "HOSPITAL"},
    )
    assert near.status_code == 200
    n_data = near.json()
    assert n_data["distance_type"] == "straight_line_haversine_km"
    assert any(r["resource_id"] == rid for r in n_data["resources"])

    rec = client.get("/resources/recommend", params={"latitude": 25.5788, "longitude": 91.8933, "radius_km": 25.0})
    assert rec.status_code == 200
    assert rec.json()["count"] >= 1

    # 9. GIS layer displays verified resource
    gis_res = client.get("/gis/layers/emergency_resources/features")
    assert gis_res.status_code == 200
    assert gis_res.json()["returned_count"] >= 1

    # 10. Phase 6 AI agent retrieves real verified resource
    chat_resp = client.post(
        "/agent/chat",
        json={"message": "Which verified hospitals are near Shillong?", "role": "citizen"},
    )
    assert chat_resp.status_code == 200
    assert "nearby_resource_finder_tool" in chat_resp.json()["tools_used"]
    assert chat_resp.json()["structured_data"]["nearby_resources"]["count"] >= 1


def test_rejected_resource_and_invalid_coordinates():
    r_bad = client.post(
        "/resources?role=authority",
        json={
            "resource_name": "Invalid Facility",
            "resource_type": "SHELTER",
            "latitude": 120.0,
            "longitude": 91.8,
        },
    )
    assert r_bad.status_code == 422

    # Register & reject a shelter
    cr = client.post(
        "/resources?role=authority",
        json={
            "resource_name": "Rejected Shelter Fixture",
            "resource_type": "SHELTER",
            "latitude": 25.58,
            "longitude": 91.89,
        },
    ).json()
    rej = client.post(
        f"/resources/{cr['resource_id']}/verify?role=authority",
        json={"verification_status": "REJECTED", "operational_status": "CLOSED", "availability_status": "UNAVAILABLE"},
    )
    assert rej.status_code == 200
    assert client.get(f"/resources/{cr['resource_id']}?role=citizen").status_code == 404

    stats = client.get("/resources/statistics?role=authority")
    assert stats.status_code == 200
    assert stats.json()["rejected_resources"] >= 1

    # Delete permission check: field_officer -> 403, authority -> 200
    assert client.delete(f"/resources/{cr['resource_id']}?role=field_officer").status_code == 403
    del_ok = client.delete(f"/resources/{cr['resource_id']}?role=authority")
    assert del_ok.status_code == 200
    assert del_ok.json()["deleted"] is True


def test_osm_candidate_import_idempotent_and_timeout_handling(monkeypatch):
    import httpx
    from app.db.database import get_db_connection

    # Clean up any prior synthetic OSM candidate
    conn = get_db_connection()
    conn.execute("DELETE FROM emergency_resources WHERE resource_name = 'Synthetic OSM Relief Hospital'")
    conn.commit()
    conn.close()

    synthetic_payload = {
        "elements": [
            {
                "type": "node",
                "id": 888001,
                "lat": 25.575,
                "lon": 91.885,
                "tags": {"amenity": "hospital", "name": "Synthetic OSM Relief Hospital"},
            },
            {
                "type": "node",
                "id": 888002,
                "lat": 25.576,
                "lon": 91.886,
                "tags": {"amenity": "shelter"},  # Missing name -> invalid_skipped
            },
        ]
    }

    class DummyResp:
        def raise_for_status(self):
            return None
        def json(self):
            return synthetic_payload

    class DummyClient:
        def __init__(self, *a, **kw):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *a):
            return False
        async def post(self, url, data=None):
            return DummyResp()

    monkeypatch.setattr(httpx, "AsyncClient", DummyClient)

    r1 = client.post("/resources/import-osm?latitude=25.575&longitude=91.885&radius_km=5&role=authority")
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["imported_count"] == 1
    assert d1["invalid_skipped"] == 1
    assert d1["verification_status"] == "PENDING"

    # Repeat import must skip duplicate
    r2 = client.post("/resources/import-osm?latitude=25.575&longitude=91.885&radius_km=5&role=authority")
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["imported_count"] == 0
    assert d2["skipped_duplicates"] == 1

    # Timeout -> 502 Bad Gateway
    class TimeoutClient:
        def __init__(self, *a, **kw):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *a):
            return False
        async def post(self, url, data=None):
            raise httpx.TimeoutException("overpass timeout")

    monkeypatch.setattr(httpx, "AsyncClient", TimeoutClient)
    r_err = client.post("/resources/import-osm?latitude=25.575&longitude=91.885&radius_km=5&role=authority")
    assert r_err.status_code == 502

    conn = get_db_connection()
    conn.execute("DELETE FROM emergency_resources WHERE resource_name = 'Synthetic OSM Relief Hospital'")
    conn.commit()
    conn.close()


def test_hotspot_exposure_intersection_vs_proximity_and_response_priority(monkeypatch):
    from app.services.gis_service import gis_service

    monkeypatch.setattr(
        gis_service,
        "_get_phase1_features",
        lambda: [
            {
                "type": "Feature",
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[91.72, 25.26], [91.74, 25.26], [91.74, 25.28], [91.72, 25.28], [91.72, 25.26]]],
                },
                "properties": {"feature_kind": "landslide_mask_polygon", "landslide_detected": True},
            }
        ],
    )
    monkeypatch.setattr(
        gis_service,
        "_get_road_features",
        lambda: [
            {
                "type": "Feature",
                "id": "road_hit",
                "geometry": {"type": "LineString", "coordinates": [[91.725, 25.270], [91.735, 25.272]]},
                "properties": {"name": "Intersecting SH-5", "highway_type": "primary", "source": "Fixture"},
            },
            {
                "type": "Feature",
                "id": "road_near",
                "geometry": {"type": "LineString", "coordinates": [[91.750, 25.270], [91.755, 25.272]]},
                "properties": {"name": "Nearby Road", "highway_type": "secondary", "source": "Fixture"},
            },
        ],
    )
    monkeypatch.setattr(
        gis_service,
        "_get_settlement_features",
        lambda: [
            {
                "type": "Feature",
                "id": "set_near",
                "geometry": {"type": "Point", "coordinates": [91.752, 25.271]},
                "properties": {"name": "Nearby Village Fixture", "place_type": "village", "population": 800, "source": "Fixture"},
            }
        ],
    )

    exp = client.get("/resources/exposure", params={"latitude": 25.271, "longitude": 91.731, "radius_km": 5.0})
    assert exp.status_code == 200
    ed = exp.json()
    assert ed["exposed_roads_count"] == 2
    classes = {r["id"]: r["exposure_class"] for r in ed["exposed_roads"]}
    assert classes["road_hit"] == "intersecting_detection_footprint"
    assert classes["road_near"] == "near_hotspot_proximity_only"
    assert ed["exposed_settlements"][0]["exposure_class"] == "potentially_exposed_proximity_only"

    prio = client.get("/resources/response-priority", params={"latitude": 25.271, "longitude": 91.731, "radius_km": 10.0})
    assert prio.status_code == 200
    pd = prio.json()
    assert pd["is_calibrated_probability"] is False
    assert pd["priority_level"] in {"LOW", "MODERATE", "HIGH", "CRITICAL"}
    assert any("human approval" in s.lower() for s in pd["suggested_next_steps"])


def test_cross_client_shelter_creation_persistence_and_citizen_discovery():
    import uuid
    from app.services.auth_service import ADMIN_PROVISION_SECRET

    suf = uuid.uuid4().hex[:6]
    auth = client.post(
        "/auth/register",
        json={
            "email": f"admin_{suf}@geosense.in",
            "password": "Password123!",
            "full_name": "Desktop Admin",
            "role": "AUTHORITY",
            "provision_secret": ADMIN_PROVISION_SECRET,
        },
    ).json()
    auth_hdr = {"Authorization": f"Bearer {auth['access_token']}"}

    cit = client.post(
        "/auth/register",
        json={
            "email": f"cit_{suf}@geosense.in",
            "password": "Password123!",
            "full_name": "Mobile Citizen",
            "role": "CITIZEN",
        },
    ).json()
    cit_hdr = {"Authorization": f"Bearer {cit['access_token']}"}

    # 1. Citizen JWT cannot escalate to role=authority -> 403
    esc = client.post(
        "/resources?role=authority",
        headers=cit_hdr,
        json={"resource_name": "Escalated Shelter", "resource_type": "SHELTER", "latitude": 25.57, "longitude": 91.89},
    )
    assert esc.status_code == 403

    # 2. Occupancy > capacity rejected -> 400
    bad_cap = client.post(
        "/resources?role=authority",
        headers=auth_hdr,
        json={
            "resource_name": "Overfilled Shelter",
            "resource_type": "SHELTER",
            "latitude": 25.57,
            "longitude": 91.89,
            "capacity": 20,
            "current_occupancy": 30,
        },
    )
    assert bad_cap.status_code == 400

    # 3. Admin creates shelter, verifies it, confirms persistence + citizen discovery
    cr = client.post(
        "/resources?role=authority",
        headers=auth_hdr,
        json={
            "resource_name": f"Desktop Acceptance Shelter {suf}",
            "resource_type": "SHELTER",
            "state": "Meghalaya",
            "district": "East Khasi Hills",
            "latitude": 25.5788,
            "longitude": 91.8933,
            "capacity": 100,
            "current_occupancy": 15,
            "is_public_contact": True,
            "contact_number": "+91-364-000000",
        },
    )
    assert cr.status_code == 201
    rid = cr.json()["resource_id"]

    ver = client.post(
        f"/resources/{rid}/verify?role=authority",
        headers=auth_hdr,
        json={"verification_status": "VERIFIED", "operational_status": "OPERATIONAL", "availability_status": "AVAILABLE"},
    )
    assert ver.status_code == 200

    # Shared DB & GIS check (used by backend HTML resources.html & gis.html)
    assert client.get(f"/resources/{rid}?role=authority", headers=auth_hdr).status_code == 200
    # Citizen mobile discovery endpoint
    near = client.get(
        "/citizen/resources/near",
        headers=cit_hdr,
        params={"latitude": 25.5788, "longitude": 91.8933, "radius_km": 10, "resource_type": "SHELTER"},
    )
    assert near.status_code == 200
    assert any(r["resource_id"] == rid for r in near.json()["resources"])

    # Clean up test record
    assert client.delete(f"/resources/{rid}?role=authority", headers=auth_hdr).status_code == 200
