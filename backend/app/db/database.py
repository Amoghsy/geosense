import os
import re
import json
import queue
import sqlite3
import logging
from typing import Optional, Dict, Any, List

logger = logging.getLogger("geosense.db")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(BASE_DIR, ".env"))
except ImportError:
    pass

DB_PATH = os.getenv("GEOSENSE_DB_PATH", os.path.join(BASE_DIR, "geosense.db"))
DATABASE_BACKEND = os.getenv("DATABASE_BACKEND", "").strip().lower()
DATABASE_URL = (os.getenv("DATABASE_URL") or os.getenv("SUPABASE_DB_URL") or "").strip()
DATABASE_FALLBACK_SQLITE = os.getenv("DATABASE_FALLBACK_SQLITE", "true").strip().lower() in {"1", "true", "yes"}

try:
    import psycopg
    from psycopg.rows import dict_row
    _PSYCOPG_AVAILABLE = True
except ImportError:
    psycopg = None  # type: ignore
    dict_row = None  # type: ignore
    _PSYCOPG_AVAILABLE = False

_LAST_RUNTIME_BACKEND = "sqlite"


def _is_supabase_configured() -> bool:
    if DATABASE_BACKEND == "sqlite":
        return False
    if DATABASE_BACKEND in {"supabase", "postgis", "postgresql", "postgres"}:
        return bool(DATABASE_URL)
    return DATABASE_URL.startswith(("postgresql://", "postgres://"))


