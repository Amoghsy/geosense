from typing import Optional, List, Dict, Any
from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    status: str = Field(..., description="Service health status", json_schema_extra={"example": "healthy"})
    service: str = Field(..., description="Name of the service", json_schema_extra={"example": "GeoSense Satellite Detection API"})


class ModelStatusResponse(BaseModel):
    model_repository: str = Field(..., description="Hugging Face model repository identifier")
    status: str = Field(..., description="Model status: 'loaded', 'ready', 'downloading', 'not_loaded', 'failed'")
    device: str = Field(..., description="Compute device: 'cuda' or 'cpu'")
    model_version: Optional[str] = Field(None, description="Model revision or commit hash")
    checkpoint_path: Optional[str] = Field(None, description="Local path to model checkpoint")
    supported_input_formats: List[str] = Field(
        default=["GeoTIFF (.tif, .tiff)", "HDF5 (.h5)"],
        description="Supported satellite imagery container formats"
    )
    required_bands: List[str] = Field(
        default=["BLUE", "GREEN", "RED", "NIR_BROAD", "SWIR_1", "SWIR_2"],
        description="Required satellite bands in exact order"
    )
    expected_dimensions: str = Field(
        default="224x224 (multispectral bands resized/resampled for Prithvi ViT)",
        description="Input dimensions expected by the model architecture"
    )
    error_details: Optional[str] = Field(None, description="Error details if model loading failed")


class DetectionStats(BaseModel):
    landslide_detected: bool = Field(..., description="Whether landslide pixels were detected")
    landslide_pixel_percentage: float = Field(..., description="Percentage of valid pixels classified as landslide")
    total_pixels: int = Field(..., description="Total count of valid pixels evaluated")
    landslide_pixels: int = Field(..., description="Count of pixels classified as landslide")
    total_valid_pixels: Optional[int] = Field(None, description="Count of valid non-NoData pixels")
    nodata_pixels: Optional[int] = Field(0, description="Count of invalid or NoData pixels excluded from analysis")
    detected_area_percentage: Optional[float] = Field(None, description="Synonym for landslide_pixel_percentage")


class GeospatialMetadata(BaseModel):
    has_georeference: bool = Field(..., description="Whether the input satellite image contained valid CRS and transform")
    crs: Optional[str] = Field(None, description="Coordinate Reference System (e.g. EPSG:4326)")
    bounds: Optional[Dict[str, float]] = Field(None, description="Bounding coordinates [left, bottom, right, top]")
    wgs84_bounds: Optional[Dict[str, float]] = Field(
        None, description="WGS84 EPSG:4326 bounds [west, south, east, north] for web map alignment"
    )
    affine_transform: Optional[List[float]] = Field(None, description="Affine transform coefficients")
    image_dimensions: Optional[Dict[str, int]] = Field(None, description="Width and height of input raster in pixels")


class DetectionFiles(BaseModel):
    original_image: str = Field(..., description="URL path to visual RGB representation of satellite image")
    segmentation_mask: str = Field(..., description="URL path to binary segmentation mask image")
    overlay: str = Field(..., description="URL path to visual colored overlay image")
    georeferenced_mask_tif: Optional[str] = Field(
        None, description="URL path to downloadable georeferenced GeoTIFF segmentation mask"
    )
    result_json: Optional[str] = Field(None, description="URL path to raw detection result JSON")


class SceneSearchRequest(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0, description="Center latitude in WGS84")
    longitude: float = Field(..., ge=-180.0, le=180.0, description="Center longitude in WGS84")
    aoi_radius_km: float = Field(2.0, ge=0.5, le=10.0, description="Half-width of AOI square in kilometers (0.5 to 10 km)")
    start_date: Optional[str] = Field(None, description="ISO date YYYY-MM-DD (defaults to 90 days ago)")
    end_date: Optional[str] = Field(None, description="ISO date YYYY-MM-DD (defaults to today)")
    max_cloud_cover: float = Field(30.0, ge=0.0, le=100.0, description="Maximum cloud cover percentage (0-100)")
    limit: int = Field(10, ge=1, le=25, description="Maximum number of ranked scenes to return")


