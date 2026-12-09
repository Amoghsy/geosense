import os
import time
import uuid
import logging
from typing import Dict, Any, Optional
from fastapi import APIRouter, UploadFile, File, HTTPException, Query, status
from fastapi.responses import FileResponse, JSONResponse

from app.schemas.satellite_schema import (
    HealthResponse,
    ModelStatusResponse,
    DetectionResponse,
    DetectionHistoryResponse,
    SceneSearchRequest,
    SceneSearchResponse,
    SceneValidationResponse,
    LocationAnalysisRequest,
    ErrorResponse
)
from app.ml.model_loader import get_model_manager, ModelLoadingError
from app.ml.preprocessing import SatelliteValidationError, PRITHVI_BANDS
from app.services.satellite_service import satellite_service
from app.services.stac_service import (
    stac_service,
    StacServiceError,
    StacUnavailableError,
    NoSuitableSceneError,
)

logger = logging.getLogger("geosense.satellite_routes")

router = APIRouter()


# ==========================================
# Health & Status Endpoints
# ==========================================

@router.get(
    "/health",
    response_model=HealthResponse,
    tags=["Health"],
    summary="Health Check",
    description="Returns the operational status of the GeoSense Satellite Landslide Detection service."
)
async def health_check():
    return HealthResponse(
        status="healthy",
        service="GeoSense Satellite Detection API"
    )


@router.get(
    "/model/status",
    response_model=ModelStatusResponse,
    tags=["Model"],
    summary="Model Status",
    description="Returns the status of the Hugging Face Prithvi Landslide foundation model, device type (CPU/GPU), and input requirements."
)
async def get_model_status():
    manager = get_model_manager()
    status_dict = manager.get_status_info()
    return ModelStatusResponse(**status_dict)


# ==========================================
# Detection Endpoints
# ==========================================

@router.post(
    "/detect",
    response_model=DetectionResponse,
    responses={
        400: {"model": ErrorResponse, "description": "Validation error for invalid satellite format or bands"},
        503: {"model": ErrorResponse, "description": "Model is not loaded or weights are unavailable"}
    },
    tags=["Landslide Detection"],
    summary="Detect Landslides from Satellite Imagery (/detect)",
    description="""
Upload a multi-band satellite image to perform pixel-level landslide segmentation using the Hugging Face Prithvi model.

**Supported Satellite Input Formats:**
- **GeoTIFF (`.tif`, `.tiff`)**: Multi-band raster with 6 bands (`BLUE`, `GREEN`, `RED`, `NIR_BROAD`, `SWIR_1`, `SWIR_2`) or 14 bands (Landslide4Sense format). Geospatial CRS and affine transforms are automatically preserved.
- **HDF5 (`.h5`, `.hdf5`)**: Benchmark format containing multi-spectral array key `img` with 6 or 14 channels.

**Input Restrictions:**
- Standard 3-band photographic images (JPEG/PNG/ordinary camera photos) are **rejected**.
- Missing bands will not be synthesized or duplicated.
    """
)
async def detect_landslide(file: UploadFile = File(..., description="Satellite image file (GeoTIFF .tif or HDF5 .h5)")):
    try:
        response = await satellite_service.detect_landslides(file)
        return response
    except SatelliteValidationError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "success": False,
                "error": "Satellite Image Validation Failed",
                "message": str(e)
            }
        )
    except ModelLoadingError as e:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "success": False,
                "error": "Prithvi Model Unavailable",
                "message": str(e)
            }
        )
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "success": False,
                "error": "Internal Processing Error",
                "message": str(e)
            }
        )


# Backward compatibility alias for /api/satellite/detect
@router.post(
    "/satellite/detect",
    response_model=DetectionResponse,
    include_in_schema=False
)
async def detect_satellite_alias(file: UploadFile = File(...)):
    return await detect_landslide(file)


# ==========================================
# Result & Artifact Retrieval Endpoints
# ==========================================

@router.get(
    "/detect/{detection_id}",
    tags=["Landslide Detection"],
    summary="Retrieve Detection Result Metadata",
    description="Retrieve the analysis statistics, landslide pixel percentage, geospatial info, and file routes for a detection run."
)
async def get_detection_result(detection_id: str):
    metadata = satellite_service.get_result_metadata(detection_id)
    if not metadata:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Detection with ID '{detection_id}' not found."
        )
    return metadata


