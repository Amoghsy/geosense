import os
from typing import Optional
from fastapi import APIRouter, Query, HTTPException, status

from app.schemas.gis_schema import (
    GISHealthResponse,
    GISLayersListResponse,
    GISLayerMetadata,
    GISFeatureCollectionResponse,
    GISHotspotSummary,
    GISLocationResponse,
    GISSummaryResponse,
    GISExposureResponse,
    OSMInfrastructureImportResponse,
)
from app.services.gis_service import gis_service, STATES_GEOJSON_PATH
from app.db.database import DB_PATH, get_database_backend_info

router = APIRouter(prefix="/gis", tags=["Phase 4 — GIS & Spatial Mapping"])


@router.get("/health", response_model=GISHealthResponse, summary="GIS Module Health")
async def gis_health():
    db_info = get_database_backend_info()
    return GISHealthResponse(
        status="healthy",
        database_backend=f"SQLite ({os.path.basename(DB_PATH)}) + PostGIS schema ready",
        postgis_schema_available=True,
        ne_india_states_loaded=os.path.isfile(STATES_GEOJSON_PATH),
        database_info=db_info,
    )


@router.get("/layers", response_model=GISLayersListResponse, summary="List Available GIS Layers")
async def list_gis_layers():
    layers = gis_service.list_layers()
    return GISLayersListResponse(
        count=len(layers),
        layers=[GISLayerMetadata(**lyr) for lyr in layers],
    )


@router.get("/layers/{layer_id}", response_model=GISLayerMetadata, summary="Get GIS Layer Metadata")
async def get_gis_layer(layer_id: str):
    lyr = gis_service.get_layer(layer_id)
    if not lyr:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"GIS layer '{layer_id}' not found.",
        )
    return GISLayerMetadata(**lyr)


