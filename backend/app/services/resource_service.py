import os
import math
import uuid
import json
import logging
from datetime import datetime, timezone
from typing import Dict, Any, Optional, List

import httpx
from shapely.geometry import Point, shape

from app.db.database import get_db_connection, ensure_phase7_resource_schema
from app.gis.geo_utils import validate_coordinates
from app.utils.encryption import encrypt_data, make_aad, safe_decrypt_field

logger = logging.getLogger("geosense.resource_service")

OVERPASS_URL = os.getenv("OVERPASS_API_URL", "https://overpass-api.de/api/interpreter")
PRIORITY_WEIGHT_RISK = float(os.getenv("PRIORITY_WEIGHT_RISK", "0.45"))
PRIORITY_WEIGHT_EXPOSURE = float(os.getenv("PRIORITY_WEIGHT_EXPOSURE", "0.25"))
PRIORITY_WEIGHT_INCIDENTS = float(os.getenv("PRIORITY_WEIGHT_INCIDENTS", "0.20"))
PRIORITY_WEIGHT_DETECTION = float(os.getenv("PRIORITY_WEIGHT_DETECTION", "0.10"))


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle straight-line geographic distance in kilometres (NOT road distance)."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return round(2.0 * r * math.asin(math.sqrt(a)), 3)


def _row_to_resource(row: Any, role: str = "citizen", distance_km: Optional[float] = None) -> Dict[str, Any]:
    d = dict(row)
    cap = d.get("capacity")
    occ = d.get("current_occupancy")
    rem = (cap - occ) if (cap is not None and occ is not None and cap >= occ) else None

    is_public = bool(d.get("is_public_contact", 0))
    raw_contact = d.get("contact_number")
    contact = safe_decrypt_field(raw_contact, "emergency_resources", d["id"], "contact_number")
    if role == "citizen" and contact and not is_public:
        contact = "[Restricted — Authority/Officer Only]"

    return {
        "resource_id": d["id"],
        "resource_name": d.get("resource_name") or d.get("name") or "Unnamed Resource",
        "resource_type": d["resource_type"],
        "description": d.get("description"),
        "address": d.get("address"),
        "state": d.get("state"),
        "district": d.get("district"),
        "latitude": d["latitude"],
        "longitude": d["longitude"],
        "contact_number": contact,
        "is_public_contact": is_public,
        "capacity": cap,
        "current_occupancy": occ,
        "remaining_capacity": rem,
        "availability_status": d.get("availability_status") or "UNKNOWN",
        "operational_status": d.get("operational_status") or "UNKNOWN",
        "verification_status": d.get("verification_status") or "PENDING",
        "source": d.get("source") or "Manual Registration",
        "last_verified_at": d.get("last_verified_at"),
        "created_at": d["created_at"],
        "updated_at": d.get("updated_at"),
        "distance_km": distance_km,
        "distance_note": "Straight-line geographic distance (not road travel distance)" if distance_km is not None else None,
    }


