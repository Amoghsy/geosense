-- Production PostgreSQL + PostGIS Schema for GeoSense Phase 4
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS gis_layers (
    layer_id TEXT PRIMARY KEY,
    layer_name TEXT NOT NULL,
    layer_type TEXT NOT NULL,
    source TEXT NOT NULL,
    description TEXT NOT NULL,
    crs TEXT NOT NULL DEFAULT 'EPSG:4326',
    geographic_coverage TEXT NOT NULL,
    resolution TEXT,
    last_updated TIMESTAMPTZ NOT NULL,
    availability_status TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS gis_features (
    feature_id TEXT PRIMARY KEY,
    layer_id TEXT NOT NULL REFERENCES gis_layers(layer_id) ON DELETE CASCADE,
    geom GEOMETRY(Geometry, 4326) NOT NULL,
    properties_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    region_id TEXT,
    risk_category TEXT,
    feature_timestamp TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gis_features_geom ON gis_features USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_gis_features_layer_region ON gis_features (layer_id, region_id);

CREATE TABLE IF NOT EXISTS incidents (
    id TEXT PRIMARY KEY,
    reporter_type TEXT NOT NULL,
    status TEXT NOT NULL,
    geom GEOMETRY(Point, 4326) NOT NULL,
    description TEXT,
    region_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_incidents_geom ON incidents USING GIST (geom);

CREATE TABLE IF NOT EXISTS emergency_resources (
    id TEXT PRIMARY KEY,
    resource_type TEXT NOT NULL,
    name TEXT NOT NULL,
    geom GEOMETRY(Point, 4326) NOT NULL,
    region_id TEXT,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emergency_resources_geom ON emergency_resources USING GIST (geom);

CREATE TABLE IF NOT EXISTS risk_assessments (
    id TEXT PRIMARY KEY,
    location_id TEXT NOT NULL,
    geom GEOMETRY(Point, 4326) NOT NULL,
    risk_score DOUBLE PRECISION,
    risk_category TEXT NOT NULL,
    factor_scores_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    factor_weights_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    missing_factors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    explanation TEXT NOT NULL,
    assessment_time TIMESTAMPTZ NOT NULL,
    completeness_score DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_risk_assessments_geom ON risk_assessments USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_risk_assessments_loc_time ON risk_assessments (location_id, assessment_time DESC);

CREATE TABLE IF NOT EXISTS road_features (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    name TEXT,
    highway_type TEXT,
    geom GEOMETRY(Geometry, 4326) NOT NULL,
    region_id TEXT,
    properties_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_road_features_geom ON road_features USING GIST (geom);

CREATE TABLE IF NOT EXISTS vulnerable_settlements (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    name TEXT NOT NULL,
    place_type TEXT,
    population INTEGER,
    geom GEOMETRY(Point, 4326) NOT NULL,
    region_id TEXT,
    properties_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_vulnerable_settlements_geom ON vulnerable_settlements USING GIST (geom);