@router.get(
    "/layers/{layer_id}/features",
    response_model=GISFeatureCollectionResponse,
    summary="Query GeoJSON Features for a GIS Layer",
)
async def get_gis_layer_features(
    layer_id: str,
    bbox: Optional[str] = Query(None, description="min_lon,min_lat,max_lon,max_lat"),
    region: Optional[str] = Query(None, description="Filter by state/region name"),
    risk_category: Optional[str] = Query(None, description="Filter by LOW/MODERATE/HIGH/CRITICAL"),
    start_date: Optional[str] = Query(None, description="ISO timestamp lower bound"),
    end_date: Optional[str] = Query(None, description="ISO timestamp upper bound"),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    try:
        res = gis_service.get_layer_features(
            layer_id=layer_id,
            bbox=bbox,
            region=region,
            risk_category=risk_category,
            start_date=start_date,
            end_date=end_date,
            limit=limit,
            offset=offset,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    if res is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"GIS layer '{layer_id}' not found.",
        )
    return GISFeatureCollectionResponse(**res)


@router.get("/regions/states", summary="Get NE India State Boundaries (GeoJSON)")
async def get_state_boundaries(state: Optional[str] = Query(None, description="Optional state name filter")):
    return gis_service.get_state_boundaries(state=state)


@router.get("/regions/districts", summary="Get District Boundaries (if available)")
async def get_district_boundaries(state: Optional[str] = Query(None)):
    return gis_service.get_district_boundaries(state=state)


@router.get("/hotspots", response_model=GISHotspotSummary, summary="Get GIS Hotspots (HIGH/CRITICAL)")
async def get_gis_hotspots(
    state: Optional[str] = Query(None),
    risk_category: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
):
    return GISHotspotSummary(**gis_service.get_hotspots(state=state, risk_category=risk_category, limit=limit))


@router.get("/location", response_model=GISLocationResponse, summary="Inspect GeoSense Data at Coordinates")
async def inspect_gis_location(
    latitude: float = Query(..., ge=-90.0, le=90.0),
    longitude: float = Query(..., ge=-180.0, le=180.0),
):
    try:
        return GISLocationResponse(**gis_service.query_location(latitude, longitude))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.get("/summary", response_model=GISSummaryResponse, summary="Get Real GIS Summary Statistics")
async def get_gis_summary():
    return GISSummaryResponse(**gis_service.get_summary())


@router.get("/risk", response_model=GISFeatureCollectionResponse, summary="Query Phase 3 Risk Layer (BBox / Filters)")
async def get_gis_risk_layer(
    bbox: Optional[str] = Query(None, description="min_lon,min_lat,max_lon,max_lat"),
    region: Optional[str] = Query(None),
    risk_category: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    return await get_gis_layer_features("phase3_dynamic_risk", bbox, region, risk_category, start_date, end_date, limit, offset)


@router.get("/susceptibility", response_model=GISFeatureCollectionResponse, summary="Query Phase 2 Susceptibility Layer (BBox / Filters)")
async def get_gis_susceptibility_layer(
    bbox: Optional[str] = Query(None, description="min_lon,min_lat,max_lon,max_lat"),
    region: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    return await get_gis_layer_features("phase2_susceptibility", bbox, region, None, start_date, end_date, limit, offset)


@router.get("/detections", response_model=GISFeatureCollectionResponse, summary="Query Phase 1 Detection Footprints (BBox / Filters)")
async def get_gis_detections_layer(
    bbox: Optional[str] = Query(None, description="min_lon,min_lat,max_lon,max_lat"),
    region: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    return await get_gis_layer_features("phase1_detections", bbox, region, None, start_date, end_date, limit, offset)


@router.get("/exposure", response_model=GISExposureResponse, summary="Proximity-Based Exposure of Roads & Settlements")
async def get_gis_exposure(
    latitude: float = Query(..., ge=-90.0, le=90.0),
    longitude: float = Query(..., ge=-180.0, le=180.0),
    radius_km: float = Query(5.0, ge=0.2, le=50.0),
    limit: int = Query(50, ge=1, le=200),
):
    try:
        return GISExposureResponse(**gis_service.get_proximity_exposure(latitude, longitude, radius_km, limit))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/import-osm-infrastructure", response_model=OSMInfrastructureImportResponse, summary="Import OSM Roads & Settlements via Overpass API")
async def import_osm_infrastructure(
    bbox: str = Query(..., description="min_lon,min_lat,max_lon,max_lat (max 2.0x2.0 deg)"),
):
    try:
        res = await gis_service.import_osm_infrastructure(bbox=bbox)
        return OSMInfrastructureImportResponse(**res)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"Overpass API error: {exc}")


@router.get("/offline-pack", summary="Download Bounded GIS + Resource + Alert Offline Pack")
async def get_offline_pack(
    latitude: float = Query(..., ge=-90.0, le=90.0),
    longitude: float = Query(..., ge=-180.0, le=180.0),
    radius_km: float = Query(15.0, ge=2.0, le=50.0),
):
    from datetime import datetime, timezone
    import math
    from app.services.resource_service import resource_service
    from app.db.database import get_db_connection

    dlat = radius_km / 111.0
    dlon = radius_km / (111.0 * max(0.2, math.cos(math.radians(latitude))))
    bbox = f"{longitude - dlon:.5f},{latitude - dlat:.5f},{longitude + dlon:.5f},{latitude + dlat:.5f}"

    risk_fc = gis_service.get_layer_features("risk_zones", bbox=bbox, limit=100) or {"features": []}
    susc_fc = gis_service.get_layer_features("susceptibility_zones", bbox=bbox, limit=50) or {"features": []}
    det_fc = gis_service.get_layer_features("phase1_detections", bbox=bbox, limit=50) or {"features": []}
    hotspots = gis_service.get_hotspots(limit=30)
    resources = resource_service.search_nearby(
        latitude=latitude, longitude=longitude, radius_km=radius_km, operational_only=True, role="citizen"
    )

    alerts = []
    conn = get_db_connection()
    try:
        alerts = [
            dict(r)
            for r in conn.execute(
                "SELECT id, title, message, severity, state, status, created_at, published_at FROM alerts WHERE status = 'PUBLISHED' ORDER BY COALESCE(published_at, created_at) DESC LIMIT 20"
            ).fetchall()
        ]
    except Exception:
        alerts = []
    finally:
        conn.close()

    return {
        "pack_id": f"pack_{latitude:.3f}_{longitude:.3f}_{int(radius_km)}km",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "center": {"latitude": latitude, "longitude": longitude},
        "radius_km": radius_km,
        "bbox": bbox,
        "risk_features": risk_fc.get("features", []),
        "susceptibility_features": susc_fc.get("features", []),
        "detection_features": det_fc.get("features", []),
        "hotspots": hotspots.get("hotspots", []),
        "resources": resources.get("resources", []),
        "alerts": alerts,
        "tile_policy": {
            "provider": "OpenStreetMap via GeoSense Backend Tile Cache (/gis/tiles/{z}/{x}/{y}.png)",
            "attribution": "© OpenStreetMap contributors",
            "min_zoom": 9,
            "max_zoom": 12,
        },
    }


@router.get("/tiles/{z}/{x}/{y}.png", summary="Cached OpenStreetMap Tile Proxy")
async def get_osm_tile(z: int, x: int, y: int):
    import httpx
    from fastapi.responses import Response

    if z < 4 or z > 16 or x < 0 or y < 0 or x >= (1 << z) or y >= (1 << z):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid tile coordinates.")

    cache_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "tile_cache", str(z), str(x))
    cache_path = os.path.join(cache_dir, f"{y}.png")
    if os.path.isfile(cache_path):
        with open(cache_path, "rb") as f:
            return Response(content=f.read(), media_type="image/png", headers={"Cache-Control": "public, max-age=604800"})

    url = f"https://tile.openstreetmap.org/{z}/{x}/{y}.png"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(url, headers={"User-Agent": "GeoSense-Backend/1.0 (academic-landslide-risk-app)"})
            if resp.status_code == 200 and resp.content:
                os.makedirs(cache_dir, exist_ok=True)
                with open(cache_path, "wb") as f:
                    f.write(resp.content)
                return Response(content=resp.content, media_type="image/png", headers={"Cache-Control": "public, max-age=604800"})
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"Tile upstream returned {resp.status_code}")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"Tile fetch failed: {exc}")
