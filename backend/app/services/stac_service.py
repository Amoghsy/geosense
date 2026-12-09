import os
import math
import time
import hashlib
import logging
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.warp import transform_bounds, reproject
from rasterio.windows import from_bounds as window_from_bounds, Window
from shapely.geometry import box, shape

from app.ml.preprocessing import PRITHVI_BANDS, SatelliteValidationError
from app.schemas.satellite_schema import SceneMetadata

logger = logging.getLogger("geosense.stac_service")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

STAC_API_URL = os.getenv(
    "STAC_API_URL", "https://planetarycomputer.microsoft.com/api/stac/v1/search"
)
STAC_ITEM_URL = os.getenv(
    "STAC_ITEM_URL",
    "https://planetarycomputer.microsoft.com/api/stac/v1/collections/sentinel-2-l2a/items",
)
STAC_SAS_TOKEN_URL = os.getenv(
    "STAC_SAS_TOKEN_URL",
    "https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-2-l2a",
)
STAC_COLLECTION = os.getenv("STAC_COLLECTION", "sentinel-2-l2a")
DEM_COLLECTION = os.getenv("DEM_COLLECTION", "cop-dem-glo-30")
DEM_SAS_TOKEN_URL = os.getenv(
    "DEM_SAS_TOKEN_URL",
    "https://planetarycomputer.microsoft.com/api/sas/v1/token/cop-dem-glo-30",
)
MAX_AOI_RADIUS_KM = float(os.getenv("MAX_AOI_RADIUS_KM", "10.0"))
STAC_TIMEOUT_SECONDS = float(os.getenv("STAC_TIMEOUT_SECONDS", "20.0"))
RASTER_DOWNLOAD_TIMEOUT_SECONDS = float(os.getenv("RASTER_DOWNLOAD_TIMEOUT_SECONDS", "60.0"))
SATELLITE_CACHE_DIR = os.path.abspath(
    os.getenv("SATELLITE_CACHE_DIR", os.path.join(BASE_DIR, "uploads", "stac_cache"))
)
os.makedirs(SATELLITE_CACHE_DIR, exist_ok=True)

# Exact band mapping from Prithvi-EO-2.0-300M (srivassid/prithvi-landslide) to Sentinel-2 L2A
PRITHVI_TO_S2_ASSET: Dict[str, str] = {
    "BLUE": "B02",
    "GREEN": "B03",
    "RED": "B04",
    "NIR_BROAD": "B08",
    "SWIR_1": "B11",
    "SWIR_2": "B12",
}

ALLOWED_ASSET_HOSTS = {
    "planetarycomputer.microsoft.com",
    "sentinel2l2a01.blob.core.windows.net",
    "elevationeuwest.blob.core.windows.net",
}


class StacServiceError(RuntimeError):
    """Base error for STAC catalog or raster retrieval failures."""


class StacUnavailableError(StacServiceError):
    """Raised when the satellite catalog or token service is unreachable or times out."""


class NoSuitableSceneError(StacServiceError):
    """Raised when no Sentinel-2 L2A scene matches the AOI and constraints."""


def build_aoi_bbox(latitude: float, longitude: float, aoi_radius_km: float) -> List[float]:
    """
    Construct a validated WGS84 bounding box [west, south, east, north] centered on (lat, lon).
    """
    if not (-90.0 <= latitude <= 90.0):
        raise ValueError(f"Latitude {latitude} out of range [-90, 90].")
    if not (-180.0 <= longitude <= 180.0):
        raise ValueError(f"Longitude {longitude} out of range [-180, 180].")
    if not (0.5 <= aoi_radius_km <= MAX_AOI_RADIUS_KM):
        raise ValueError(
            f"AOI radius {aoi_radius_km} km must be between 0.5 and {MAX_AOI_RADIUS_KM} km."
        )

    d_lat = aoi_radius_km / 111.32
    cos_lat = max(0.1, math.cos(math.radians(latitude)))
    d_lon = aoi_radius_km / (111.32 * cos_lat)

    west = max(-180.0, longitude - d_lon)
    east = min(180.0, longitude + d_lon)
    south = max(-90.0, latitude - d_lat)
    north = min(90.0, latitude + d_lat)
    return [round(west, 6), round(south, 6), round(east, 6), round(north, 6)]