class SceneMetadata(BaseModel):
    scene_id: str = Field(..., description="STAC item / Sentinel-2 scene identifier")
    provider: str = Field(..., description="Satellite catalog provider")
    collection: str = Field(..., description="STAC collection name")
    acquisition_date: str = Field(..., description="ISO-8601 acquisition timestamp")
    cloud_cover: Optional[float] = Field(None, description="Scene cloud cover percentage")
    bbox: List[float] = Field(..., description="Scene WGS84 bounding box [west, south, east, north]")
    aoi_coverage_ratio: float = Field(..., description="Estimated fraction of AOI covered by scene footprint (0-1)")
    available_required_bands: List[str] = Field(default_factory=list, description="Prithvi-required bands present in scene")
    missing_required_bands: List[str] = Field(default_factory=list, description="Prithvi-required bands missing from scene")
    is_compatible: bool = Field(..., description="Whether scene satisfies all 6 Prithvi bands and AOI coverage")
    rank_score: float = Field(..., description="Composite suitability score (higher is better)")
    platform: Optional[str] = Field(None, description="Satellite platform (e.g. sentinel-2a)")


class SceneSearchResponse(BaseModel):
    success: bool = True
    provider: str
    collection: str
    aoi_bbox: List[float] = Field(..., description="Requested AOI bounding box [west, south, east, north]")
    count: int
    scenes: List[SceneMetadata]
    message: Optional[str] = None


class SceneValidationResponse(BaseModel):
    success: bool = True
    scene: SceneMetadata
    required_bands: List[str]
    asset_mapping: Dict[str, str]
    notes: str


class LocationAnalysisRequest(BaseModel):
    latitude: float = Field(..., ge=-90.0, le=90.0, description="Center latitude in WGS84")
    longitude: float = Field(..., ge=-180.0, le=180.0, description="Center longitude in WGS84")
    aoi_radius_km: float = Field(2.0, ge=0.5, le=10.0, description="Half-width of AOI square in kilometers (0.5 to 10 km)")
    scene_id: Optional[str] = Field(None, description="Specific Sentinel-2 scene ID; if omitted, best suitable scene is selected")
    start_date: Optional[str] = Field(None, description="ISO date YYYY-MM-DD for auto scene selection")
    end_date: Optional[str] = Field(None, description="ISO date YYYY-MM-DD for auto scene selection")
    max_cloud_cover: float = Field(30.0, ge=0.0, le=100.0, description="Maximum cloud cover % for auto scene selection")


class DetectionResponse(BaseModel):
    success: bool = Field(..., description="Whether detection completed successfully")
    result_id: str = Field(..., description="Unique identifier for the analysis result")
    detection_id: Optional[str] = Field(None, description="Synonym for result_id")
    status: str = Field("completed", description="Processing status: 'completed' or 'failed'")
    model: str = Field(..., description="Model used for inference")
    model_version: Optional[str] = Field("main", description="Model revision or commit")
    timestamp: Optional[str] = Field(None, description="ISO-8601 processing completion timestamp")
    detection: DetectionStats = Field(..., description="Statistical detection results")
    geospatial: GeospatialMetadata = Field(..., description="Geospatial metadata extracted from satellite input")
    files: DetectionFiles = Field(..., description="Generated result file routes")
    processing_time_seconds: float = Field(..., description="Inference and processing latency in seconds")
    scene_metadata: Optional[SceneMetadata] = Field(None, description="Source satellite scene metadata for location-based runs")
    scope_note: Optional[str] = Field(
        "Phase 1 detects currently visible landslide evidence in multispectral satellite imagery; it does not forecast future landslides.",
        description="Scientific scope disclaimer"
    )


class DetectionHistoryResponse(BaseModel):
    count: int
    detections: List[Dict[str, Any]]


class ErrorResponse(BaseModel):
    success: bool = False
    error: str = Field(..., description="Error message")
    detail: Optional[Any] = Field(None, description="Detailed error information")
