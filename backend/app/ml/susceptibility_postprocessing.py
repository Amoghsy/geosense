import os
import json
from typing import Optional, Dict, Any, List
import numpy as np
import rasterio
from PIL import Image
from pyproj import Transformer

from app.ml.susceptibility_preprocessing import PreprocessedSusceptibilityData
from app.ml.susceptibility_inference import SusceptibilityInferenceResult, classify_susceptibility_level
from app.utils.image_utils import percentile_stretch


def _create_rgb_preview_from_b4_b3_b2(raw_6band_chw: np.ndarray) -> Image.Image:
    """Create true-color RGB preview from [B4(Red), B3(Green), B2(Blue), ...]."""
    r = percentile_stretch(raw_6band_chw[0])
    g = percentile_stretch(raw_6band_chw[1])
    b = percentile_stretch(raw_6band_chw[2])
    return Image.fromarray(np.stack([r, g, b], axis=-1), mode="RGB")


def _create_terrain_preview(raw_6band_chw: np.ndarray) -> Image.Image:
    """Create false-color terrain preview from [B8(NIR), DEM, Slope]."""
    nir = percentile_stretch(raw_6band_chw[3])
    dem = percentile_stretch(raw_6band_chw[4])
    slope = percentile_stretch(raw_6band_chw[5])
    return Image.fromarray(np.stack([nir, dem, slope], axis=-1), mode="RGB")


def _build_geojson(
    preprocessed: PreprocessedSusceptibilityData,
    inference: SusceptibilityInferenceResult,
) -> Optional[Dict[str, Any]]:
    """Generate WGS84 (EPSG:4326) GeoJSON FeatureCollection when valid CRS and affine transform exist."""
    if not preprocessed.has_georeference or preprocessed.transform is None:
        return None

    t = preprocessed.transform
    transformer = None
    if preprocessed.crs and "4326" not in str(preprocessed.crs):
        try:
            transformer = Transformer.from_crs(preprocessed.crs, "EPSG:4326", always_xy=True)
        except Exception:
            transformer = None

    def _to_wgs84(pt):
        if transformer is not None:
            lon, lat = transformer.transform(float(pt[0]), float(pt[1]))
            return [float(lon), float(lat)]
        return [float(pt[0]), float(pt[1])]

    features: List[Dict[str, Any]] = []

    for tile in inference.tile_scores:
        x0, x1 = tile["x_start"], tile["x_end"]
        y0, y1 = tile["y_start"], tile["y_end"]

        top_left = _to_wgs84(t * (x0, y0))
        top_right = _to_wgs84(t * (x1, y0))
        bottom_right = _to_wgs84(t * (x1, y1))
        bottom_left = _to_wgs84(t * (x0, y1))

        coords = [[top_left, top_right, bottom_right, bottom_left, top_left]]
        score = float(tile["susceptibility_score"])
        level = tile.get("susceptibility_level") or classify_susceptibility_level(score)

        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": coords},
                "properties": {
                    "row": tile["row"],
                    "col": tile["col"],
                    "susceptibility_score": score,
                    "susceptibility_level": level,
                    "susceptibility_class": "Susceptible" if tile["is_susceptible"] else "Non-Susceptible",
                    "decision_threshold": inference.decision_threshold,
                    "source_crs": preprocessed.crs,
                },
            }
        )

    return {
        "type": "FeatureCollection",
        "crs_note": "EPSG:4326",
        "features": features,
    }


def _save_susceptibility_raster_tif(
    preprocessed: PreprocessedSusceptibilityData,
    inference: SusceptibilityInferenceResult,
    output_path: str,
) -> Optional[str]:
    """Save a georeferenced single-band Float32 GeoTIFF of per-tile susceptibility scores."""
    if not preprocessed.has_georeference or preprocessed.transform is None or not preprocessed.crs:
        return None
    h, w = preprocessed.original_shape
    raster_arr = np.zeros((h, w), dtype=np.float32)
    for tile in inference.tile_scores:
        raster_arr[tile["y_start"]:tile["y_end"], tile["x_start"]:tile["x_end"]] = float(
            tile["susceptibility_score"]
        )
    with rasterio.open(
        output_path,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=1,
        dtype=np.float32,
        crs=preprocessed.crs,
        transform=preprocessed.transform,
        nodata=-9999.0,
    ) as dst:
        dst.write(raster_arr, 1)
        dst.set_band_description(1, "Baseline Landslide Susceptibility Score (0-1)")
    return output_path


def postprocess_susceptibility_analysis(
    preprocessed: PreprocessedSusceptibilityData,
    inference: SusceptibilityInferenceResult,
    analysis_id: str,
    results_dir: str,
) -> Dict[str, Optional[str]]:
    """Save RGB preview, terrain preview, optional GeoJSON map, and optional GeoTIFF raster."""
    out_dir = os.path.join(results_dir, "susceptibility", analysis_id)
    os.makedirs(out_dir, exist_ok=True)

    rgb_path = os.path.join(out_dir, "rgb_preview.png")
    terrain_path = os.path.join(out_dir, "terrain_preview.png")

    _create_rgb_preview_from_b4_b3_b2(preprocessed.raw_6band_chw).save(rgb_path, format="PNG")
    _create_terrain_preview(preprocessed.raw_6band_chw).save(terrain_path, format="PNG")

    geojson_data = _build_geojson(preprocessed, inference)
    geojson_path = None
    if geojson_data is not None:
        geojson_path = os.path.join(out_dir, "susceptibility_map.geojson")
        with open(geojson_path, "w", encoding="utf-8") as f:
            json.dump(geojson_data, f, indent=2)

    raster_path = _save_susceptibility_raster_tif(
        preprocessed, inference, os.path.join(out_dir, "susceptibility_raster.tif")
    )

    return {
        "output_dir": out_dir,
        "rgb_path": rgb_path,
        "terrain_path": terrain_path,
        "geojson_path": geojson_path,
        "raster_path": raster_path,
    }