def compute_wgs84_bounds(crs_str: Optional[str], bounds: Optional[Dict[str, float]]) -> Optional[Dict[str, float]]:
    """Convert raster bounds in any CRS into WGS84 {west, south, east, north} for web maps."""
    if not crs_str or not bounds:
        return None
    try:
        w, s, e, n = transform_bounds(
            crs_str,
            "EPSG:4326",
            bounds["left"],
            bounds["bottom"],
            bounds["right"],
            bounds["top"],
        )
        return {"west": float(w), "south": float(s), "east": float(e), "north": float(n)}
    except Exception:
        return None


def _validate_asset_url(url: str) -> None:
    """Prevent arbitrary SSRF by ensuring raster URLs are HTTPS from trusted Sentinel-2 hosts."""
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise StacServiceError(f"Untrusted asset URL scheme: {parsed.scheme}")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_ASSET_HOSTS and not host.endswith(".blob.core.windows.net"):
        raise StacServiceError(f"Untrusted satellite asset host: {host}")


class StacSatelliteService:
    def __init__(self):
        self._search_cache: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}
        self._item_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}
        self._sas_cache: Optional[Tuple[float, str]] = None
        self._cache_ttl_seconds = 300.0

    async def _post_with_retries(
        self, url: str, json_payload: Dict[str, Any], timeout: float
    ) -> Dict[str, Any]:
        last_exc: Optional[Exception] = None
        for attempt in range(3):
            try:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    resp = await client.post(url, json=json_payload)
                    if resp.status_code >= 500:
                        raise StacUnavailableError(
                            f"STAC provider returned HTTP {resp.status_code}"
                        )
                    resp.raise_for_status()
                    return resp.json()
            except (httpx.TimeoutException, httpx.ConnectError, StacUnavailableError) as exc:
                last_exc = exc
                logger.warning(f"STAC request attempt {attempt + 1} failed: {exc}")
            except httpx.HTTPStatusError as exc:
                raise StacServiceError(
                    f"STAC catalog rejected request (HTTP {exc.response.status_code}): {exc.response.text}"
                ) from exc
        raise StacUnavailableError(
            f"Microsoft Planetary Computer STAC catalog is unreachable or timed out: {last_exc}"
        )

    async def _get_with_retries(self, url: str, timeout: float) -> Dict[str, Any]:
        last_exc: Optional[Exception] = None
        for attempt in range(3):
            try:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    resp = await client.get(url)
                    if resp.status_code == 404:
                        raise NoSuitableSceneError(f"Satellite scene not found at {url}")
                    if resp.status_code >= 500:
                        raise StacUnavailableError(
                            f"STAC provider returned HTTP {resp.status_code}"
                        )
                    resp.raise_for_status()
                    return resp.json()
            except NoSuitableSceneError:
                raise
            except (httpx.TimeoutException, httpx.ConnectError, StacUnavailableError) as exc:
                last_exc = exc
                logger.warning(f"STAC GET attempt {attempt + 1} failed: {exc}")
            except httpx.HTTPStatusError as exc:
                raise StacServiceError(
                    f"STAC request failed (HTTP {exc.response.status_code}): {exc.response.text}"
                ) from exc
        raise StacUnavailableError(f"STAC provider request failed: {last_exc}")

    async def _get_sas_token(self) -> str:
        """Fetch and cache short-lived Planetary Computer SAS token (kept strictly on backend)."""
        now = time.time()
        if self._sas_cache and (self._sas_cache[0] - now) > 120:
            return self._sas_cache[1]
        data = await self._get_with_retries(STAC_SAS_TOKEN_URL, timeout=STAC_TIMEOUT_SECONDS)
        token = data.get("token")
        if not token:
            raise StacUnavailableError("Planetary Computer SAS token response missing 'token'.")
        # Cache for 20 minutes
        self._sas_cache = (now + 1200.0, token)
        return token

    @staticmethod
    def _sign_url(href: str, sas_token: str) -> str:
        _validate_asset_url(href)
        sep = "&" if "?" in href else "?"
        return f"{href}{sep}{sas_token}"

    @staticmethod
    def _evaluate_item(
        item: Dict[str, Any], aoi_bbox: List[float]
    ) -> Tuple[SceneMetadata, Dict[str, str]]:
        assets = item.get("assets") or {}
        available: List[str] = []
        missing: List[str] = []
        asset_hrefs: Dict[str, str] = {}

        for prithvi_band, s2_key in PRITHVI_TO_S2_ASSET.items():
            asset_obj = assets.get(s2_key)
            if asset_obj and asset_obj.get("href"):
                available.append(prithvi_band)
                asset_hrefs[prithvi_band] = asset_obj["href"]
            else:
                missing.append(prithvi_band)

        props = item.get("properties") or {}
        cloud_cover = props.get("eo:cloud_cover")
        cloud_val = float(cloud_cover) if cloud_cover is not None else None
        acq_date = str(props.get("datetime") or "")
        platform = props.get("platform")
        item_bbox = item.get("bbox") or aoi_bbox

        aoi_geom = box(*aoi_bbox)
        try:
            scene_geom = shape(item["geometry"]) if item.get("geometry") else box(*item_bbox)
            inter_area = aoi_geom.intersection(scene_geom).area
            coverage_ratio = round(
                min(1.0, max(0.0, inter_area / max(aoi_geom.area, 1e-12))), 4
            )
        except Exception:
            coverage_ratio = 0.0

        is_compatible = len(missing) == 0 and coverage_ratio >= 0.5

        # Composite ranking score (0..100+): compatibility + coverage + clear sky + recency
        cloud_score = (100.0 - cloud_val) * 0.45 if cloud_val is not None else 20.0
        cov_score = coverage_ratio * 45.0
        recency_bonus = 0.0
        if acq_date:
            try:
                dt = datetime.fromisoformat(acq_date.replace("Z", "+00:00"))
                age_days = max(0.0, (datetime.now(timezone.utc) - dt).total_seconds() / 86400.0)
                recency_bonus = max(0.0, 10.0 - (age_days / 10.0))
            except Exception:
                pass
        compat_bonus = 100.0 if is_compatible else 0.0
        rank_score = round(compat_bonus + cov_score + cloud_score + recency_bonus, 2)

        meta = SceneMetadata(
            scene_id=str(item.get("id")),
            provider="Microsoft Planetary Computer",
            collection=str(item.get("collection") or STAC_COLLECTION),
            acquisition_date=acq_date,
            cloud_cover=cloud_val,
            bbox=[float(x) for x in item_bbox[:4]],
            aoi_coverage_ratio=coverage_ratio,
            available_required_bands=available,
            missing_required_bands=missing,
            is_compatible=is_compatible,
            rank_score=rank_score,
            platform=platform,
        )
        return meta, asset_hrefs

    async def search_scenes(
        self,
        latitude: float,
        longitude: float,
        aoi_radius_km: float = 2.0,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        max_cloud_cover: float = 30.0,
        limit: int = 10,
    ) -> Tuple[List[float], List[SceneMetadata]]:
        aoi_bbox = build_aoi_bbox(latitude, longitude, aoi_radius_km)

        now_dt = datetime.now(timezone.utc)
        eff_end = end_date or now_dt.strftime("%Y-%m-%d")
        eff_start = start_date or (now_dt - timedelta(days=90)).strftime("%Y-%m-%d")
        dt_range = f"{eff_start}T00:00:00Z/{eff_end}T23:59:59Z"

        cache_key = f"{aoi_bbox}|{dt_range}|{max_cloud_cover}"
        cached = self._search_cache.get(cache_key)
        if cached and (time.time() - cached[0]) < self._cache_ttl_seconds:
            items = cached[1]
        else:
            payload = {
                "collections": [STAC_COLLECTION],
                "bbox": aoi_bbox,
                "datetime": dt_range,
                "query": {"eo:cloud_cover": {"lte": max_cloud_cover}},
                "limit": max(20, limit * 2),
            }
            logger.info(
                f"Searching Planetary Computer STAC for bbox={aoi_bbox}, datetime={dt_range}, max_cloud={max_cloud_cover}%"
            )
            data = await self._post_with_retries(
                STAC_API_URL, payload, timeout=STAC_TIMEOUT_SECONDS
            )
            items = data.get("features") or []
            self._search_cache[cache_key] = (time.time(), items)
            for it in items:
                if it.get("id"):
                    self._item_cache[it["id"]] = (time.time(), it)

        evaluated: List[SceneMetadata] = []
        for item in items:
            meta, _ = self._evaluate_item(item, aoi_bbox)
            evaluated.append(meta)

        evaluated.sort(key=lambda m: m.rank_score, reverse=True)
        return aoi_bbox, evaluated[:limit]

    async def get_scene_item(self, scene_id: str) -> Dict[str, Any]:
        cached = self._item_cache.get(scene_id)
        if cached and (time.time() - cached[0]) < self._cache_ttl_seconds:
            return cached[1]
        url = f"{STAC_ITEM_URL}/{scene_id}"
        item = await self._get_with_retries(url, timeout=STAC_TIMEOUT_SECONDS)
        self._item_cache[scene_id] = (time.time(), item)
        return item

    async def validate_scene(
        self, scene_id: str, latitude: Optional[float] = None, longitude: Optional[float] = None, aoi_radius_km: float = 2.0
    ) -> Tuple[SceneMetadata, Dict[str, str]]:
        item = await self.get_scene_item(scene_id)
        if latitude is not None and longitude is not None:
            aoi_bbox = build_aoi_bbox(latitude, longitude, aoi_radius_km)
        else:
            aoi_bbox = [float(x) for x in (item.get("bbox") or [-180, -90, 180, 90])[:4]]
        meta, hrefs = self._evaluate_item(item, aoi_bbox)
        # Do not expose raw signed URLs; return asset keys mapping only
        asset_mapping = {band: PRITHVI_TO_S2_ASSET[band] for band in meta.available_required_bands}
        return meta, asset_mapping

    def _read_and_stack_aoi_sync(
        self,
        signed_hrefs: Dict[str, str],
        aoi_bbox: List[float],
        out_tif_path: str,
    ) -> str:
        """
        Synchronously read cropped AOI windows from the 6 Sentinel-2 L2A COG assets,
        reproject/resample 20m SWIR bands onto the 10m reference grid, scale uint16 DN -> reflectance,
        and save a 6-band georeferenced GeoTIFF.
        """
        gdal_env = {
            "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
            "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff",
            "GDAL_HTTP_TIMEOUT": str(int(RASTER_DOWNLOAD_TIMEOUT_SECONDS)),
            "GDAL_HTTP_MAX_RETRY": "2",
        }
        with rasterio.Env(**gdal_env):
            ref_url = signed_hrefs["BLUE"]
            with rasterio.open(ref_url) as ref_src:
                if not ref_src.crs or not ref_src.transform:
                    raise SatelliteValidationError("Reference Sentinel-2 band lacks CRS/transform.")

                native_bounds = transform_bounds("EPSG:4326", ref_src.crs, *aoi_bbox)
                win = window_from_bounds(*native_bounds, transform=ref_src.transform)
                win = win.round_offsets().round_lengths()
                full_win = Window(0, 0, ref_src.width, ref_src.height)
                win = win.intersection(full_win)

                if win.width < 16 or win.height < 16:
                    raise SatelliteValidationError(
                        f"Selected AOI intersection with scene is too small ({int(win.width)}x{int(win.height)} px)."
                    )
                if win.width > 2048 or win.height > 2048:
                    raise SatelliteValidationError(
                        f"Selected AOI raster ({int(win.width)}x{int(win.height)} px) exceeds maximum 2048x2048 limit."
                    )

                dst_h = int(win.height)
                dst_w = int(win.width)
                dst_crs = ref_src.crs
                dst_transform = ref_src.window_transform(win)

                stacked = np.zeros((len(PRITHVI_BANDS), dst_h, dst_w), dtype=np.float32)

                # Read reference BLUE (B02)
                b02_raw = ref_src.read(1, window=win)
                stacked[0] = np.where(b02_raw == 0, np.nan, b02_raw.astype(np.float32) / 10000.0)

            # Read/reproject remaining 5 bands onto the exact 10m reference grid
            for idx, band_name in enumerate(PRITHVI_BANDS[1:], start=1):
                url = signed_hrefs[band_name]
                with rasterio.open(url) as src:
                    dst_arr = np.zeros((dst_h, dst_w), dtype=np.float32)
                    if src.crs == dst_crs and src.transform == dst_transform and src.width == ref_src.width:
                        raw = src.read(1, window=win).astype(np.float32)
                    else:
                        raw = np.zeros((dst_h, dst_w), dtype=np.float32)
                        reproject(
                            source=rasterio.band(src, 1),
                            destination=raw,
                            src_transform=src.transform,
                            src_crs=src.crs,
                            src_nodata=0,
                            dst_transform=dst_transform,
                            dst_crs=dst_crs,
                            dst_nodata=0,
                            resampling=Resampling.bilinear,
                        )
                    dst_arr = np.where(raw <= 0, np.nan, raw / 10000.0)
                    stacked[idx] = dst_arr

        # Validate pixel quality
        valid_mask = np.all(np.isfinite(stacked), axis=0)
        valid_ratio = float(np.count_nonzero(valid_mask)) / float(dst_h * dst_w)
        if valid_ratio < 0.05:
            raise SatelliteValidationError(
                f"Scene AOI has insufficient valid pixels ({valid_ratio * 100:.1f}% valid; likely outside tile footprint or NoData)."
            )

        tmp_path = f"{out_tif_path}.tmp.tif"
        with rasterio.open(
            tmp_path,
            "w",
            driver="GTiff",
            height=dst_h,
            width=dst_w,
            count=6,
            dtype=np.float32,
            crs=dst_crs,
            transform=dst_transform,
            nodata=np.nan,
        ) as dst:
            dst.write(stacked)
            dst.descriptions = tuple(PRITHVI_BANDS)

        os.replace(tmp_path, out_tif_path)
        return out_tif_path

    async def fetch_scene_aoi_geotiff(
        self,
        latitude: float,
        longitude: float,
        aoi_radius_km: float = 2.0,
        scene_id: Optional[str] = None,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        max_cloud_cover: float = 30.0,
    ) -> Tuple[str, SceneMetadata, List[float]]:
        """
        Retrieve or reuse cached 6-band cropped Sentinel-2 L2A GeoTIFF for the requested AOI.
        """
        aoi_bbox = build_aoi_bbox(latitude, longitude, aoi_radius_km)

        if scene_id:
            item = await self.get_scene_item(scene_id)
            meta, raw_hrefs = self._evaluate_item(item, aoi_bbox)
        else:
            _, ranked = await self.search_scenes(
                latitude=latitude,
                longitude=longitude,
                aoi_radius_km=aoi_radius_km,
                start_date=start_date,
                end_date=end_date,
                max_cloud_cover=max_cloud_cover,
                limit=10,
            )
            compatible = [s for s in ranked if s.is_compatible]
            if not compatible:
                raise NoSuitableSceneError(
                    f"No suitable Sentinel-2 L2A scene found within {aoi_radius_km} km of ({latitude}, {longitude}) "
                    f"with cloud cover <= {max_cloud_cover}%."
                )
            meta = compatible[0]
            item = await self.get_scene_item(meta.scene_id)
            _, raw_hrefs = self._evaluate_item(item, aoi_bbox)

        if not meta.is_compatible:
            raise SatelliteValidationError(
                f"Scene '{meta.scene_id}' is not compatible with Prithvi: "
                f"missing bands={meta.missing_required_bands}, coverage={meta.aoi_coverage_ratio}."
            )

        bbox_hash = hashlib.sha256(f"{meta.scene_id}:{aoi_bbox}".encode("utf-8")).hexdigest()[:12]
        cached_tif = os.path.join(SATELLITE_CACHE_DIR, f"{meta.scene_id}_{bbox_hash}.tif")

        if os.path.isfile(cached_tif) and os.path.getsize(cached_tif) > 1024:
            logger.info(f"Reusing cached Sentinel-2 AOI GeoTIFF: {cached_tif}")
            return cached_tif, meta, aoi_bbox

        sas_token = await self._get_sas_token()
        signed_hrefs = {
            band: self._sign_url(href, sas_token) for band, href in raw_hrefs.items()
        }

        import asyncio
        logger.info(f"Fetching 6-band Sentinel-2 L2A AOI for scene={meta.scene_id}, bbox={aoi_bbox}")
        await asyncio.to_thread(self._read_and_stack_aoi_sync, signed_hrefs, aoi_bbox, cached_tif)
        return cached_tif, meta, aoi_bbox

    async def geocode_location(self, query: str, limit: int = 5) -> List[Dict[str, Any]]:
        """
        Resolve a human-readable location name (e.g. 'Cherrapunji, Meghalaya') to WGS84 coordinates
        using OpenStreetMap Nominatim, with a local NE India fallback if offline.
        """
        q = query.strip()
        if not q:
            raise ValueError("Location name query cannot be empty.")

        fallback_places = [
            {"display_name": "Cherrapunji (Sohra), Meghalaya, India", "latitude": 25.2702, "longitude": 91.7323},
            {"display_name": "Shillong, East Khasi Hills, Meghalaya, India", "latitude": 25.5788, "longitude": 91.8933},
            {"display_name": "Mawsynram, East Khasi Hills, Meghalaya, India", "latitude": 25.2975, "longitude": 91.5826},
            {"display_name": "Pynursla, East Khasi Hills, Meghalaya, India", "latitude": 25.3119, "longitude": 91.9016},
            {"display_name": "Gangtok, Sikkim, India", "latitude": 27.3314, "longitude": 88.6138},
            {"display_name": "Aizawl, Mizoram, India", "latitude": 23.7271, "longitude": 92.7176},
            {"display_name": "Kohima, Nagaland, India", "latitude": 25.6751, "longitude": 94.1086},
            {"display_name": "Itanagar, Arunachal Pradesh, India", "latitude": 27.0844, "longitude": 93.6053},
            {"display_name": "Guwahati, Assam, India", "latitude": 26.1445, "longitude": 91.7362},
        ]

        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    "https://nominatim.openstreetmap.org/search",
                    params={"q": q, "format": "json", "limit": limit},
                    headers={"User-Agent": "GeoSense-Backend/1.0"},
                )
                resp.raise_for_status()
                rows = resp.json()
                results = [
                    {
                        "display_name": r.get("display_name", q),
                        "latitude": float(r["lat"]),
                        "longitude": float(r["lon"]),
                    }
                    for r in rows
                    if r.get("lat") and r.get("lon")
                ]
                if results:
                    return results[:limit]
        except Exception as exc:
            logger.warning(f"Nominatim geocoding failed for '{q}': {exc}")

        ql = q.lower()
        matches = [p for p in fallback_places if ql in p["display_name"].lower()]
        return matches[:limit]

    async def _get_dem_sas_token(self) -> str:
        data = await self._get_with_retries(DEM_SAS_TOKEN_URL, timeout=STAC_TIMEOUT_SECONDS)
        token = data.get("token")
        if not token:
            raise StacUnavailableError("Planetary Computer DEM SAS token response missing 'token'.")
        return token

    def _build_multimodal_6band_sync(
        self,
        s2_signed_hrefs: Dict[str, str],
        dem_signed_hrefs: List[str],
        aoi_bbox: List[float],
        out_tif_path: str,
    ) -> str:
        """
        Build a 6-channel GeoTIFF [B4 (Red), B3 (Green), B2 (Blue), B8 (NIR), DEM (m), Slope (deg)]
        aligned to the Sentinel-2 10m UTM grid for Phase 2 MultimodalLandslideModel.
        Never fabricates missing terrain or spectral channels.
        """
        gdal_env = {
            "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
            "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff",
            "GDAL_HTTP_TIMEOUT": str(int(RASTER_DOWNLOAD_TIMEOUT_SECONDS)),
            "GDAL_HTTP_MAX_RETRY": "2",
        }
        with rasterio.Env(**gdal_env):
            with rasterio.open(s2_signed_hrefs["RED"]) as ref_src:
                if not ref_src.crs or not ref_src.transform:
                    raise SatelliteValidationError("Reference Sentinel-2 band lacks CRS/transform.")

                native_bounds = transform_bounds("EPSG:4326", ref_src.crs, *aoi_bbox)
                win = window_from_bounds(*native_bounds, transform=ref_src.transform)
                win = win.round_offsets().round_lengths()
                win = win.intersection(Window(0, 0, ref_src.width, ref_src.height))

                if win.width < 32 or win.height < 32:
                    raise SatelliteValidationError(
                        f"Selected AOI intersection ({int(win.width)}x{int(win.height)} px) is below 32x32 minimum."
                    )
                if win.width > 2048 or win.height > 2048:
                    raise SatelliteValidationError(
                        f"Selected AOI ({int(win.width)}x{int(win.height)} px) exceeds 2048x2048 limit."
                    )

                dst_h, dst_w = int(win.height), int(win.width)
                dst_crs = ref_src.crs
                dst_transform = ref_src.window_transform(win)

                b4 = ref_src.read(1, window=win).astype(np.float32)

            def _read_s2_10m(url: str) -> np.ndarray:
                with rasterio.open(url) as src:
                    if src.crs == dst_crs and src.transform == ref_src.transform:
                        return src.read(1, window=win).astype(np.float32)
                    arr = np.zeros((dst_h, dst_w), dtype=np.float32)
                    reproject(
                        source=rasterio.band(src, 1),
                        destination=arr,
                        src_transform=src.transform,
                        src_crs=src.crs,
                        dst_transform=dst_transform,
                        dst_crs=dst_crs,
                        resampling=Resampling.bilinear,
                    )
                    return arr

            b3 = _read_s2_10m(s2_signed_hrefs["GREEN"])
            b2 = _read_s2_10m(s2_signed_hrefs["BLUE"])
            b8 = _read_s2_10m(s2_signed_hrefs["NIR_BROAD"])

            # Reproject & mosaic Copernicus GLO-30 DEM tiles onto the exact 10m UTM grid
            dem_arr = np.full((dst_h, dst_w), np.nan, dtype=np.float32)
            for dem_url in dem_signed_hrefs:
                with rasterio.open(dem_url) as dsrc:
                    tmp_dem = np.full((dst_h, dst_w), np.nan, dtype=np.float32)
                    reproject(
                        source=rasterio.band(dsrc, 1),
                        destination=tmp_dem,
                        src_transform=dsrc.transform,
                        src_crs=dsrc.crs,
                        src_nodata=dsrc.nodata,
                        dst_transform=dst_transform,
                        dst_crs=dst_crs,
                        dst_nodata=np.nan,
                        resampling=Resampling.bilinear,
                    )
                    valid_dem = np.isfinite(tmp_dem)
                    dem_arr = np.where(np.isnan(dem_arr) & valid_dem, tmp_dem, dem_arr)

        if not np.any(np.isfinite(dem_arr)):
            raise SatelliteValidationError(
                "Copernicus GLO-30 DEM returned no valid elevation pixels for the selected AOI."
            )

        # Fill isolated DEM NaNs with median before computing slope gradient
        dem_clean = np.where(np.isfinite(dem_arr), dem_arr, float(np.nanmedian(dem_arr)))
        dem_clean = np.clip(dem_clean, 0.0, None).astype(np.float32)

        # Compute terrain slope in degrees from projected UTM elevation (meters)
        px_x = abs(float(dst_transform.a)) or 10.0
        px_y = abs(float(dst_transform.e)) or 10.0
        dz_dy, dz_dx = np.gradient(dem_clean, px_y, px_x)
        slope_deg = np.degrees(np.arctan(np.hypot(dz_dx, dz_dy))).astype(np.float32)
        slope_deg = np.clip(slope_deg, 0.0, 90.0)

        # Mask 0 (Sentinel-2 NoData) as NaN in spectral channels
        b4 = np.where(b4 <= 0, np.nan, b4)
        b3 = np.where(b3 <= 0, np.nan, b3)
        b2 = np.where(b2 <= 0, np.nan, b2)
        b8 = np.where(b8 <= 0, np.nan, b8)

        stacked = np.stack([b4, b3, b2, b8, dem_clean, slope_deg], axis=0).astype(np.float32)

        tmp_path = f"{out_tif_path}.tmp.tif"
        with rasterio.open(
            tmp_path,
            "w",
            driver="GTiff",
            height=dst_h,
            width=dst_w,
            count=6,
            dtype=np.float32,
            crs=dst_crs,
            transform=dst_transform,
            nodata=np.nan,
        ) as dst:
            dst.write(stacked)
            dst.descriptions = ("B4_RED", "B3_GREEN", "B2_BLUE", "B8_NIR", "DEM_M", "SLOPE_DEG")

        os.replace(tmp_path, out_tif_path)
        return out_tif_path

    async def fetch_multimodal_6band_aoi(
        self,
        latitude: float,
        longitude: float,
        aoi_radius_km: float = 2.0,
        scene_id: Optional[str] = None,
        max_cloud_cover: float = 30.0,
    ) -> Tuple[str, SceneMetadata, List[float], Dict[str, Any]]:
        """
        Retrieve and align 6-channel [B4, B3, B2, B8, DEM, Slope] GeoTIFF for Phase 2
        from Sentinel-2 L2A + Copernicus GLO-30 DEM on Microsoft Planetary Computer.
        """
        aoi_bbox = build_aoi_bbox(latitude, longitude, aoi_radius_km)

        if scene_id:
            item = await self.get_scene_item(scene_id)
            s2_meta, s2_hrefs = self._evaluate_item(item, aoi_bbox)
        else:
            _, ranked = await self.search_scenes(
                latitude=latitude,
                longitude=longitude,
                aoi_radius_km=aoi_radius_km,
                max_cloud_cover=max_cloud_cover,
                limit=10,
            )
            compatible = [s for s in ranked if s.is_compatible]
            if not compatible:
                raise NoSuitableSceneError(
                    f"No suitable Sentinel-2 L2A scene found within {aoi_radius_km} km of ({latitude}, {longitude}) "
                    f"with cloud cover <= {max_cloud_cover}%."
                )
            s2_meta = compatible[0]
            item = await self.get_scene_item(s2_meta.scene_id)
            _, s2_hrefs = self._evaluate_item(item, aoi_bbox)

        if not s2_meta.is_compatible:
            raise SatelliteValidationError(
                f"Scene '{s2_meta.scene_id}' lacks required optical/NIR bands: {s2_meta.missing_required_bands}."
            )

        # Search Copernicus GLO-30 DEM tiles intersecting AOI
        dem_payload = {"collections": [DEM_COLLECTION], "bbox": aoi_bbox, "limit": 6}
        dem_search = await self._post_with_retries(STAC_API_URL, dem_payload, timeout=STAC_TIMEOUT_SECONDS)
        dem_items = dem_search.get("features") or []
        dem_raw_hrefs = [
            it["assets"]["data"]["href"]
            for it in dem_items
            if (it.get("assets") or {}).get("data", {}).get("href")
        ]
        if not dem_raw_hrefs:
            raise NoSuitableSceneError(
                f"No Copernicus GLO-30 DEM tiles found covering AOI {aoi_bbox}."
            )

        bbox_hash = hashlib.sha256(f"p2:{s2_meta.scene_id}:{aoi_bbox}".encode("utf-8")).hexdigest()[:12]
        cached_tif = os.path.join(SATELLITE_CACHE_DIR, f"phase2_{s2_meta.scene_id}_{bbox_hash}.tif")

        sources_info = {
            "optical_nir_source": f"Microsoft Planetary Computer ({STAC_COLLECTION}: {s2_meta.scene_id})",
            "optical_acquisition_date": s2_meta.acquisition_date,
            "optical_cloud_cover": s2_meta.cloud_cover,
            "dem_source": f"Microsoft Planetary Computer ({DEM_COLLECTION}, 30m)",
            "dem_tile_count": len(dem_raw_hrefs),
            "slope_derivation": "Computed from projected UTM Copernicus GLO-30 DEM via finite-difference gradient",
        }

        if os.path.isfile(cached_tif) and os.path.getsize(cached_tif) > 1024:
            logger.info(f"Reusing cached Phase 2 multimodal GeoTIFF: {cached_tif}")
            return cached_tif, s2_meta, aoi_bbox, sources_info

        s2_token = await self._get_sas_token()
        dem_token = await self._get_dem_sas_token()
        signed_s2 = {
            k: self._sign_url(v, s2_token)
            for k, v in s2_hrefs.items()
            if k in {"RED", "GREEN", "BLUE", "NIR_BROAD"}
        }
        signed_dem = [self._sign_url(h, dem_token) for h in dem_raw_hrefs]

        import asyncio
        await asyncio.to_thread(
            self._build_multimodal_6band_sync, signed_s2, signed_dem, aoi_bbox, cached_tif
        )
        return cached_tif, s2_meta, aoi_bbox, sources_info


stac_service = StacSatelliteService()