def _record_history(
    resource_id: str,
    action: str,
    actor_role: str,
    actor_id: Optional[str],
    prev_state: Optional[Dict[str, Any]],
    new_state: Dict[str, Any],
    notes: Optional[str] = None,
) -> None:
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT INTO resource_history (
                history_id, resource_id, action, actor_role, actor_id,
                previous_state_json, new_state_json, notes, timestamp
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"rhist_{uuid.uuid4().hex[:12]}",
                resource_id,
                action,
                actor_role,
                actor_id,
                json.dumps(prev_state) if prev_state else None,
                json.dumps(new_state),
                notes,
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        conn.commit()
    finally:
        conn.close()


class ResourceService:
    def __init__(self):
        ensure_phase7_resource_schema()

    def create_resource(
        self,
        data: Dict[str, Any],
        actor_role: str = "field_officer",
        actor_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        if actor_role == "citizen":
            raise PermissionError("Citizens cannot register emergency facilities directly.")
        validate_coordinates(data["latitude"], data["longitude"])
        cap_v = data.get("capacity")
        occ_v = data.get("current_occupancy")
        if cap_v is not None and occ_v is not None and occ_v > cap_v:
            raise ValueError(f"current_occupancy ({occ_v}) cannot exceed capacity ({cap_v}).")
        ensure_phase7_resource_schema()

        rid = f"res_{uuid.uuid4().hex[:12]}"
        now_iso = datetime.now(timezone.utc).isoformat()
        region_id = (data.get("state") or "").lower().replace(" ", "_") or None

        conn = get_db_connection()
        try:
            # Never auto-mark operational or verified on creation
            conn.execute(
                """
                INSERT INTO emergency_resources (
                    id, resource_type, name, resource_name, description, address,
                    state, district, latitude, longitude, region_id,
                    contact_number, is_public_contact, capacity, current_occupancy,
                    availability_status, operational_status, verification_status,
                    source, last_verified_at, metadata_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rid,
                    data["resource_type"],
                    data["resource_name"],
                    data["resource_name"],
                    data.get("description"),
                    data.get("address"),
                    data.get("state"),
                    data.get("district"),
                    data["latitude"],
                    data["longitude"],
                    region_id,
                    encrypt_data(data.get("contact_number"), aad=make_aad("emergency_resources", rid, "contact_number"))
                    if data.get("contact_number")
                    else None,
                    1 if data.get("is_public_contact") else 0,
                    data.get("capacity"),
                    data.get("current_occupancy"),
                    "UNKNOWN",
                    "UNKNOWN",
                    "PENDING",
                    data.get("source") or "Authority / Field Submission",
                    None,
                    json.dumps({}),
                    now_iso,
                    now_iso,
                ),
            )
            conn.commit()
        finally:
            conn.close()

        created = self.get_resource(rid, role=actor_role)
        _record_history(rid, "CREATED", actor_role, actor_id, None, created, "Initial registration (PENDING verification)")
        return created

    def get_resource(self, resource_id: str, role: str = "citizen") -> Optional[Dict[str, Any]]:
        ensure_phase7_resource_schema()
        conn = get_db_connection()
        try:
            row = conn.execute("SELECT * FROM emergency_resources WHERE id = ?", (resource_id,)).fetchone()
            if not row:
                return None
            res = _row_to_resource(row, role=role)
            if role == "citizen" and res["verification_status"] != "VERIFIED":
                return None
            return res
        finally:
            conn.close()

    def list_resources(
        self,
        role: str = "citizen",
        resource_type: Optional[str] = None,
        state: Optional[str] = None,
        district: Optional[str] = None,
        verification_status: Optional[str] = None,
        operational_status: Optional[str] = None,
        availability_status: Optional[str] = None,
        limit: int = 100,
        offset: int = 0,
    ) -> Dict[str, Any]:
        ensure_phase7_resource_schema()
        clauses: List[str] = []
        params: List[Any] = []

        if role == "citizen":
            clauses.append("verification_status = 'VERIFIED'")
        elif verification_status:
            clauses.append("verification_status = ?")
            params.append(verification_status.upper())

        if resource_type:
            clauses.append("resource_type = ?")
            params.append(resource_type.upper())
        if state:
            clauses.append("LOWER(state) = ?")
            params.append(state.strip().lower())
        if district:
            clauses.append("LOWER(district) = ?")
            params.append(district.strip().lower())
        if operational_status:
            clauses.append("operational_status = ?")
            params.append(operational_status.upper())
        if availability_status:
            clauses.append("availability_status = ?")
            params.append(availability_status.upper())

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        conn = get_db_connection()
        try:
            total = conn.execute(f"SELECT COUNT(*) AS cnt FROM emergency_resources {where_sql}", tuple(params)).fetchone()["cnt"]
            rows = conn.execute(
                f"SELECT * FROM emergency_resources {where_sql} ORDER BY created_at DESC LIMIT ? OFFSET ?",
                tuple(params + [limit, offset]),
            ).fetchall()
            items = [_row_to_resource(r, role=role) for r in rows]
            return {"count": len(items), "total_matched": total, "resources": items}
        finally:
            conn.close()

    def update_resource(
        self,
        resource_id: str,
        updates: Dict[str, Any],
        actor_role: str = "authority",
        actor_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        if actor_role not in {"field_officer", "authority"}:
            raise PermissionError("Only Field Officers or Authorities may edit resource details.")
        prev = self.get_resource(resource_id, role=actor_role)
        if not prev:
            return None

        if "latitude" in updates and "longitude" in updates and updates["latitude"] is not None and updates["longitude"] is not None:
            validate_coordinates(updates["latitude"], updates["longitude"])
        eff_cap = updates.get("capacity") if updates.get("capacity") is not None else prev.get("capacity")
        eff_occ = updates.get("current_occupancy") if updates.get("current_occupancy") is not None else prev.get("current_occupancy")
        if eff_cap is not None and eff_occ is not None and eff_occ > eff_cap:
            raise ValueError(f"current_occupancy ({eff_occ}) cannot exceed capacity ({eff_cap}).")

        allowed_cols = {
            "resource_name", "resource_type", "description", "address",
            "state", "district", "latitude", "longitude", "contact_number",
            "is_public_contact", "capacity", "current_occupancy",
        }
        sets: List[str] = []
        params: List[Any] = []
        for k, v in updates.items():
            if k in allowed_cols and v is not None:
                if k == "is_public_contact":
                    v = 1 if v else 0
                elif k == "contact_number":
                    v = encrypt_data(str(v), aad=make_aad("emergency_resources", resource_id, "contact_number"))
                sets.append(f"{k} = ?")
                params.append(v)
                if k == "resource_name":
                    sets.append("name = ?")
                    params.append(v)

        if not sets:
            return prev

        now_iso = datetime.now(timezone.utc).isoformat()
        sets.append("updated_at = ?")
        params.append(now_iso)
        params.append(resource_id)

        conn = get_db_connection()
        try:
            conn.execute(f"UPDATE emergency_resources SET {', '.join(sets)} WHERE id = ?", tuple(params))
            conn.commit()
        finally:
            conn.close()

        updated = self.get_resource(resource_id, role=actor_role)
        _record_history(resource_id, "UPDATED", actor_role, actor_id, prev, updated, "Resource details updated")
        return updated

    def delete_resource(
        self,
        resource_id: str,
        actor_role: str = "authority",
        actor_id: Optional[str] = None,
    ) -> bool:
        if actor_role != "authority":
            raise PermissionError("Only Disaster Management Authorities can delete emergency resources.")
        prev = self.get_resource(resource_id, role=actor_role)
        if not prev:
            return False
        conn = get_db_connection()
        try:
            conn.execute("DELETE FROM emergency_resources WHERE id = ?", (resource_id,))
            conn.commit()
        finally:
            conn.close()
        _record_history(resource_id, "DELETED", actor_role, actor_id, prev, {"deleted": True}, "Resource deleted")
        return True

    def verify_resource(
        self,
        resource_id: str,
        verification_status: str,
        operational_status: Optional[str] = None,
        availability_status: Optional[str] = None,
        notes: Optional[str] = None,
        actor_role: str = "authority",
        actor_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        if actor_role != "authority":
            raise PermissionError("Only Disaster Management Authorities can verify or reject resources.")
        prev = self.get_resource(resource_id, role=actor_role)
        if not prev:
            return None

        now_iso = datetime.now(timezone.utc).isoformat()
        eff_op = operational_status or prev["operational_status"]
        eff_avail = availability_status or prev["availability_status"]
        last_ver = now_iso if verification_status == "VERIFIED" else prev.get("last_verified_at")

        conn = get_db_connection()
        try:
            conn.execute(
                """
                UPDATE emergency_resources
                SET verification_status = ?, operational_status = ?, availability_status = ?,
                    last_verified_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (verification_status, eff_op, eff_avail, last_ver, now_iso, resource_id),
            )
            conn.commit()
        finally:
            conn.close()

        updated = self.get_resource(resource_id, role=actor_role)
        _record_history(resource_id, f"VERIFICATION_{verification_status}", actor_role, actor_id, prev, updated, notes)
        return updated

    def update_availability(
        self,
        resource_id: str,
        operational_status: Optional[str] = None,
        availability_status: Optional[str] = None,
        capacity: Optional[int] = None,
        current_occupancy: Optional[int] = None,
        notes: Optional[str] = None,
        actor_role: str = "authority",
        actor_id: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        if actor_role not in {"field_officer", "authority"}:
            raise PermissionError("Unauthorized to update operational availability.")
        prev = self.get_resource(resource_id, role=actor_role)
        if not prev:
            return None
        eff_cap = capacity if capacity is not None else prev.get("capacity")
        eff_occ = current_occupancy if current_occupancy is not None else prev.get("current_occupancy")
        if eff_cap is not None and eff_occ is not None and eff_occ > eff_cap:
            raise ValueError(f"current_occupancy ({eff_occ}) cannot exceed capacity ({eff_cap}).")

        now_iso = datetime.now(timezone.utc).isoformat()
        conn = get_db_connection()
        try:
            conn.execute(
                """
                UPDATE emergency_resources
                SET operational_status = ?, availability_status = ?,
                    capacity = ?, current_occupancy = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    operational_status or prev["operational_status"],
                    availability_status or prev["availability_status"],
                    capacity if capacity is not None else prev["capacity"],
                    current_occupancy if current_occupancy is not None else prev["current_occupancy"],
                    now_iso,
                    resource_id,
                ),
            )
            conn.commit()
        finally:
            conn.close()

        updated = self.get_resource(resource_id, role=actor_role)
        _record_history(resource_id, "AVAILABILITY_UPDATED", actor_role, actor_id, prev, updated, notes)
        return updated

    def search_nearby(
        self,
        latitude: float,
        longitude: float,
        radius_km: float = 25.0,
        resource_type: Optional[str] = None,
        operational_only: bool = True,
        role: str = "citizen",
        limit: int = 50,
    ) -> Dict[str, Any]:
        validate_coordinates(latitude, longitude)
        ensure_phase7_resource_schema()

        # Bounding-box pre-filter (~1 deg lat = 111 km)
        lat_delta = radius_km / 111.0
        lon_delta = radius_km / max(15.0, 111.0 * abs(math.cos(math.radians(latitude))))
        clauses = [
            "latitude BETWEEN ? AND ?",
            "longitude BETWEEN ? AND ?",
            "verification_status = 'VERIFIED'",
        ]
        params: List[Any] = [
            latitude - lat_delta,
            latitude + lat_delta,
            longitude - lon_delta,
            longitude + lon_delta,
        ]
        if resource_type:
            clauses.append("resource_type = ?")
            params.append(resource_type.upper())
        if operational_only:
            clauses.append("operational_status != 'CLOSED'")

        conn = get_db_connection()
        try:
            rows = conn.execute(
                f"SELECT * FROM emergency_resources WHERE {' AND '.join(clauses)}",
                tuple(params),
            ).fetchall()
        finally:
            conn.close()

        matched: List[Dict[str, Any]] = []
        for r in rows:
            dist = haversine_km(latitude, longitude, r["latitude"], r["longitude"])
            if dist <= radius_km:
                matched.append(_row_to_resource(r, role=role, distance_km=dist))

        matched.sort(key=lambda x: x["distance_km"])
        return {
            "latitude": latitude,
            "longitude": longitude,
            "radius_km": radius_km,
            "distance_type": "straight_line_haversine_km",
            "distance_disclaimer": "Straight-line geographic distance only; does not represent road travel distance or travel time.",
            "count": len(matched[:limit]),
            "resources": matched[:limit],
        }

    def recommend_resources(
        self,
        latitude: float,
        longitude: float,
        radius_km: float = 25.0,
        role: str = "citizen",
        limit: int = 10,
    ) -> Dict[str, Any]:
        """Transparent advisory ranking of verified nearby resources (never assumes unknown capacity is available)."""
        nearby = self.search_nearby(
            latitude=latitude, longitude=longitude, radius_km=radius_km,
            operational_only=True, role=role, limit=100,
        )
        op_rank = {"OPERATIONAL": 3, "TEMPORARILY_UNAVAILABLE": 1, "UNKNOWN": 2, "CLOSED": 0}
        avail_rank = {"AVAILABLE": 4, "LIMITED": 3, "UNKNOWN": 2, "FULL": 1, "UNAVAILABLE": 0}

        scored: List[Dict[str, Any]] = []
        for res in nearby["resources"]:
            o_s = op_rank.get(res["operational_status"], 1)
            a_s = avail_rank.get(res["availability_status"], 1)
            dist_pen = res["distance_km"] or 0.0
            priority_score = round(o_s * 30.0 + a_s * 20.0 - dist_pen, 2)
            scored.append(
                {
                    "resource": res,
                    "advisory_priority_score": priority_score,
                    "rationale": (
                        f"{res['resource_type']} ({res['operational_status']}, {res['availability_status']}) "
                        f"at {res['distance_km']} km straight-line distance."
                    ),
                }
            )
        scored.sort(key=lambda x: x["advisory_priority_score"], reverse=True)
        return {
            "latitude": latitude,
            "longitude": longitude,
            "radius_km": radius_km,
            "count": len(scored[:limit]),
            "advisory_disclaimer": (
                "Advisory ranking only based on straight-line distance, operational status, and availability. "
                "Does not represent road routing, spare hospital beds, or official deployment orders."
            ),
            "recommendations": scored[:limit],
        }

    def get_statistics(self, role: str = "authority") -> Dict[str, Any]:
        if role not in {"field_officer", "authority"}:
            raise PermissionError("Resource administration statistics are restricted to Field Officers and Authorities.")
        ensure_phase7_resource_schema()
        conn = get_db_connection()
        try:
            rows = conn.execute("SELECT * FROM emergency_resources").fetchall()
        finally:
            conn.close()

        by_cat: Dict[str, int] = {}
        ver = pend = rej = op = temp_un = full_sh = 0
        for r in rows:
            cat = r["resource_type"]
            by_cat[cat] = by_cat.get(cat, 0) + 1
            vs = r["verification_status"] or "PENDING"
            os_st = r["operational_status"] or "UNKNOWN"
            av_st = r["availability_status"] or "UNKNOWN"
            if vs == "VERIFIED":
                ver += 1
            elif vs == "REJECTED":
                rej += 1
            else:
                pend += 1
            if os_st == "OPERATIONAL":
                op += 1
            elif os_st == "TEMPORARILY_UNAVAILABLE":
                temp_un += 1
            if cat == "SHELTER" and av_st == "FULL":
                full_sh += 1

        return {
            "total_resources": len(rows),
            "verified_resources": ver,
            "pending_verification": pend,
            "rejected_resources": rej,
            "operational_resources": op,
            "temporarily_unavailable": temp_un,
            "full_shelters": full_sh,
            "by_category": by_cat,
        }

    def get_history(self, resource_id: str, role: str = "authority") -> List[Dict[str, Any]]:
        if role not in {"field_officer", "authority"}:
            raise PermissionError("Verification history is restricted to Field Officers and Authorities.")
        ensure_phase7_resource_schema()
        conn = get_db_connection()
        try:
            rows = conn.execute(
                "SELECT * FROM resource_history WHERE resource_id = ? ORDER BY timestamp DESC",
                (resource_id,),
            ).fetchall()
            return [
                {
                    "history_id": r["history_id"],
                    "resource_id": r["resource_id"],
                    "action": r["action"],
                    "actor_role": r["actor_role"],
                    "actor_id": r["actor_id"],
                    "notes": r["notes"],
                    "timestamp": r["timestamp"],
                }
                for r in rows
            ]
        finally:
            conn.close()

    async def import_osm_candidates(
        self,
        latitude: float,
        longitude: float,
        radius_km: float = 10.0,
        actor_role: str = "authority",
    ) -> Dict[str, Any]:
        """
        Idempotently query OpenStreetMap Overpass API for candidate hospitals, shelters,
        fire stations, and police stations. Imported facilities are ALWAYS marked PENDING
        verification and UNKNOWN operational/availability status.
        """
        if actor_role not in {"field_officer", "authority"}:
            raise PermissionError("OSM candidate import is restricted to Field Officers and Authorities.")
        validate_coordinates(latitude, longitude)
        radius_m = int(min(max(radius_km, 0.5), 25.0) * 1000)
        query = (
            f"[out:json][timeout:15];"
            f"(node[\"amenity\"~\"hospital|shelter|fire_station|police\"](around:{radius_m},{latitude},{longitude}););"
            f"out body 30;"
        )
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(OVERPASS_URL, data={"data": query})
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ValueError("Malformed JSON response from Overpass API.")
            elements = payload.get("elements") or []

        amenity_map = {
            "hospital": "HOSPITAL",
            "shelter": "SHELTER",
            "fire_station": "FIRE_STATION",
            "police": "POLICE_STATION",
        }

        imported: List[Dict[str, Any]] = []
        skipped_duplicates = 0
        invalid_skipped = 0
        source_label = "OpenStreetMap Overpass API (ODbL)"

        conn = get_db_connection()
        try:
            for el in elements:
                tags = el.get("tags") or {}
                name = tags.get("name")
                if not name or "lat" not in el or "lon" not in el:
                    invalid_skipped += 1
                    continue
                try:
                    lat_v = float(el["lat"])
                    lon_v = float(el["lon"])
                    validate_coordinates(lat_v, lon_v)
                except Exception:
                    invalid_skipped += 1
                    continue

                amenity = tags.get("amenity", "")
                rtype = amenity_map.get(amenity, "SHELTER")

                dup = conn.execute(
                    """
                    SELECT id FROM emergency_resources
                    WHERE source = ? AND resource_name = ?
                      AND ABS(latitude - ?) < 0.0005 AND ABS(longitude - ?) < 0.0005
                    LIMIT 1
                    """,
                    (source_label, name, lat_v, lon_v),
                ).fetchone()
                if dup:
                    skipped_duplicates += 1
                    continue

                rec = self.create_resource(
                    {
                        "resource_name": name,
                        "resource_type": rtype,
                        "description": f"Imported OSM candidate ({amenity}, osm_id={el.get('id')}); requires official verification.",
                        "latitude": lat_v,
                        "longitude": lon_v,
                        "source": source_label,
                    },
                    actor_role=actor_role,
                    actor_id="osm_importer",
                )
                imported.append(rec)
        finally:
            conn.close()

        return {
            "imported_count": len(imported),
            "skipped_duplicates": skipped_duplicates,
            "invalid_skipped": invalid_skipped,
            "verification_status": "PENDING",
            "source": source_label,
            "imported_at": datetime.now(timezone.utc).isoformat(),
            "note": "All OSM candidates are marked PENDING verification and UNKNOWN availability.",
            "resources": imported,
        }

    def analyze_hotspot_exposure(
        self,
        latitude: float,
        longitude: float,
        radius_km: float = 5.0,
    ) -> Dict[str, Any]:
        """
        Distinguish roads & settlements intersecting Phase 1 satellite detection footprints
        from those merely within straight-line proximity of a hotspot or assessed location.
        Also separates verified incidents from unverified reports (never confirmed road closures).
        """
        validate_coordinates(latitude, longitude)
        from app.services.gis_service import gis_service

        pt = Point(longitude, latitude)
        p1_polys = [
            shape(f["geometry"])
            for f in gis_service._get_phase1_features()
            if f.get("properties", {}).get("feature_kind") == "landslide_mask_polygon"
        ]

        exposed_roads: List[Dict[str, Any]] = []
        for f in gis_service._get_road_features():
            try:
                geom = shape(f["geometry"])
                if geom.is_empty or not geom.is_valid:
                    continue
            except Exception:
                continue
            rep = geom.representative_point()
            d_km = min(haversine_km(latitude, longitude, rep.y, rep.x), round(geom.distance(pt) * 111.0, 3))
            intersects_det = any(geom.intersects(poly) for poly in p1_polys)
            if intersects_det or d_km <= radius_km:
                exposed_roads.append(
                    {
                        "id": f["id"],
                        "name": f["properties"].get("name") or "Unnamed Road",
                        "highway_type": f["properties"].get("highway_type"),
                        "exposure_class": (
                            "intersecting_detection_footprint"
                            if intersects_det
                            else "near_hotspot_proximity_only"
                        ),
                        "reasoning": (
                            "Road geometry intersects a Phase 1 satellite landslide-detection polygon (requires field verification)."
                            if intersects_det
                            else f"Road lies within {d_km} km straight-line distance (potential exposure only; not confirmed obstructed)."
                        ),
                        "distance_km": d_km,
                        "source": f["properties"].get("source"),
                        "imported_at": f["properties"].get("imported_at"),
                    }
                )
        exposed_roads.sort(key=lambda x: (0 if x["exposure_class"] == "intersecting_detection_footprint" else 1, x["distance_km"]))

        exposed_settlements: List[Dict[str, Any]] = []
        for f in gis_service._get_settlement_features():
            lon2, lat2 = f["geometry"]["coordinates"]
            s_pt = Point(lon2, lat2)
            d_km = haversine_km(latitude, longitude, lat2, lon2)
            intersects_det = any(s_pt.intersects(poly) for poly in p1_polys)
            if intersects_det or d_km <= radius_km:
                exposed_settlements.append(
                    {
                        "id": f["id"],
                        "name": f["properties"].get("name"),
                        "place_type": f["properties"].get("place_type"),
                        "population": f["properties"].get("population"),
                        "exposure_class": (
                            "intersecting_detection_footprint"
                            if intersects_det
                            else "potentially_exposed_proximity_only"
                        ),
                        "reasoning": (
                            "Settlement intersects a Phase 1 satellite detection footprint (field inspection urgent)."
                            if intersects_det
                            else f"Settlement is {d_km} km from the assessed point (potentially exposed, NOT automatically affected)."
                        ),
                        "distance_km": d_km,
                        "source": f["properties"].get("source"),
                        "imported_at": f["properties"].get("imported_at"),
                    }
                )
        exposed_settlements.sort(key=lambda x: (0 if x["exposure_class"] == "intersecting_detection_footprint" else 1, x["distance_km"]))

        verified_inc: List[Dict[str, Any]] = []
        unverified_inc: List[Dict[str, Any]] = []
        for f in gis_service._get_table_point_features("incidents"):
            lon2, lat2 = f["geometry"]["coordinates"]
            d_km = haversine_km(latitude, longitude, lat2, lon2)
            if d_km <= radius_km:
                item = {
                    "id": f["id"],
                    "status": f["properties"].get("status"),
                    "reporter_type": f["properties"].get("reporter_type"),
                    "description": f["properties"].get("description"),
                    "distance_km": d_km,
                    "created_at": f["properties"].get("created_at"),
                }
                if str(item["status"]).lower() == "verified":
                    verified_inc.append(item)
                else:
                    unverified_inc.append(item)

        return {
            "latitude": latitude,
            "longitude": longitude,
            "radius_km": radius_km,
            "exposed_roads_count": len(exposed_roads),
            "exposed_settlements_count": len(exposed_settlements),
            "verified_incidents_count": len(verified_inc),
            "unverified_incidents_count": len(unverified_inc),
            "exposed_roads": exposed_roads[:50],
            "exposed_settlements": exposed_settlements[:50],
            "verified_incidents": verified_inc[:20],
            "unverified_incidents": unverified_inc[:20],
            "distinction_note": (
                "Proximity to a hotspot indicates potential exposure only; unverified incidents are not confirmed road closures, "
                "and nearby villages are potentially exposed rather than confirmed affected."
            ),
        }

    def prioritize_response(
        self,
        latitude: float,
        longitude: float,
        radius_km: float = 10.0,
        role: str = "authority",
    ) -> Dict[str, Any]:
        """
        Deterministic, explainable response-prioritisation combining Phase 3 risk,
        Phase 1 detections, road/village exposure, verified incidents, and resource gaps.
        Advisory decision-support only — never auto-dispatches or issues evacuations.
        """
        validate_coordinates(latitude, longitude)
        from app.services.gis_service import gis_service

        loc_info = gis_service.query_location(latitude, longitude)
        risk = loc_info.get("dynamic_risk")
        dets = loc_info.get("satellite_detections") or []
        exposure = self.analyze_hotspot_exposure(latitude, longitude, radius_km=min(radius_km, 10.0))
        nearby_res = self.search_nearby(latitude, longitude, radius_km=radius_km, operational_only=True, role=role)

        warnings: List[str] = []
        risk_score = float(risk["risk_score"]) if (risk and risk.get("risk_score") is not None) else None
        if risk_score is None:
            warnings.append("No Phase 3 dynamic risk assessment found near coordinates; priority relies on available GIS evidence.")
        if risk and risk.get("completeness_score") is not None and float(risk["completeness_score"]) < 0.7:
            warnings.append(f"Phase 3 risk completeness is partial ({round(float(risk['completeness_score']) * 100)}%).")

        # Component subscores (0..100)
        comp_risk = risk_score if risk_score is not None else 0.0
        comp_exposure = min(
            100.0,
            exposure["exposed_settlements_count"] * 20.0 + exposure["exposed_roads_count"] * 10.0,
        )
        if any(r["exposure_class"] == "intersecting_detection_footprint" for r in exposure["exposed_roads"] + exposure["exposed_settlements"]):
            comp_exposure = 100.0
        comp_incidents = min(100.0, exposure["verified_incidents_count"] * 50.0 + exposure["unverified_incidents_count"] * 15.0)
        comp_detection = 100.0 if any(d.get("landslide_detected") for d in dets) else 0.0

        priority_index = round(
            PRIORITY_WEIGHT_RISK * comp_risk
            + PRIORITY_WEIGHT_EXPOSURE * comp_exposure
            + PRIORITY_WEIGHT_INCIDENTS * comp_incidents
            + PRIORITY_WEIGHT_DETECTION * comp_detection,
            2,
        )
        if priority_index >= 75.0:
            priority_level = "CRITICAL"
        elif priority_index >= 50.0:
            priority_level = "HIGH"
        elif priority_index >= 25.0:
            priority_level = "MODERATE"
        else:
            priority_level = "LOW"

        if nearby_res["count"] == 0:
            warnings.append(f"No verified operational emergency resources found within {radius_km} km.")

        next_steps: List[str] = []
        if priority_level in {"CRITICAL", "HIGH"}:
            next_steps.append("Schedule urgent field-officer inspection to verify slope conditions and any unverified reports.")
        else:
            next_steps.append("Maintain routine monitoring and verify pending candidate resources if needed.")
        if exposure["exposed_roads_count"] > 0:
            next_steps.append("Inspect nearby/intersecting road segments before assuming passability.")
        if exposure["unverified_incidents_count"] > 0:
            next_steps.append(f"Verify {exposure['unverified_incidents_count']} unverified incident report(s) in the area.")
        next_steps.append("Human approval required: GeoSense does not auto-dispatch teams, close roads, or order evacuations.")

        return {
            "latitude": latitude,
            "longitude": longitude,
            "state": loc_info.get("state"),
            "priority_level": priority_level,
            "priority_index": priority_index,
            "is_calibrated_probability": False,
            "weights_used": {
                "risk": PRIORITY_WEIGHT_RISK,
                "exposure": PRIORITY_WEIGHT_EXPOSURE,
                "incidents": PRIORITY_WEIGHT_INCIDENTS,
                "satellite_detection": PRIORITY_WEIGHT_DETECTION,
            },
            "factor_scores": {
                "phase3_risk": comp_risk,
                "road_and_settlement_exposure": comp_exposure,
                "incidents": comp_incidents,
                "satellite_detection": comp_detection,
            },
            "supporting_risk": risk,
            "exposure_summary": exposure,
            "nearby_available_resources": nearby_res["resources"][:10],
            "warnings": warnings,
            "suggested_next_steps": next_steps,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }


resource_service = ResourceService()