@router.get(
    "/detect/{detection_id}/overlay",
    tags=["Landslide Detection"],
    summary="Retrieve Colored Overlay Image",
    description="Retrieve the visual colored overlay image highlighting detected landslide regions over the satellite base image."
)
async def get_overlay_image(detection_id: str):
    file_path = satellite_service.get_result_file_path(detection_id, "overlay")
    if not file_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Overlay image for detection '{detection_id}' not found."
        )
    return FileResponse(file_path, media_type="image/png", filename=f"overlay_{detection_id}.png")


@router.get(
    "/detect/{detection_id}/original",
    tags=["Landslide Detection"],
    summary="Retrieve Original Satellite RGB Image",
    description="Retrieve the RGB visual composite generated from the satellite input bands."
)
async def get_original_image(detection_id: str):
    file_path = satellite_service.get_result_file_path(detection_id, "original")
    if not file_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Original visual image for detection '{detection_id}' not found."
        )
    return FileResponse(file_path, media_type="image/png", filename=f"original_{detection_id}.png")


@router.get(
    "/detect/{detection_id}/mask",
    tags=["Landslide Detection"],
    summary="Retrieve Binary Segmentation Mask Image",
    description="Retrieve the binary segmentation mask image (black: non-landslide, white: landslide)."
)
async def get_mask_image(detection_id: str):
    file_path = satellite_service.get_result_file_path(detection_id, "mask")
    if not file_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Mask image for detection '{detection_id}' not found."
        )
    return FileResponse(file_path, media_type="image/png", filename=f"mask_{detection_id}.png")


@router.get(
    "/detect/{detection_id}/geotiff",
    tags=["Landslide Detection"],
    summary="Download Georeferenced Mask GeoTIFF",
    description="Download the georeferenced segmentation mask as a GeoTIFF raster preserving original CRS and affine transform."
)
async def get_geotiff_mask(detection_id: str):
    file_path = satellite_service.get_result_file_path(detection_id, "geotiff")
    if not file_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Georeferenced GeoTIFF for detection '{detection_id}' not found (input may not have had geospatial metadata)."
        )
    return FileResponse(
        file_path,
        media_type="image/tiff",
        filename=f"georeferenced_mask_{detection_id}.tif"
    )


# ==========================================
# Location-Based STAC Satellite Endpoints
# ==========================================

@router.get(
    "/satellite/geocode",
    tags=["Location-Based Satellite Imagery"],
    summary="Geocode Location Name to Coordinates",
    description="Resolves a location name (e.g. 'Cherrapunji, Meghalaya') into WGS84 latitude/longitude candidates."
)
async def geocode_location_name(
    q: str = Query(..., min_length=2, max_length=150, description="Location name to search"),
    limit: int = Query(5, ge=1, le=10),
):
    results = await stac_service.geocode_location(q, limit=limit)
    return {"success": True, "query": q, "count": len(results), "results": results}


@router.post(
    "/satellite/scenes/search",
    response_model=SceneSearchResponse,
    tags=["Location-Based Satellite Imagery"],
    summary="Search Sentinel-2 L2A Scenes for a Location",
    description="Queries Microsoft Planetary Computer STAC for Sentinel-2 L2A scenes intersecting the selected AOI and ranks them by band compatibility, coverage, cloud cover, and recency."
)
async def search_satellite_scenes(req: SceneSearchRequest):
    req_id = uuid.uuid4().hex[:8]
    t0 = time.perf_counter()
    try:
        aoi_bbox, scenes = await stac_service.search_scenes(
            latitude=req.latitude,
            longitude=req.longitude,
            aoi_radius_km=req.aoi_radius_km,
            start_date=req.start_date,
            end_date=req.end_date,
            max_cloud_cover=req.max_cloud_cover,
            limit=req.limit,
        )
        logger.info(
            f"[req={req_id}] Scene search lat={req.latitude}, lon={req.longitude}, count={len(scenes)}, duration={time.perf_counter()-t0:.2f}s"
        )
        msg = None if scenes else "No Sentinel-2 L2A scenes matched the requested location, date range, and cloud cover."
        return SceneSearchResponse(
            success=True,
            provider="Microsoft Planetary Computer",
            collection="sentinel-2-l2a",
            aoi_bbox=aoi_bbox,
            count=len(scenes),
            scenes=scenes,
            message=msg,
        )
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except StacUnavailableError as e:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(e))
    except StacServiceError as e:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(e))