def _translate_sqlite_to_pg(sql: str) -> str:
    """Translate common SQLite SQL idioms to PostgreSQL/Supabase syntax."""
    s = sql.strip()
    # PRAGMA table_info(table_name)
    pragma_m = re.match(r"^PRAGMA\s+table_info\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*;?$", s, re.IGNORECASE)
    if pragma_m:
        tbl = pragma_m.group(1)
        return (
            "SELECT ordinal_position - 1 AS cid, column_name AS name, data_type AS type "
            f"FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '{tbl}' "
            "ORDER BY ordinal_position"
        )

    # AUTOINCREMENT -> SERIAL
    s = re.sub(r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b", "SERIAL PRIMARY KEY", s, flags=re.IGNORECASE)

    # INSERT OR IGNORE INTO ... -> INSERT INTO ... ON CONFLICT DO NOTHING
    if re.match(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO\b", s, re.IGNORECASE):
        s = re.sub(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO\b", "INSERT INTO", s, flags=re.IGNORECASE)
        if not re.search(r"\bON\s+CONFLICT\b", s, re.IGNORECASE):
            s = s.rstrip(";") + " ON CONFLICT DO NOTHING"

    # Replace ? positional placeholders outside single-quoted literals with %s
    out: List[str] = []
    in_quote = False
    i = 0
    while i < len(s):
        ch = s[i]
        if ch == "'":
            out.append(ch)
            if in_quote and i + 1 < len(s) and s[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_quote = not in_quote
        elif ch == "?" and not in_quote:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


class _PgRow(dict):
    """Dict-like row that also supports integer indexing like sqlite3.Row."""

    def __init__(self, mapping: Dict[str, Any]):
        super().__init__(mapping)
        self._values = list(mapping.values())

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return super().__getitem__(key)


class _PgCursorWrapper:
    def __init__(self, cur: Any):
        self._cur = cur

    @property
    def lastrowid(self) -> Optional[int]:
        return getattr(self._cur, "lastrowid", None)

    @property
    def rowcount(self) -> int:
        return getattr(self._cur, "rowcount", -1)

    def fetchone(self) -> Any:
        row = self._cur.fetchone()
        return _PgRow(row) if isinstance(row, dict) else row

    def fetchall(self) -> List[Any]:
        return [_PgRow(r) if isinstance(r, dict) else r for r in self._cur.fetchall()]

    def __iter__(self):
        for r in self._cur:
            yield _PgRow(r) if isinstance(r, dict) else r


class _PgConnectionWrapper:
    """Provides a sqlite3.Connection-compatible interface over psycopg (Supabase Postgres)."""

    def __init__(self, pg_conn: Any):
        self._conn = pg_conn
        self.is_postgres = True

    def execute(self, sql: str, params: Any = ()) -> _PgCursorWrapper:
        pg_sql = _translate_sqlite_to_pg(sql)
        cur = self._conn.cursor()
        if params is None:
            cur.execute(pg_sql)
        else:
            cur.execute(pg_sql, tuple(params) if not isinstance(params, (tuple, list)) else params)
        return _PgCursorWrapper(cur)

    def executemany(self, sql: str, seq_of_params: Any) -> _PgCursorWrapper:
        pg_sql = _translate_sqlite_to_pg(sql)
        cur = self._conn.cursor()
        cur.executemany(pg_sql, seq_of_params)
        return _PgCursorWrapper(cur)

    def executescript(self, script: str) -> None:
        for stmt in script.split(";"):
            if stmt.strip():
                self.execute(stmt)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        if self._conn.closed:
            return
        try:
            self._conn.rollback()
        except Exception:
            try:
                self._conn.close()
            except Exception:
                pass
            return
        try:
            _PG_POOL.put_nowait(self._conn)
        except queue.Full:
            self._conn.close()


def get_database_backend_info() -> Dict[str, Any]:
    """Return honest database backend and spatial-index capability metadata."""
    is_supa = _is_supabase_configured()
    return {
        "configured_backend": DATABASE_BACKEND,
        "active_runtime_backend": _LAST_RUNTIME_BACKEND,
        "online_database": "supabase_postgres" if is_supa else "not_configured",
        "offline_database": "sqlite",
        "sqlite_path": os.path.basename(DB_PATH),
        "psycopg_installed": _PSYCOPG_AVAILABLE,
        "postgis_spatial_index_active": _LAST_RUNTIME_BACKEND == "supabase_postgres",
        "postgis_schema_file": "app/db/postgis_schema.sql",
        "note": (
            "Online database uses Supabase PostgreSQL when DATABASE_BACKEND=supabase and DATABASE_URL are set; "
            "offline fallback and mobile local cache use SQLite."
        ),
    }


def _normalize_pg_url(raw_url: str) -> str:
    """Ensure sslmode=require and percent-encode unescaped '@' in password."""
    url = raw_url.strip()
    if "://" in url and url.count("@") > 1:
        scheme, rest = url.split("://", 1)
        userinfo, hostpart = rest.rsplit("@", 1)
        if ":" in userinfo:
            user, pwd = userinfo.split(":", 1)
            pwd = pwd.replace("@", "%40")
            userinfo = f"{user}:{pwd}"
        url = f"{scheme}://{userinfo}@{hostpart}"
    if "sslmode=" not in url:
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}sslmode=require"
    return url


_PG_POOL: queue.LifoQueue = queue.LifoQueue(maxsize=8)


def get_db_connection() -> Any:
    global _LAST_RUNTIME_BACKEND
    if _is_supabase_configured() and _PSYCOPG_AVAILABLE:
        # Reuse an idle pooled Supabase connection when available
        while True:
            try:
                pooled = _PG_POOL.get_nowait()
            except queue.Empty:
                pooled = None
            if pooled is None:
                break
            try:
                if not pooled.closed:
                    pooled.rollback()
                    _LAST_RUNTIME_BACKEND = "supabase_postgres"
                    return _PgConnectionWrapper(pooled)
            except Exception:
                try:
                    pooled.close()
                except Exception:
                    pass

        db_url = _normalize_pg_url(DATABASE_URL)
        try:
            pg_conn = psycopg.connect(
                db_url,
                row_factory=dict_row,
                connect_timeout=5,
                prepare_threshold=None,
            )
            _LAST_RUNTIME_BACKEND = "supabase_postgres"
            return _PgConnectionWrapper(pg_conn)
        except Exception as exc:
            if not DATABASE_FALLBACK_SQLITE:
                raise
            logger.warning("Supabase connection failed (%s); falling back to offline SQLite (%s).", exc, DB_PATH)

    _LAST_RUNTIME_BACKEND = "sqlite"
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


_INITIALIZED_BACKENDS: set = set()


def init_db() -> None:
    """Initialize schema once per active backend (Supabase PostgreSQL online, SQLite offline)."""
    conn = get_db_connection()
    backend_key = "supabase_postgres" if getattr(conn, "is_postgres", False) else "sqlite"
    if backend_key in _INITIALIZED_BACKENDS:
        conn.close()
        return
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS susceptibility_analyses (
                id TEXT PRIMARY KEY,
                region_id TEXT,
                latitude REAL,
                longitude REAL,
                input_metadata TEXT NOT NULL,
                model_repository TEXT NOT NULL,
                model_revision TEXT NOT NULL,
                prediction_output TEXT NOT NULL,
                susceptibility_value REAL,
                susceptibility_class TEXT,
                confidence REAL,
                source_metadata TEXT NOT NULL,
                coverage_status TEXT NOT NULL,
                processing_time REAL NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS weather_observations (
                id TEXT PRIMARY KEY,
                location_id TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                precipitation REAL,
                temperature REAL,
                humidity REAL,
                wind_speed REAL,
                weather_code INTEGER,
                observation_time TEXT NOT NULL,
                source TEXT NOT NULL,
                created_at TEXT NOT NULL,
                UNIQUE(location_id, observation_time)
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS rainfall_analyses (
                id TEXT PRIMARY KEY,
                location_id TEXT NOT NULL,
                rainfall_1h REAL,
                rainfall_3h REAL,
                rainfall_6h REAL,
                rainfall_24h REAL,
                rainfall_72h REAL,
                rainfall_7d REAL,
                rainfall_15d REAL,
                rainfall_30d REAL,
                awi_value REAL,
                forecast_rainfall REAL,
                data_completeness REAL NOT NULL,
                calculated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS risk_assessments (
                id TEXT PRIMARY KEY,
                location_id TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                risk_score REAL,
                risk_category TEXT NOT NULL,
                factor_scores TEXT NOT NULL,
                factor_weights TEXT NOT NULL,
                missing_factors TEXT NOT NULL,
                explanation TEXT NOT NULL,
                assessment_time TEXT NOT NULL,
                data_sources TEXT NOT NULL,
                completeness_score REAL NOT NULL,
                raw_payload TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS gis_layers (
                layer_id TEXT PRIMARY KEY,
                layer_name TEXT NOT NULL,
                layer_type TEXT NOT NULL,
                source TEXT NOT NULL,
                description TEXT NOT NULL,
                crs TEXT NOT NULL,
                geographic_coverage TEXT NOT NULL,
                resolution TEXT,
                last_updated TEXT NOT NULL,
                availability_status TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                metadata_json TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS gis_features (
                feature_id TEXT PRIMARY KEY,
                layer_id TEXT NOT NULL,
                geometry_type TEXT NOT NULL,
                srid INTEGER NOT NULL DEFAULT 4326,
                min_lon REAL NOT NULL,
                min_lat REAL NOT NULL,
                max_lon REAL NOT NULL,
                max_lat REAL NOT NULL,
                geometry_json TEXT NOT NULL,
                properties_json TEXT NOT NULL,
                region_id TEXT,
                risk_category TEXT,
                feature_timestamp TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_gis_features_layer ON gis_features(layer_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_gis_features_bbox ON gis_features(min_lon, max_lon, min_lat, max_lat)")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS incidents (
                id TEXT PRIMARY KEY,
                reporter_type TEXT NOT NULL,
                status TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                description TEXT,
                region_id TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS emergency_resources (
                id TEXT PRIMARY KEY,
                resource_type TEXT NOT NULL,
                name TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                region_id TEXT,
                metadata_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS risk_explanations (
                assessment_id TEXT PRIMARY KEY,
                location_id TEXT NOT NULL,
                factor_contributions_json TEXT NOT NULL,
                increasing_factors_json TEXT NOT NULL,
                reducing_factors_json TEXT NOT NULL,
                unavailable_factors_json TEXT NOT NULL,
                explanation_text TEXT NOT NULL,
                data_reliability_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS agent_sessions (
                session_id TEXT PRIMARY KEY,
                user_role TEXT NOT NULL,
                user_id TEXT,
                location_context_json TEXT NOT NULL,
                messages_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS road_features (
                id TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                external_id TEXT NOT NULL,
                name TEXT,
                highway_type TEXT,
                geometry_type TEXT NOT NULL,
                srid INTEGER NOT NULL DEFAULT 4326,
                min_lon REAL NOT NULL,
                min_lat REAL NOT NULL,
                max_lon REAL NOT NULL,
                max_lat REAL NOT NULL,
                geometry_json TEXT NOT NULL,
                region_id TEXT,
                properties_json TEXT NOT NULL,
                imported_at TEXT NOT NULL,
                UNIQUE(source, external_id)
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_road_features_bbox ON road_features(min_lon, max_lon, min_lat, max_lat)")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS vulnerable_settlements (
                id TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                external_id TEXT NOT NULL,
                name TEXT NOT NULL,
                place_type TEXT,
                population INTEGER,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                srid INTEGER NOT NULL DEFAULT 4326,
                region_id TEXT,
                properties_json TEXT NOT NULL,
                imported_at TEXT NOT NULL,
                UNIQUE(source, external_id)
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_settlements_latlon ON vulnerable_settlements(latitude, longitude)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_risk_assessments_loc_time ON risk_assessments(location_id, assessment_time)")
        conn.commit()
        _INITIALIZED_BACKENDS.add(backend_key)
        if backend_key == "supabase_postgres":
            logger.info("Initialized Supabase PostgreSQL schema.")
        else:
            logger.info(f"Initialized offline SQLite database at {DB_PATH}")
    finally:
        conn.close()


def save_susceptibility_analysis(record: Dict[str, Any]) -> None:
    """Persist a Phase 2 susceptibility analysis record to SQLite."""
    init_db()
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT OR REPLACE INTO susceptibility_analyses (
                id, region_id, latitude, longitude, input_metadata,
                model_repository, model_revision, prediction_output,
                susceptibility_value, susceptibility_class, confidence,
                source_metadata, coverage_status, processing_time, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record.get("region_id"),
                record.get("latitude"),
                record.get("longitude"),
                json.dumps(record.get("input_metadata", {})),
                record["model_repository"],
                record["model_revision"],
                json.dumps(record.get("prediction_output", {})),
                record.get("susceptibility_value"),
                record.get("susceptibility_class"),
                record.get("confidence"),
                json.dumps(record.get("source_metadata", {})),
                record["coverage_status"],
                record["processing_time"],
                record["created_at"],
            ),
        )
        conn.commit()
    finally:
        conn.close()


def get_susceptibility_analysis_record(analysis_id: str) -> Optional[Dict[str, Any]]:
    """Retrieve a Phase 2 analysis record from SQLite by ID."""
    if not os.path.isfile(DB_PATH):
        return None
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT * FROM susceptibility_analyses WHERE id = ?",
            (analysis_id,),
        ).fetchone()
        if not row:
            return None
        return {
            "id": row["id"],
            "region_id": row["region_id"],
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "input_metadata": json.loads(row["input_metadata"]),
            "model_repository": row["model_repository"],
            "model_revision": row["model_revision"],
            "prediction_output": json.loads(row["prediction_output"]),
            "susceptibility_value": row["susceptibility_value"],
            "susceptibility_class": row["susceptibility_class"],
            "confidence": row["confidence"],
            "source_metadata": json.loads(row["source_metadata"]),
            "coverage_status": row["coverage_status"],
            "processing_time": row["processing_time"],
            "created_at": row["created_at"],
        }
    finally:
        conn.close()


def save_weather_observation(obs: Dict[str, Any]) -> None:
    """Persist a deduplicated weather observation to SQLite."""
    init_db()
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT OR IGNORE INTO weather_observations (
                id, location_id, latitude, longitude, precipitation,
                temperature, humidity, wind_speed, weather_code,
                observation_time, source, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                obs["id"],
                obs["location_id"],
                obs["latitude"],
                obs["longitude"],
                obs.get("precipitation"),
                obs.get("temperature"),
                obs.get("humidity"),
                obs.get("wind_speed"),
                obs.get("weather_code"),
                obs["observation_time"],
                obs["source"],
                obs["created_at"],
            ),
        )
        conn.commit()
    finally:
        conn.close()


def save_rainfall_analysis(record: Dict[str, Any]) -> None:
    """Persist a Phase 3 rainfall analysis record to SQLite."""
    init_db()
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT OR REPLACE INTO rainfall_analyses (
                id, location_id, rainfall_1h, rainfall_3h, rainfall_6h,
                rainfall_24h, rainfall_72h, rainfall_7d, rainfall_15d,
                rainfall_30d, awi_value, forecast_rainfall,
                data_completeness, calculated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record["location_id"],
                record.get("rainfall_1h"),
                record.get("rainfall_3h"),
                record.get("rainfall_6h"),
                record.get("rainfall_24h"),
                record.get("rainfall_72h"),
                record.get("rainfall_7d"),
                record.get("rainfall_15d"),
                record.get("rainfall_30d"),
                record.get("awi_value"),
                record.get("forecast_rainfall"),
                record["data_completeness"],
                record["calculated_at"],
            ),
        )
        conn.commit()
    finally:
        conn.close()


def save_risk_assessment(record: Dict[str, Any]) -> None:
    """Persist a Phase 3 dynamic risk assessment to SQLite."""
    init_db()
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT OR REPLACE INTO risk_assessments (
                id, location_id, latitude, longitude, risk_score,
                risk_category, factor_scores, factor_weights, missing_factors,
                explanation, assessment_time, data_sources, completeness_score,
                raw_payload
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record["location_id"],
                record["latitude"],
                record["longitude"],
                record.get("risk_score"),
                record["risk_category"],
                json.dumps(record.get("factor_scores", {})),
                json.dumps(record.get("factor_weights", {})),
                json.dumps(record.get("missing_factors", [])),
                record["explanation"],
                record["assessment_time"],
                json.dumps(record.get("data_sources", [])),
                record["completeness_score"],
                json.dumps(record.get("raw_payload", {})),
            ),
        )
        conn.commit()
    finally:
        conn.close()


def get_latest_risk_by_location(location_id: str) -> Optional[Dict[str, Any]]:
    """Retrieve the latest risk assessment for a location_id."""
    if not os.path.isfile(DB_PATH):
        return None
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT raw_payload FROM risk_assessments WHERE location_id = ? ORDER BY assessment_time DESC LIMIT 1",
            (location_id,),
        ).fetchone()
        return json.loads(row["raw_payload"]) if row else None
    finally:
        conn.close()


def get_risk_by_assessment_id(assessment_id: str) -> Optional[Dict[str, Any]]:
    """Retrieve a specific risk assessment by assessment_id."""
    if not os.path.isfile(DB_PATH):
        return None
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT raw_payload FROM risk_assessments WHERE id = ?",
            (assessment_id,),
        ).fetchone()
        return json.loads(row["raw_payload"]) if row else None
    finally:
        conn.close()


def get_risk_history_by_id_or_location(identifier: str, limit: int = 50) -> List[Dict[str, Any]]:
    """
    Retrieve assessment history. If identifier matches an assessment_id, looks up its location_id
    and returns all historical assessments for that location. Otherwise queries by location_id directly.
    """
    if not os.path.isfile(DB_PATH):
        return []
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT location_id FROM risk_assessments WHERE id = ?",
            (identifier,),
        ).fetchone()
        loc_id = row["location_id"] if row else identifier
        rows = conn.execute(
            "SELECT raw_payload FROM risk_assessments WHERE location_id = ? ORDER BY assessment_time DESC LIMIT ?",
            (loc_id, limit),
        ).fetchall()
        return [json.loads(r["raw_payload"]) for r in rows]
    finally:
        conn.close()


def get_risk_hotspots(limit: int = 50) -> List[Dict[str, Any]]:
    """Retrieve latest assessments per location where risk_category is HIGH or CRITICAL."""
    if not os.path.isfile(DB_PATH):
        return []
    conn = get_db_connection()
    try:
        rows = conn.execute(
            """
            SELECT raw_payload FROM risk_assessments r1
            WHERE risk_category IN ('HIGH', 'CRITICAL')
              AND assessment_time = (
                  SELECT MAX(r2.assessment_time) FROM risk_assessments r2
                  WHERE r2.location_id = r1.location_id
              )
            ORDER BY risk_score DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        return [json.loads(r["raw_payload"]) for r in rows]
    finally:
        conn.close()


def save_risk_explanation(record: Dict[str, Any]) -> None:
    """Persist structured Phase 5 XAI explanation for an assessment."""
    init_db()
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT OR REPLACE INTO risk_explanations (
                assessment_id, location_id, factor_contributions_json,
                increasing_factors_json, reducing_factors_json,
                unavailable_factors_json, explanation_text,
                data_reliability_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["assessment_id"],
                record["location_id"],
                json.dumps(record["factor_contributions"]),
                json.dumps(record["increasing_factors"]),
                json.dumps(record["reducing_factors"]),
                json.dumps(record["unavailable_factors"]),
                record["explanation_text"],
                json.dumps(record["data_reliability"]),
                record["created_at"],
            ),
        )
        conn.commit()
    finally:
        conn.close()


def get_risk_assessments_chronological(
    location_id: str,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    limit: int = 200,
) -> List[Dict[str, Any]]:
    """Retrieve stored risk assessments for a location in chronological (ASC) order."""
    if not os.path.isfile(DB_PATH):
        return []
    conn = get_db_connection()
    try:
        # Support passing either location_id or an assessment_id
        row = conn.execute(
            "SELECT location_id FROM risk_assessments WHERE id = ?",
            (location_id,),
        ).fetchone()
        loc_id = row["location_id"] if row else location_id

        clauses = ["location_id = ?"]
        params: List[Any] = [loc_id]
        if start_date:
            clauses.append("assessment_time >= ?")
            params.append(start_date)
        if end_date:
            clauses.append("assessment_time <= ?")
            params.append(end_date)
        params.append(limit)

        sql = (
            f"SELECT raw_payload FROM risk_assessments WHERE {' AND '.join(clauses)} "
            "ORDER BY assessment_time ASC LIMIT ?"
        )
        rows = conn.execute(sql, tuple(params)).fetchall()
        return [json.loads(r["raw_payload"]) for r in rows]
    finally:
        conn.close()


def create_agent_session(session: Dict[str, Any]) -> None:
    """Create a new Phase 6 agent conversation session."""
    init_db()
    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT INTO agent_sessions (
                session_id, user_role, user_id, location_context_json,
                messages_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                session["session_id"],
                session["user_role"],
                session.get("user_id"),
                json.dumps(session.get("location_context", {})),
                json.dumps(session.get("messages", [])),
                session["created_at"],
                session["updated_at"],
            ),
        )
        conn.commit()
    finally:
        conn.close()


def get_agent_session(session_id: str) -> Optional[Dict[str, Any]]:
    """Retrieve a Phase 6 agent session by ID."""
    if not os.path.isfile(DB_PATH):
        return None
    conn = get_db_connection()
    try:
        row = conn.execute(
            "SELECT * FROM agent_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if not row:
            return None
        return {
            "session_id": row["session_id"],
            "user_role": row["user_role"],
            "user_id": row["user_id"],
            "location_context": json.loads(row["location_context_json"]),
            "messages": json.loads(row["messages_json"]),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
    finally:
        conn.close()


def update_agent_session(
    session_id: str,
    location_context: Dict[str, Any],
    messages: List[Dict[str, Any]],
    updated_at: str,
) -> None:
    """Update conversation history and location context for an existing session."""
    conn = get_db_connection()
    try:
        conn.execute(
            """
            UPDATE agent_sessions
            SET location_context_json = ?, messages_json = ?, updated_at = ?
            WHERE session_id = ?
            """,
            (json.dumps(location_context), json.dumps(messages), updated_at, session_id),
        )
        conn.commit()
    finally:
        conn.close()


def ensure_phase7_resource_schema() -> None:
    """Safely migrate emergency_resources and create resource_history in SQLite."""
    init_db()
    conn = get_db_connection()
    try:
        existing_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(emergency_resources)").fetchall()
        }
        new_cols = {
            "resource_name": "TEXT",
            "description": "TEXT",
            "address": "TEXT",
            "state": "TEXT",
            "district": "TEXT",
            "contact_number": "TEXT",
            "is_public_contact": "INTEGER DEFAULT 0",
            "capacity": "INTEGER",
            "current_occupancy": "INTEGER",
            "availability_status": "TEXT DEFAULT 'UNKNOWN'",
            "operational_status": "TEXT DEFAULT 'UNKNOWN'",
            "verification_status": "TEXT DEFAULT 'PENDING'",
            "source": "TEXT DEFAULT 'Manual Registration'",
            "last_verified_at": "TEXT",
            "updated_at": "TEXT",
        }
        for col_name, col_def in new_cols.items():
            if col_name not in existing_cols:
                conn.execute(f"ALTER TABLE emergency_resources ADD COLUMN {col_name} {col_def}")

        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_emergency_resources_coords ON emergency_resources(latitude, longitude)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_emergency_resources_status ON emergency_resources(verification_status, operational_status)"
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS resource_history (
                history_id TEXT PRIMARY KEY,
                resource_id TEXT NOT NULL,
                action TEXT NOT NULL,
                actor_role TEXT NOT NULL,
                actor_id TEXT,
                previous_state_json TEXT,
                new_state_json TEXT NOT NULL,
                notes TEXT,
                timestamp TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_resource_history_rid ON resource_history(resource_id)"
        )
        conn.commit()
    finally:
        conn.close()


_PHASE8_INIT_BACKENDS: set = set()
_PHASE9_INIT_BACKENDS: set = set()


def ensure_phase8_schema() -> None:
    """Safely create users, field_inspections, audit_logs, and extend incidents table."""
    init_db()
    conn = get_db_connection()
    backend_key = "supabase_postgres" if getattr(conn, "is_postgres", False) else "sqlite"
    if backend_key in _PHASE8_INIT_BACKENDS:
        conn.close()
        return
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                user_id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                full_name TEXT NOT NULL,
                phone TEXT,
                role TEXT NOT NULL DEFAULT 'CITIZEN',
                assigned_state TEXT,
                assigned_district TEXT,
                officer_code TEXT,
                phone_hmac TEXT,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            )
            """
        )
        existing_user_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        if "officer_code" not in existing_user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN officer_code TEXT")
        if "phone_hmac" not in existing_user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN phone_hmac TEXT")

        existing_inc_cols = {
            row["name"] for row in conn.execute("PRAGMA table_info(incidents)").fetchall()
        }
        inc_new_cols = {
            "reporter_user_id": "TEXT",
            "incident_category": "TEXT DEFAULT 'LANDSLIDE'",
            "location_name": "TEXT",
            "state": "TEXT",
            "district": "TEXT",
            "photo_path": "TEXT",
            "incident_time": "TEXT",
            "contact_info": "TEXT",
            "assigned_officer_id": "TEXT",
            "verification_notes": "TEXT",
            "verified_by": "TEXT",
            "verified_at": "TEXT",
            "updated_at": "TEXT",
        }
        for col_name, col_def in inc_new_cols.items():
            if col_name not in existing_inc_cols:
                conn.execute(f"ALTER TABLE incidents ADD COLUMN {col_name} {col_def}")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS field_inspections (
                inspection_id TEXT PRIMARY KEY,
                officer_id TEXT NOT NULL,
                location_id TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                location_name TEXT,
                state TEXT,
                district TEXT,
                status TEXT NOT NULL DEFAULT 'NOT_STARTED',
                observations TEXT,
                inspection_notes TEXT,
                photo_path TEXT,
                follow_up_required INTEGER NOT NULL DEFAULT 0,
                risk_score_snapshot REAL,
                risk_category_snapshot TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS audit_logs (
                log_id TEXT PRIMARY KEY,
                actor_user_id TEXT NOT NULL,
                actor_role TEXT NOT NULL,
                action TEXT NOT NULL,
                target_type TEXT NOT NULL,
                target_id TEXT NOT NULL,
                details_json TEXT NOT NULL,
                timestamp TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS situation_reports (
                report_id TEXT PRIMARY KEY,
                generated_by TEXT NOT NULL,
                actor_role TEXT NOT NULL,
                region_id TEXT,
                state TEXT,
                district TEXT,
                report_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()
        _PHASE8_INIT_BACKENDS.add(backend_key)
    finally:
        conn.close()


def ensure_phase9_schema() -> None:
    """Create Phase 9 alerts, notifications, devices, preferences, and deliveries tables."""
    ensure_phase8_schema()
    conn = get_db_connection()
    backend_key = "supabase_postgres" if getattr(conn, "is_postgres", False) else "sqlite"
    if backend_key in _PHASE9_INIT_BACKENDS:
        conn.close()
        return
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS alerts (
                alert_id TEXT PRIMARY KEY,
                alert_type TEXT NOT NULL,
                severity TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                location_id TEXT,
                location_name TEXT,
                latitude REAL,
                longitude REAL,
                state TEXT,
                district TEXT,
                assessment_id TEXT,
                supporting_evidence_json TEXT NOT NULL,
                source TEXT NOT NULL,
                approval_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
                approving_authority TEXT,
                admin_notes TEXT,
                is_official_public_warning INTEGER NOT NULL DEFAULT 0,
                expiry_at TEXT,
                published_at TEXT,
                dedup_key TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(approval_status, state)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_alerts_dedup ON alerts(dedup_key)")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS notifications (
                notification_id TEXT PRIMARY KEY,
                alert_id TEXT NOT NULL,
                recipient_user_id TEXT NOT NULL,
                recipient_role TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                severity TEXT NOT NULL,
                is_read INTEGER NOT NULL DEFAULT 0,
                read_at TEXT,
                is_acknowledged INTEGER NOT NULL DEFAULT 0,
                acknowledged_at TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(recipient_user_id, is_read)")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS notification_devices (
                device_id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                fcm_token TEXT NOT NULL,
                platform TEXT NOT NULL DEFAULT 'android',
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                UNIQUE(user_id, fcm_token)
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS notification_preferences (
                user_id TEXT PRIMARY KEY,
                email_enabled INTEGER NOT NULL DEFAULT 1,
                push_enabled INTEGER NOT NULL DEFAULT 1,
                sms_enabled INTEGER NOT NULL DEFAULT 0,
                preferred_language TEXT NOT NULL DEFAULT 'en',
                preferred_state TEXT,
                preferred_district TEXT,
                latitude REAL,
                longitude REAL,
                updated_at TEXT NOT NULL
            )
            """
        )
        pref_cols = {r[1] for r in conn.execute("PRAGMA table_info(notification_preferences)").fetchall()}
        if "sms_enabled" not in pref_cols:
            conn.execute("ALTER TABLE notification_preferences ADD COLUMN sms_enabled INTEGER NOT NULL DEFAULT 0")
        if "preferred_language" not in pref_cols:
            conn.execute("ALTER TABLE notification_preferences ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'en'")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS notification_deliveries (
                delivery_id TEXT PRIMARY KEY,
                notification_id TEXT,
                alert_id TEXT NOT NULL,
                recipient_user_id TEXT NOT NULL,
                channel TEXT NOT NULL,
                provider_message_id TEXT,
                delivery_status TEXT NOT NULL,
                provider_response TEXT,
                attempt_count INTEGER NOT NULL DEFAULT 1,
                error_message TEXT,
                sent_at TEXT,
                delivered_at TEXT
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_deliveries_alert ON notification_deliveries(alert_id, channel)")
        conn.commit()
        _PHASE9_INIT_BACKENDS.add(backend_key)
    finally:
        conn.close()


_ASSISTANT_INIT_BACKENDS: set = set()


def ensure_assistant_schema() -> None:
    """Create versioned Citizen Emergency Knowledge Pack and de-identified feedback tables."""
    ensure_phase8_schema()
    conn = get_db_connection()
    backend_key = "supabase_postgres" if getattr(conn, "is_postgres", False) else "sqlite"
    if backend_key in _ASSISTANT_INIT_BACKENDS:
        conn.close()
        return
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS assistant_knowledge_entries (
                entry_id TEXT PRIMARY KEY,
                version TEXT NOT NULL,
                language TEXT NOT NULL,
                intent TEXT NOT NULL,
                title TEXT NOT NULL,
                steps_json TEXT NOT NULL,
                source TEXT NOT NULL,
                reviewed_by TEXT NOT NULL,
                review_date TEXT NOT NULL,
                is_approved INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS assistant_feedback (
                feedback_id TEXT PRIMARY KEY,
                rating TEXT NOT NULL,
                issue_type TEXT,
                language TEXT NOT NULL,
                intent TEXT,
                sanitized_query TEXT,
                notes TEXT,
                offline_mode INTEGER NOT NULL DEFAULT 0,
                review_status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
                reviewed_by TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_assistant_kp_lang_intent ON assistant_knowledge_entries(language, intent)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_assistant_fb_status ON assistant_feedback(review_status, created_at)"
        )
        conn.commit()
        _ASSISTANT_INIT_BACKENDS.add(backend_key)
    finally:
        conn.close()
