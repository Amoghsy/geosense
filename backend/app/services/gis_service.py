import os
import json
import glob
import uuid
import logging
from datetime import datetime, timezone
from typing import Dict, Any, Optional, List, Tuple

import httpx
from shapely.geometry import Point, shape, box, mapping

from app.db.database import (
    get_db_connection,
    init_db,
    ensure_phase7_resource_schema,
    get_database_backend_info,
    DB_PATH,
)
from app.gis.geo_utils import (
    validate_coordinates,
    parse_bbox,
    validate_bbox_span,
    validate_geojson_geometry,
    haversine_km,
    transform_bounds_to_wgs84,
    mask_to_geojson_polygons,
    geometry_intersects_bbox,
)

OVERPASS_URL = os.getenv("OVERPASS_API_URL", "https://overpass-api.de/api/interpreter")

logger = logging.getLogger("geosense.gis_service")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RESULTS_DIR = os.path.abspath(os.getenv("RESULT_DIR", os.path.join(BASE_DIR, "results")))
STATES_GEOJSON_PATH = os.path.join(BASE_DIR, "app", "data", "ne_india_states.geojson")

NE_STATES_LIST = [
    "Arunachal Pradesh",
    "Assam",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Sikkim",
    "Tripura",
]


class GISService:
    def __init__(self):
        self._states_cache: Optional[Dict[str, Any]] = None
        self._layer_enabled_state: Dict[str, bool] = {}
        init_db()
        ensure_phase7_resource_schema()

    def _load_states_geojson(self) -> Dict[str, Any]:
        if self._states_cache is not None:
            return self._states_cache
        if not os.path.isfile(STATES_GEOJSON_PATH):
            return {
                "type": "FeatureCollection",
                "source": "Unavailable",
                "features": [],
            }
        with open(STATES_GEOJSON_PATH, "r", encoding="utf-8") as f:
            self._states_cache = json.load(f)
        return self._states_cache

    def _find_state_for_point(self, lat: float, lon: float) -> Optional[str]:
        gj = self._load_states_geojson()
        pt = Point(lon, lat)
        for feat in gj.get("features", []):
            geom = shape(feat["geometry"])
            if geom.contains(pt):
                return feat.get("properties", {}).get("shapeName")
        return None

    def _get_phase1_features(self) -> List[Dict[str, Any]]:
        """Read verified Phase 1 Prithvi detections with valid geospatial bounds/masks."""
        features: List[Dict[str, Any]] = []
        det_dir = os.path.join(RESULTS_DIR, "detections")
        if not os.path.isdir(det_dir):
            return features

        for meta_path in glob.glob(os.path.join(det_dir, "*", "result.json")):
            try:
                with open(meta_path, "r", encoding="utf-8") as f:
                    meta = json.load(f)
                geo = meta.get("geospatial", {})
                if not geo.get("has_georeference") or not geo.get("bounds"):
                    continue
                crs_str = geo.get("crs") or "EPSG:4326"
                wgs_bounds = transform_bounds_to_wgs84(geo["bounds"], crs_str)
                footprint = mapping(
                    box(
                        wgs_bounds["left"],
                        wgs_bounds["bottom"],
                        wgs_bounds["right"],
                        wgs_bounds["top"],
                    )
                )
                det = meta.get("detection", {})
                ts = meta.get("timestamp")
                did = meta.get("detection_id") or meta.get("result_id")
                cx = (wgs_bounds["left"] + wgs_bounds["right"]) / 2.0
                cy = (wgs_bounds["bottom"] + wgs_bounds["top"]) / 2.0
                state = self._find_state_for_point(cy, cx)

                # Extract polygonized landslide mask features if landslides detected
                georef_tif = os.path.join(os.path.dirname(meta_path), "georeferenced_mask.tif")
                poly_feats = mask_to_geojson_polygons(georef_tif, max_polygons=50) if det.get("landslide_detected") else []

                features.append(
                    {
                        "type": "Feature",
                        "id": f"p1_{did}",
                        "geometry": footprint,
                        "properties": {
                            "layer": "phase1_detections",
                            "detection_id": did,
                            "model": meta.get("model"),
                            "landslide_detected": det.get("landslide_detected"),
                            "landslide_pixel_percentage": det.get("landslide_pixel_percentage"),
                            "timestamp": ts,
                            "source_crs": crs_str,
                            "region": state,
                            "mask_polygons_count": len(poly_feats),
                        },
                    }
                )
                for idx, pf in enumerate(poly_feats):
                    pf["id"] = f"p1_{did}_poly_{idx}"
                    pf["properties"].update(
                        {
                            "layer": "phase1_detections",
                            "detection_id": did,
                            "timestamp": ts,
                            "region": state,
                            "feature_kind": "landslide_mask_polygon",
                        }
                    )
                    features.append(pf)
            except Exception as exc:
                logger.warning(f"Skipping Phase 1 feature {meta_path}: {exc}")
        return features

    def _get_phase2_features(self) -> List[Dict[str, Any]]:
        """Read verified Phase 2 susceptibility analyses with valid coordinates or GeoJSON."""
        features: List[Dict[str, Any]] = []
        if not os.path.isfile(DB_PATH):
            return features
        conn = get_db_connection()
        try:
            rows = conn.execute(
                "SELECT * FROM susceptibility_analyses ORDER BY created_at DESC LIMIT 500"
            ).fetchall()
            for r in rows:
                aid = r["id"]
                geojson_path = os.path.join(RESULTS_DIR, "susceptibility", aid, "susceptibility_map.geojson")
                if os.path.isfile(geojson_path):
                    with open(geojson_path, "r", encoding="utf-8") as f:
                        gj = json.load(f)
                    for idx, feat in enumerate(gj.get("features", [])):
                        feat["id"] = f"p2_{aid}_{idx}"
                        feat["properties"]["analysis_id"] = aid
                        feat["properties"]["region"] = r["region_id"]
                        feat["properties"]["coverage_status"] = r["coverage_status"]
                        feat["properties"]["timestamp"] = r["created_at"]
                        features.append(feat)
                elif r["latitude"] is not None and r["longitude"] is not None:
                    features.append(
                        {
                            "type": "Feature",
                            "id": f"p2_{aid}",
                            "geometry": {"type": "Point", "coordinates": [r["longitude"], r["latitude"]]},
                            "properties": {
                                "analysis_id": aid,
                                "susceptibility_score": r["susceptibility_value"],
                                "susceptibility_class": r["susceptibility_class"],
                                "region": r["region_id"],
                                "coverage_status": r["coverage_status"],
                                "model_repository": r["model_repository"],
                                "timestamp": r["created_at"],
                            },
                        }
                    )
        finally:
            conn.close()
        return features

    def _get_phase3_risk_features(self, layer_kind: str = "risk") -> List[Dict[str, Any]]:
        """Read latest Phase 3 dynamic risk / rainfall / terrain features per location."""
        features: List[Dict[str, Any]] = []
        if not os.path.isfile(DB_PATH):
            return features
        conn = get_db_connection()
        try:
            rows = conn.execute(
                """
                SELECT * FROM risk_assessments r1
                WHERE assessment_time = (
                    SELECT MAX(r2.assessment_time) FROM risk_assessments r2
                    WHERE r2.location_id = r1.location_id
                )
                ORDER BY assessment_time DESC LIMIT 500
                """
            ).fetchall()
            for r in rows:
                payload = json.loads(r["raw_payload"])
                state = self._find_state_for_point(r["latitude"], r["longitude"])
                if layer_kind == "risk":
                    props = {
                        "assessment_id": r["id"],
                        "location_id": r["location_id"],
                        "location_name": payload.get("location_name"),
                        "risk_score": r["risk_score"],
                        "risk_category": r["risk_category"],
                        "completeness_score": r["completeness_score"],
                        "missing_factors": json.loads(r["missing_factors"]),
                        "explanation": r["explanation"],
                        "region": state,
                        "timestamp": r["assessment_time"],
                    }
                elif layer_kind == "rainfall":
                    rain = payload.get("rainfall_indicators", {})
                    obs = rain.get("observed_windows", {})
                    fc = rain.get("forecast_windows", {})
                    props = {
                        "location_id": r["location_id"],
                        "location_name": payload.get("location_name"),
                        "rainfall_24h_mm": obs.get("24h", {}).get("rainfall_mm"),
                        "rainfall_72h_mm": obs.get("72h", {}).get("rainfall_mm"),
                        "forecast_24h_mm": fc.get("next_24h", {}).get("rainfall_mm"),
                        "awi_proxy": rain.get("awi_proxy", {}).get("awi_value"),
                        "region": state,
                        "timestamp": r["assessment_time"],
                    }
                else:
                    terr = payload.get("terrain_info", {})
                    if not terr.get("available"):
                        continue
                    props = {
                        "location_id": r["location_id"],
                        "elevation_m": terr.get("elevation_m"),
                        "slope_deg": terr.get("slope_deg"),
                        "terrain_score": terr.get("terrain_score"),
                        "region": state,
                        "timestamp": r["assessment_time"],
                    }
                features.append(
                    {
                        "type": "Feature",
                        "id": f"p3_{layer_kind}_{r['id']}",
                        "geometry": {"type": "Point", "coordinates": [r["longitude"], r["latitude"]]},
                        "properties": props,
                    }
                )
        finally:
            conn.close()
        return features

    def _get_table_point_features(self, table: str, where_clause: str = "") -> List[Dict[str, Any]]:
        features: List[Dict[str, Any]] = []
        if not os.path.isfile(DB_PATH):
            return features
        conn = get_db_connection()
        try:
            sql = f"SELECT * FROM {table} {where_clause} ORDER BY created_at DESC LIMIT 500"
            for r in conn.execute(sql).fetchall():
                d = dict(r)
                lat = d.pop("latitude")
                lon = d.pop("longitude")
                features.append(
                    {
                        "type": "Feature",
                        "id": d["id"],
                        "geometry": {"type": "Point", "coordinates": [lon, lat]},
                        "properties": d,
                    }
                )
        finally:
            conn.close()
        return features

    def _get_road_features(self) -> List[Dict[str, Any]]:
        features: List[Dict[str, Any]] = []
        if not os.path.isfile(DB_PATH):
            return features
        conn = get_db_connection()
        try:
            rows = conn.execute(
                "SELECT * FROM road_features ORDER BY imported_at DESC LIMIT 500"
            ).fetchall()
            for r in rows:
                try:
                    geom_dict = json.loads(r["geometry_json"])
                    validate_geojson_geometry(geom_dict)
                except Exception:
                    continue
                props = json.loads(r["properties_json"]) if r["properties_json"] else {}
                props.update(
                    {
                        "name": r["name"],
                        "highway_type": r["highway_type"],
                        "source": r["source"],
                        "external_id": r["external_id"],
                        "region": r["region_id"],
                        "imported_at": r["imported_at"],
                    }
                )
                features.append(
                    {
                        "type": "Feature",
                        "id": r["id"],
                        "geometry": geom_dict,
                        "properties": props,
                    }
                )
        finally:
            conn.close()
        return features

    def _get_settlement_features(self) -> List[Dict[str, Any]]:
        features: List[Dict[str, Any]] = []
        if not os.path.isfile(DB_PATH):
            return features
        conn = get_db_connection()
        try:
            rows = conn.execute(
                "SELECT * FROM vulnerable_settlements ORDER BY imported_at DESC LIMIT 500"
            ).fetchall()
            for r in rows:
                try:
                    validate_coordinates(r["latitude"], r["longitude"])
                except Exception:
                    continue
                props = json.loads(r["properties_json"]) if r["properties_json"] else {}
                props.update(
                    {
                        "name": r["name"],
                        "place_type": r["place_type"],
                        "population": r["population"],
                        "source": r["source"],
                        "external_id": r["external_id"],
                        "region": r["region_id"],
                        "imported_at": r["imported_at"],
                    }
                )
                features.append(
                    {
                        "type": "Feature",
                        "id": r["id"],
                        "geometry": {"type": "Point", "coordinates": [r["longitude"], r["latitude"]]},
                        "properties": props,
                    }
                )
        finally:
            conn.close()
        return features

    def list_layers(self) -> List[Dict[str, Any]]:
        now_iso = datetime.now(timezone.utc).isoformat()
        p1 = self._get_phase1_features()
        p2 = self._get_phase2_features()
        p3_risk = self._get_phase3_risk_features("risk")
        p3_rain = self._get_phase3_risk_features("rainfall")
        terrain = self._get_phase3_risk_features("terrain")
        cit_inc = self._get_table_point_features("incidents", "WHERE reporter_type = 'citizen'")
        ver_inc = self._get_table_point_features("incidents", "WHERE status = 'verified'")
        res_pts = self._get_table_point_features("emergency_resources", "WHERE verification_status = 'VERIFIED'")
        roads = self._get_road_features()
        settlements = self._get_settlement_features()

        catalog = [
            {
                "layer_id": "phase1_detections",
                "layer_name": "Satellite Landslide Detections (Phase 1)",
                "layer_type": "polygon",
                "source": "IBM/NASA Prithvi-EO-2.0-300M (srivassid/prithvi-landslide)",
                "description": "Georeferenced satellite footprints and detected landslide mask polygons.",
                "crs": "EPSG:4326",
                "geographic_coverage": "Uploaded Sentinel-2 / Landslide4Sense scenes",
                "resolution": "10m (Sentinel-2)",
                "last_updated": now_iso,
                "availability_status": "available" if p1 else "empty",
                "feature_count": len(p1),
            },
            {
                "layer_id": "phase2_susceptibility",
                "layer_name": "Multimodal Baseline Susceptibility (Phase 2)",
                "layer_type": "polygon_or_point",
                "source": "vinukatashidu/landslide-detection-multimodal",
                "description": "Patch-level susceptibility scores (uncalibrated academic prototype).",
                "crs": "EPSG:4326",
                "geographic_coverage": "Uploaded 6-channel multimodal patches",
                "resolution": "224x224 patch",
                "last_updated": now_iso,
                "availability_status": "available" if p2 else "empty",
                "feature_count": len(p2),
            },
            {
                "layer_id": "phase3_dynamic_risk",
                "layer_name": "Dynamic Weather-Integrated Risk (Phase 3)",
                "layer_type": "point",
                "source": "GeoSense Dynamic Risk Fusion Engine + Open-Meteo",
                "description": "Latest 0-100 heuristic risk index and category per assessed location.",
                "crs": "EPSG:4326",
                "geographic_coverage": "North Eastern India assessed coordinates",
                "resolution": "Open-Meteo grid (~11-25 km)",
                "last_updated": now_iso,
                "availability_status": "available" if p3_risk else "empty",
                "feature_count": len(p3_risk),
            },
            {
                "layer_id": "phase3_rainfall",
                "layer_name": "Observed & Forecast Rainfall (Phase 3)",
                "layer_type": "point",
                "source": "Open-Meteo Forecast & Historical Archive APIs",
                "description": "24h/72h observed rainfall, 24h forecast, and AWI proxy.",
                "crs": "EPSG:4326",
                "geographic_coverage": "North Eastern India assessed coordinates",
                "resolution": "Open-Meteo grid",
                "last_updated": now_iso,
                "availability_status": "available" if p3_rain else "empty",
                "feature_count": len(p3_rain),
            },
            {
                "layer_id": "terrain_attributes",
                "layer_name": "Verified Terrain Attributes",
                "layer_type": "point",
                "source": "User/GIS supplied elevation and slope",
                "description": "Verified elevation (m) and slope (deg) attached to assessments.",
                "crs": "EPSG:4326",
                "geographic_coverage": "Assessed points with terrain inputs",
                "resolution": "Point",
                "last_updated": now_iso,
                "availability_status": "available" if terrain else "empty",
                "feature_count": len(terrain),
            },
            {
                "layer_id": "citizen_incidents",
                "layer_name": "Citizen-Reported Incidents",
                "layer_type": "point",
                "source": "GeoSense Citizen Reporting",
                "description": "Unverified citizen-submitted landslide reports.",
                "crs": "EPSG:4326",
                "geographic_coverage": "North Eastern India",
                "resolution": "Point",
                "last_updated": now_iso,
                "availability_status": "available" if cit_inc else "unavailable",
                "feature_count": len(cit_inc),
            },
            {
                "layer_id": "verified_incidents",
                "layer_name": "Field-Officer Verified Incidents",
                "layer_type": "point",
                "source": "GeoSense Field Officer Verification",
                "description": "Verified landslide incidents confirmed by field officers.",
                "crs": "EPSG:4326",
                "geographic_coverage": "North Eastern India",
                "resolution": "Point",
                "last_updated": now_iso,
                "availability_status": "available" if ver_inc else "unavailable",
                "feature_count": len(ver_inc),
            },
            {
                "layer_id": "emergency_resources",
                "layer_name": "Emergency Resources (Hospitals & Shelters)",
                "layer_type": "point",
                "source": "Verified Emergency Resources (Phase 7)",
                "description": "Verified hospitals, shelters, and rescue centres.",
                "crs": "EPSG:4326",
                "geographic_coverage": "North Eastern India",
                "resolution": "Point",
                "last_updated": now_iso,
                "availability_status": "available" if res_pts else "unavailable",
                "feature_count": len(res_pts),
            },
            {
                "layer_id": "road_features",
                "layer_name": "Road Network (OSM Overpass)",
                "layer_type": "line",
                "source": "OpenStreetMap Overpass API (ODbL)",
                "description": "Imported primary/secondary/tertiary roads for proximity-based exposure checks.",
                "crs": "EPSG:4326",
                "geographic_coverage": "Imported AOI bounding boxes in NE India",
                "resolution": "Vector LineString",
                "last_updated": now_iso,
                "availability_status": "available" if roads else "empty",
                "feature_count": len(roads),
            },
            {
                "layer_id": "vulnerable_settlements",
                "layer_name": "Settlements & Villages (OSM Overpass)",
                "layer_type": "point",
                "source": "OpenStreetMap Overpass API (ODbL)",
                "description": "Imported towns/villages/hamlets for proximity-based exposure checks.",
                "crs": "EPSG:4326",
                "geographic_coverage": "Imported AOI bounding boxes in NE India",
                "resolution": "Vector Point",
                "last_updated": now_iso,
                "availability_status": "available" if settlements else "empty",
                "feature_count": len(settlements),
            },
        ]

        for item in catalog:
            item["enabled"] = self._layer_enabled_state.get(item["layer_id"], True)
        return catalog

    def get_layer(self, layer_id: str) -> Optional[Dict[str, Any]]:
        for lyr in self.list_layers():
            if lyr["layer_id"] == layer_id:
                return lyr
        return None

    def get_layer_features(
        self,
        layer_id: str,
        bbox: Optional[str] = None,
        region: Optional[str] = None,
        risk_category: Optional[str] = None,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Optional[Dict[str, Any]]:
        raw_map = {
            "phase1_detections": lambda: self._get_phase1_features(),
            "phase2_susceptibility": lambda: self._get_phase2_features(),
            "phase3_dynamic_risk": lambda: self._get_phase3_risk_features("risk"),
            "phase3_rainfall": lambda: self._get_phase3_risk_features("rainfall"),
            "terrain_attributes": lambda: self._get_phase3_risk_features("terrain"),
            "citizen_incidents": lambda: self._get_table_point_features("incidents", "WHERE reporter_type = 'citizen'"),
            "verified_incidents": lambda: self._get_table_point_features("incidents", "WHERE status = 'verified'"),
            "emergency_resources": lambda: self._get_table_point_features("emergency_resources", "WHERE verification_status = 'VERIFIED'"),
            "road_features": lambda: self._get_road_features(),
            "vulnerable_settlements": lambda: self._get_settlement_features(),
        }
        if layer_id not in raw_map:
            return None

        feats = raw_map[layer_id]()
        bbox_tuple = parse_bbox(bbox) if bbox else None
        if bbox_tuple:
            validate_bbox_span(bbox_tuple)

        filtered: List[Dict[str, Any]] = []
        for f in feats:
            props = f.get("properties", {})
            if bbox_tuple and not geometry_intersects_bbox(f["geometry"], bbox_tuple):
                continue
            if region:
                reg_val = str(props.get("region") or "").lower()
                if region.lower() not in reg_val:
                    continue
            if risk_category:
                if str(props.get("risk_category") or "").upper() != risk_category.upper():
                    continue
            ts = props.get("timestamp") or props.get("created_at")
            if start_date and ts and str(ts) < start_date:
                continue
            if end_date and ts and str(ts) > end_date:
                continue
            filtered.append(f)

        paginated = filtered[offset : offset + limit]
        return {
            "type": "FeatureCollection",
            "layer_id": layer_id,
            "crs": "EPSG:4326",
            "total_matched": len(filtered),
            "returned_count": len(paginated),
            "features": paginated,
        }

    def get_state_boundaries(self, state: Optional[str] = None) -> Dict[str, Any]:
        gj = self._load_states_geojson()
        if not state:
            return gj
        feats = [
            f for f in gj.get("features", [])
            if str(f.get("properties", {}).get("shapeName", "")).lower() == state.strip().lower()
        ]
        return {
            "type": "FeatureCollection",
            "source": gj.get("source"),
            "license": gj.get("license"),
            "crs": "EPSG:4326",
            "features": feats,
        }

    def get_district_boundaries(self, state: Optional[str] = None) -> Dict[str, Any]:
        return {
            "available": False,
            "state": state,
            "message": (
                "District-level (ADM2) boundary polygons are not bundled in this deployment; "
                "verified state-level (ADM1) boundaries from geoBoundaries IND ADM1 (CC BY 2.5 IN) are available at /gis/regions/states."
            ),
            "features": [],
        }

    def get_hotspots(
        self,
        state: Optional[str] = None,
        risk_category: Optional[str] = None,
        limit: int = 50,
    ) -> Dict[str, Any]:
        feats = self._get_phase3_risk_features("risk")
        hotspots = []
        for f in feats:
            p = f["properties"]
            cat = p.get("risk_category")
            if cat not in {"HIGH", "CRITICAL"}:
                continue
            if risk_category and cat != risk_category.upper():
                continue
            if state and str(p.get("region") or "").lower() != state.strip().lower():
                continue
            hotspots.append(
                {
                    "location_id": p["location_id"],
                    "location_name": p.get("location_name"),
                    "state": p.get("region"),
                    "coordinates": f["geometry"]["coordinates"],
                    "risk_score": p.get("risk_score"),
                    "risk_category": cat,
                    "completeness_score": p.get("completeness_score"),
                    "assessment_time": p.get("timestamp"),
                }
            )
        # Rank by risk_score descending, then assessment_time descending (freshest first)
        hotspots.sort(
            key=lambda h: (
                float(h.get("risk_score") if h.get("risk_score") is not None else -1.0),
                str(h.get("assessment_time") or ""),
            ),
            reverse=True,
        )
        return {
            "count": len(hotspots[:limit]),
            "methodology": (
                "Aggregates latest Phase 3 assessments per 0.001-deg grid cell where risk_category is HIGH or CRITICAL, "
                "ranked by risk_score DESC and assessment_time DESC (freshness). "
                "Represents a collection of elevated heuristic risk points, not a statistically validated spatial cluster model."
            ),
            "hotspots": hotspots[:limit],
        }

    def get_proximity_exposure(
        self,
        latitude: float,
        longitude: float,
        radius_km: float = 5.0,
        limit: int = 50,
    ) -> Dict[str, Any]:
        """
        Identify imported OSM roads and settlements within straight-line radius_km.
        Explicitly distinguishes proximity-based exposure from confirmed landslide impact.
        """
        validate_coordinates(latitude, longitude)
        pt = Point(longitude, latitude)
        roads_near: List[Dict[str, Any]] = []
        for f in self._get_road_features():
            geom = shape(f["geometry"])
            rep = geom.representative_point()
            d_km = haversine_km(latitude, longitude, rep.y, rep.x)
            # Also check exact shapely distance converted roughly (1 deg ~ 111 km) for long ways
            min_d_km = min(d_km, round(geom.distance(pt) * 111.0, 3))
            if min_d_km <= radius_km:
                roads_near.append(
                    {
                        "id": f["id"],
                        "name": f["properties"].get("name") or "Unnamed Road",
                        "highway_type": f["properties"].get("highway_type"),
                        "distance_km": min_d_km,
                        "source": f["properties"].get("source"),
                    }
                )
        roads_near.sort(key=lambda x: x["distance_km"])

        settlements_near: List[Dict[str, Any]] = []
        for f in self._get_settlement_features():
            lon2, lat2 = f["geometry"]["coordinates"]
            d_km = haversine_km(latitude, longitude, lat2, lon2)
            if d_km <= radius_km:
                settlements_near.append(
                    {
                        "id": f["id"],
                        "name": f["properties"].get("name"),
                        "place_type": f["properties"].get("place_type"),
                        "population": f["properties"].get("population"),
                        "distance_km": d_km,
                        "coordinates": [lon2, lat2],
                        "source": f["properties"].get("source"),
                    }
                )
        settlements_near.sort(key=lambda x: x["distance_km"])

        return {
            "latitude": latitude,
            "longitude": longitude,
            "radius_km": radius_km,
            "exposure_classification": "proximity_based_exposure_only_not_confirmed_impact",
            "disclaimer": (
                "Proximity to an assessed coordinate or hotspot indicates potential spatial exposure only; "
                "it does NOT confirm physical damage, road blockage, or verified landslide impact."
            ),
            "roads_count": len(roads_near[:limit]),
            "settlements_count": len(settlements_near[:limit]),
            "roads": roads_near[:limit],
            "settlements": settlements_near[:limit],
        }

    async def import_osm_infrastructure(
        self,
        bbox: str,
        timeout_seconds: float = 25.0,
    ) -> Dict[str, Any]:
        """
        Reproducibly import primary/secondary/tertiary roads and named settlements
        from OpenStreetMap Overpass API within a validated bounding box (max 2.0x2.0 deg).
        """
        min_lon, min_lat, max_lon, max_lat = parse_bbox(bbox)
        validate_bbox_span((min_lon, min_lat, max_lon, max_lat), max_lon_span=2.0, max_lat_span=2.0)

        query = f"""
        [out:json][timeout:{int(timeout_seconds)}];
        (
          way["highway"~"motorway|trunk|primary|secondary|tertiary"]({min_lat},{min_lon},{max_lat},{max_lon});
          node["place"~"city|town|village|hamlet"]({min_lat},{min_lon},{max_lat},{max_lon});
        );
        out body geom;
        """
        async with httpx.AsyncClient(timeout=timeout_seconds) as client:
            resp = await client.post(OVERPASS_URL, data={"data": query})
            resp.raise_for_status()
            payload = resp.json()

        elements = payload.get("elements") or []
        now_iso = datetime.now(timezone.utc).isoformat()
        source_name = "OpenStreetMap Overpass API (ODbL)"

        roads_inserted = 0
        roads_skipped = 0
        settlements_inserted = 0
        settlements_skipped = 0
        invalid_skipped = 0

        conn = get_db_connection()
        try:
            for el in elements:
                el_type = el.get("type")
                el_id = str(el.get("id"))
                tags = el.get("tags") or {}
                if el_type == "way" and "highway" in tags:
                    pts = el.get("geometry") or []
                    coords = [[float(p["lon"]), float(p["lat"])] for p in pts if "lon" in p and "lat" in p]
                    if len(coords) < 2:
                        invalid_skipped += 1
                        continue
                    geom_dict = {"type": "LineString", "coordinates": coords}
                    try:
                        geom_obj, bounds = validate_geojson_geometry(geom_dict)
                    except ValueError:
                        invalid_skipped += 1
                        continue
                    rep = geom_obj.representative_point()
                    region = self._find_state_for_point(rep.y, rep.x)
                    cur = conn.execute(
                        """
                        INSERT OR IGNORE INTO road_features (
                            id, source, external_id, name, highway_type, geometry_type, srid,
                            min_lon, min_lat, max_lon, max_lat, geometry_json, region_id,
                            properties_json, imported_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            f"road_{el_id}",
                            source_name,
                            f"way/{el_id}",
                            tags.get("name") or tags.get("ref"),
                            tags.get("highway"),
                            "LineString",
                            4326,
                            bounds[0],
                            bounds[1],
                            bounds[2],
                            bounds[3],
                            json.dumps(geom_dict),
                            region,
                            json.dumps({"surface": tags.get("surface"), "lanes": tags.get("lanes")}),
                            now_iso,
                        ),
                    )
                    if cur.rowcount > 0:
                        roads_inserted += 1
                    else:
                        roads_skipped += 1

                elif el_type == "node" and "place" in tags and "lat" in el and "lon" in el:
                    lat = float(el["lat"])
                    lon = float(el["lon"])
                    try:
                        validate_coordinates(lat, lon)
                    except ValueError:
                        invalid_skipped += 1
                        continue
                    name = tags.get("name") or f"OSM Node {el_id}"
                    pop_raw = tags.get("population")
                    try:
                        pop = int(str(pop_raw).replace(",", "")) if pop_raw else None
                    except ValueError:
                        pop = None
                    region = self._find_state_for_point(lat, lon)
                    cur = conn.execute(
                        """
                        INSERT OR IGNORE INTO vulnerable_settlements (
                            id, source, external_id, name, place_type, population,
                            latitude, longitude, srid, region_id, properties_json, imported_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            f"set_{el_id}",
                            source_name,
                            f"node/{el_id}",
                            name,
                            tags.get("place"),
                            pop,
                            lat,
                            lon,
                            4326,
                            region,
                            json.dumps({"wikidata": tags.get("wikidata")}),
                            now_iso,
                        ),
                    )
                    if cur.rowcount > 0:
                        settlements_inserted += 1
                    else:
                        settlements_skipped += 1
            conn.commit()
        finally:
            conn.close()

        return {
            "source": source_name,
            "bbox": [min_lon, min_lat, max_lon, max_lat],
            "imported_at": now_iso,
            "roads_inserted": roads_inserted,
            "roads_duplicates_skipped": roads_skipped,
            "settlements_inserted": settlements_inserted,
            "settlements_duplicates_skipped": settlements_skipped,
            "invalid_geometries_skipped": invalid_skipped,
        }

    def query_location(self, latitude: float, longitude: float) -> Dict[str, Any]:
        validate_coordinates(latitude, longitude)
        state = self._find_state_for_point(latitude, longitude)

        # Find nearest Phase 3 risk assessment within ~0.2 deg (~22 km)
        nearest_risk = None
        min_dist = 0.2
        for f in self._get_phase3_risk_features("risk"):
            lon2, lat2 = f["geometry"]["coordinates"]
            dist = ((latitude - lat2) ** 2 + (longitude - lon2) ** 2) ** 0.5
            if dist < min_dist:
                min_dist = dist
                nearest_risk = f["properties"]

        # Find intersecting Phase 1 detections
        pt = Point(longitude, latitude)
        intersecting_p1 = [
            f["properties"]
            for f in self._get_phase1_features()
            if shape(f["geometry"]).contains(pt)
        ]

        # Find nearest Phase 2 susceptibility within ~0.2 deg
        nearest_p2 = None
        min_p2 = 0.2
        for f in self._get_phase2_features():
            geom = shape(f["geometry"])
            if geom.contains(pt):
                nearest_p2 = f["properties"]
                break
            d = geom.distance(pt)
            if d < min_p2:
                min_p2 = d
                nearest_p2 = f["properties"]

        # Nearby incidents within 15 km
        nearby_incidents: List[Dict[str, Any]] = []
        for f in self._get_table_point_features("incidents"):
            lon2, lat2 = f["geometry"]["coordinates"]
            d_km = haversine_km(latitude, longitude, lat2, lon2)
            if d_km <= 15.0:
                item = dict(f["properties"])
                item["id"] = f["id"]
                item["distance_km"] = d_km
                nearby_incidents.append(item)
        nearby_incidents.sort(key=lambda x: x["distance_km"])

        exposure = self.get_proximity_exposure(latitude, longitude, radius_km=5.0, limit=10)

        return {
            "latitude": latitude,
            "longitude": longitude,
            "state": state,
            "district_note": "District boundaries unavailable; state resolved via geoBoundaries IND ADM1.",
            "dynamic_risk": nearest_risk,
            "susceptibility": nearest_p2,
            "satellite_detections": intersecting_p1,
            "incidents": nearby_incidents[:10],
            "proximity_exposure": exposure,
        }

    def get_summary(self) -> Dict[str, Any]:
        p3 = self._get_phase3_risk_features("risk")
        high_cnt = sum(1 for f in p3 if f["properties"].get("risk_category") == "HIGH")
        crit_cnt = sum(1 for f in p3 if f["properties"].get("risk_category") == "CRITICAL")
        p1 = self._get_phase1_features()
        p2 = self._get_phase2_features()
        inc = self._get_table_point_features("incidents")
        res = self._get_table_point_features("emergency_resources")

        return {
            "total_risk_assessments": len(p3),
            "high_risk_locations": high_cnt,
            "critical_risk_locations": crit_cnt,
            "available_detection_features": len(p1),
            "available_susceptibility_analyses": len(p2),
            "reported_incidents": len(inc),
            "emergency_resources": len(res),
            "states_supported": NE_STATES_LIST,
        }


gis_service = GISService()