@router.get(
    "/satellite/scenes/{scene_id}",
    response_model=SceneValidationResponse,
    tags=["Location-Based Satellite Imagery"],
    summary="Validate Sentinel-2 L2A Scene Compatibility for Prithvi",
)
async def validate_satellite_scene(
    scene_id: str,
    latitude: Optional[float] = Query(None, ge=-90.0, le=90.0),
    longitude: Optional[float] = Query(None, ge=-180.0, le=180.0),
    aoi_radius_km: float = Query(2.0, ge=0.5, le=10.0),
):
    try:
        scene, asset_mapping = await stac_service.validate_scene(
            scene_id=scene_id,
            latitude=latitude,
            longitude=longitude,
            aoi_radius_km=aoi_radius_km,
        )
        notes = (
            "Scene contains all 6 Prithvi bands (B02, B03, B04, B08, B11, B12) and sufficient AOI coverage."
            if scene.is_compatible
            else f"Scene incompatible: missing_bands={scene.missing_required_bands}, coverage={scene.aoi_coverage_ratio}."
        )
        return SceneValidationResponse(
            success=True,
            scene=scene,
            required_bands=PRITHVI_BANDS,
            asset_mapping=asset_mapping,
            notes=notes,
        )
    except NoSuitableSceneError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except StacUnavailableError as e:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(e))
    except StacServiceError as e:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(e))


@router.post(
    "/satellite/analyze-location",
    response_model=DetectionResponse,
    tags=["Location-Based Satellite Imagery"],
    summary="Fetch Real Sentinel-2 L2A AOI & Run Prithvi Landslide Detection",
)
async def analyze_location_satellite(req: LocationAnalysisRequest):
    req_id = uuid.uuid4().hex[:8]
    t0 = time.perf_counter()
    try:
        result = await satellite_service.analyze_location(
            latitude=req.latitude,
            longitude=req.longitude,
            aoi_radius_km=req.aoi_radius_km,
            scene_id=req.scene_id,
            start_date=req.start_date,
            end_date=req.end_date,
            max_cloud_cover=req.max_cloud_cover,
        )
        logger.info(
            f"[req={req_id}] Location analysis completed id={result.detection_id} scene={result.scene_metadata.scene_id if result.scene_metadata else 'auto'} total_s={time.perf_counter()-t0:.2f}s"
        )
        return result
    except (ValueError, SatelliteValidationError) as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"success": False, "error": "Invalid Location or Satellite Data", "message": str(e)},
        )
    except NoSuitableSceneError as e:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"success": False, "error": "No Suitable Satellite Scene", "message": str(e)},
        )
    except (ModelLoadingError, StacUnavailableError) as e:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"success": False, "error": "Service Temporarily Unavailable", "message": str(e)},
        )
    except StacServiceError as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"success": False, "error": "Satellite Provider Error", "message": str(e)},
        )
    except Exception as e:
        logger.exception(f"[req={req_id}] Unexpected error during location analysis")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={"success": False, "error": "Internal Processing Error", "message": str(e)},
        )


@router.get(
    "/satellite/detections",
    response_model=DetectionHistoryResponse,
    tags=["Landslide Detection"],
    summary="List Recent Phase 1 Detection Results",
)
async def list_detection_history(limit: int = Query(20, ge=1, le=100)):
    items = satellite_service.list_detections(limit=limit)
    return DetectionHistoryResponse(count=len(items), detections=items)


# ==========================================
# Legacy / Compatibility Aliases
# ==========================================

@router.get("/satellite/results/{result_id}", include_in_schema=False)
async def legacy_get_result(result_id: str):
    return await get_detection_result(result_id)

@router.get("/satellite/results/{result_id}/overlay", include_in_schema=False)
async def legacy_get_overlay(result_id: str):
    return await get_overlay_image(result_id)

@router.get("/satellite/results/{result_id}/original", include_in_schema=False)
async def legacy_get_original(result_id: str):
    return await get_original_image(result_id)

@router.get("/satellite/results/{result_id}/mask", include_in_schema=False)
async def legacy_get_mask(result_id: str):
    return await get_mask_image(result_id)

@router.get("/satellite/results/{result_id}/geotiff", include_in_schema=False)
async def legacy_get_geotiff(result_id: str):
    return await get_geotiff_mask(result_id)
