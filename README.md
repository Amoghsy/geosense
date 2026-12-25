# GeoSense — AI-Powered Landslide Risk Assessment, Prediction & Management System

**GeoSense** is a full-stack, offline-capable geospatial AI platform designed for landslide detection, susceptibility mapping, dynamic weather-integrated risk assessment, explainable decision support, and emergency response coordination—with a primary focus on **North Eastern India** (Meghalaya, Sikkim, Assam, Arunachal Pradesh, Manipur, Mizoram, Nagaland, and Tripura).

---

## Table of Contents

1. [System Architecture](#1-system-architecture)
2. [Tech Stack, Frameworks & Libraries](#2-tech-stack-frameworks--libraries)
3. [AI & Machine Learning Models](#3-ai--machine-learning-models)
4. [Platform Features (Phases 1–10)](#4-platform-features-phases-110)
5. [Offline-First & Multilingual Voice Architecture](#5-offline-first--multilingual-voice-architecture)
6. [Security & AES-256-GCM Encryption](#6-security--aes-256-gcm-encryption)
7. [Repository Structure](#7-repository-structure)
8. [Getting Started & Running Locally](#8-getting-started--running-locally)
9. [API & Web Dashboards Reference](#9-api--web-dashboards-reference)
10. [Testing, Evaluation & Known Limitations](#10-testing-evaluation--known-limitations)

---

## 1. System Architecture

GeoSense connects three client/service tiers around a unified FastAPI + Geospatial/ML backend:

```mermaid
flowchart TB
    subgraph Clients["Client Applications"]
        M["Mobile App (Expo / React Native)\nCitizen & Field Officer Portals\nSQLite Offline Cache + Voice AI"]
        D["Desktop App (Java 17 / JavaFX 21)\nSDMA Authority Command Console"]
        W["Built-in Web Dashboards\n/ui, /gis-ui, /xai-ui, /agent-ui, /resources-ui"]
    end

    subgraph Backend["FastAPI Backend (backend/app)"]
        API["REST API Routers\nAuth, Satellite, Susceptibility, Risk,\nGIS, Agent, Resources, Alerts, Assistant"]
        ML["AI / ML Engines\nPrithvi ViT (Phase 1)\nMultimodal ResNet50+TerrainCNN (Phase 2)\n6-Factor Risk & XAI (Phase 3 & 5)"]
        AG["AI Decision-Support Agent\nGoogle ADK + Deterministic Tool Router\n14 Grounded Backend Tools"]
        SEC["Security Layer\nJWT RBAC + AES-256-GCM Field Encryption"]
    end

    subgraph Data["Storage & External Providers"]
        DB[("SQLite (geosense.db) / PostGIS\nGIS Layers, Users, Incidents, Alerts")]
        STAC["Microsoft Planetary Computer\nSentinel-2 L2A STAC Imagery"]
        OM["Open-Meteo API\nCurrent, 32d Archive & 72h Forecast"]
        OSM["OpenStreetMap Overpass & Tiles\nRoads, Settlements & Facilities"]
        FCM["Firebase Cloud Messaging / SMTP / Twilio\nPush, Email & Optional SMS"]
    end

    M <-->|"HTTPS / JSON + Offline Sync Queue"| API
    D <-->|"HTTPS / JSON"| API
    W <--> API
    API --> ML
    API --> AG
    API --> SEC
    SEC --> DB
    ML --> STAC
    ML --> OM
    API --> OSM
    API --> FCM
```

---

## 2. Tech Stack, Frameworks & Libraries

### Backend (`backend/`)
- **Web Framework & Server:** Python 3.11/3.12, `FastAPI >= 0.110.0`, `Uvicorn >= 0.28.0`, `Pydantic >= 2.0.0`, `pydantic-settings`, `python-multipart`, `python-dotenv`
- **Deep Learning & Computer Vision:** `PyTorch >= 2.0.0`, `torchvision >= 0.15.0`, `terratorch >= 1.2.0`, `huggingface_hub >= 0.20.0`, `opencv-python-headless >= 4.8.0`, `Pillow >= 10.0.0`, `NumPy >= 1.24.0`
- **Geospatial & GIS:** `rasterio >= 1.3.0`, `shapely`, `pyproj` (EPSG:4326 reprojection, GeoTIFF mask-to-polygon extraction, Haversine & spatial intersections)
- **AI Agent:** `google-adk` (Google Agent Development Kit) with Gemini integration + deterministic tool-router fallback
- **Database & Storage:** SQLite (`geosense.db`) for local development; PostgreSQL + PostGIS (`psycopg[binary] >= 3.1.0`, `SRID 4326`, `GIST` indexes) for production
- **Security & Notifications:** `PyJWT >= 2.8.0`, `cryptography` (AES-256-GCM & HMAC-SHA256), `firebase-admin >= 6.5.0` (FCM), `httpx >= 0.27.0`, `smtplib`
- **Testing & Evaluation:** `pytest >= 8.0.0`, `matplotlib` (evaluation plots)

### Mobile App (`mobileapp/GeoSense/`)
- **Framework:** React Native `0.88.1`, React `19.3.0`, Expo SDK `~58.0.25`, `expo-router ~58.0.31`, TypeScript `~6.0.3`
- **UI & Graphics:** `react-native-svg ^15.16.1`, `@expo/vector-icons`, `lucide-react-native`, `react-native-reanimated 4.7.1`, `react-native-gesture-handler ~3.3.0`, `react-native-screens`, `react-native-safe-area-context`, `expo-image`, `expo-glass-effect`
- **Offline Storage & Networking:** `expo-sqlite` (`geosense_offline.db`), `@react-native-async-storage/async-storage`, `expo-secure-store`, `expo-file-system`, `expo-network`
- **Location, Media & Notifications:** `expo-location`, `expo-image-picker`, `expo-notifications`, `firebase ^13.5.0`
- **Offline Voice & On-Device LLM:**
  - `expo-speech` (offline/on-device Text-to-Speech)
  - `expo-speech-recognition` (Speech-to-Text with Android on-device `requiresOnDeviceRecognition`)
  - `llama.rn ^0.13.1` (optional on-device GGUF Qwen2.5 inference)

### Authority Desktop App (`desktopapp/`)
- **Language & Build:** Java 17, Apache Maven (`pom.xml`)
- **UI Framework:** JavaFX 21 (`javafx-controls`, `javafx-graphics`, `javafx-base`, `javafx-maven-plugin`)
- **Entry Point:** `com.geosense.authority.GeoSenseAuthorityApp`

---

## 3. AI & Machine Learning Models

### 1. Phase 1 — Satellite Landslide Segmentation (`srivassid/prithvi-landslide`)
- **Base Architecture:** IBM/NASA **Prithvi-EO-2.0-300M-TL** (`PrithviViT`, patch size `1×16×16`, embed dim `1024`, 24 transformer blocks) + **UperNetDecoder** (PPM + FPN) via `TerraTorch` `EncoderDecoderFactory`
- **Task:** Binary pixel-level semantic segmentation (`0`: Background, `1`: Landslide)
- **Input:** 6-band multispectral GeoTIFF (`.tif`/`.tiff`) or HDF5 (`.h5`, including 14-band Landslide4Sense auto-extraction):
  `BLUE (B02)`, `GREEN (B03)`, `RED (B04)`, `NIR_BROAD (B08)`, `SWIR_1 (B11)`, `SWIR_2 (B12)`
- **Preprocessing & Inference:** Sentinel-2 L2A `uint16` DN (`0` = NoData → `NaN`) scaled by `1/10000`, z-score normalized per band, processed via `224×224` single-patch or **2D Hann-windowed tiled inference**.
- **Automated Scene Retrieval:** Searches **Microsoft Planetary Computer** (`sentinel-2-l2a` STAC catalog), crops to the user's AOI (`1.0–10.0 km`), and outputs georeferenced masks, PNG overlays, and WGS84 bounds.

### 2. Phase 2 — Multimodal Landslide Susceptibility (`vinukatashidu/landslide-detection-multimodal`)
- **Architecture:** Late-Fusion `MultimodalLandslideModel`:
  - **Visual Branch:** Pretrained `ResNet50` on `[B4, B3, B2]` (ImageNet normalized) → `2048-d`
  - **Physical Branch:** Custom 4-layer `TerrainCNN` on `[B8 (NIR), DEM, Slope]` (`[0, 1]` normalized via `5000`, `3000m`, `90°`) → `256-d`
  - **Fusion Head:** MLP (`2304 → 512 → 1`) + `sigmoid` (threshold `0.291`)
- **Input:** 6-band GeoTIFF (`.tif`) or 6-channel `.npy` (`[Red, Green, Blue, NIR, DEM, Slope]`). Strictly rejects 3-band consumer RGB images.
- **Metrics (Model Card):** ROC-AUC `0.7371`, F1 `0.7100`, Recall `91%`, Specificity `46%`.

### 3. Phase 3 — Weather-Integrated 6-Factor Dynamic Risk Engine
- Fuses **Open-Meteo** live/forecast/32-day archive rainfall, **Antecedent Wetness Index (AWI)** (`AWI(t) = P(t) + 0.85 * AWI(t-1)`), topsoil moisture (`0–1cm`, `1–3cm`), terrain, Phase 2 susceptibility, and Phase 1 satellite detections into a **0–100 Heuristic Risk Index**:
  - `baseline_susceptibility` (`0.30`)
  - `observed_rainfall` (`0.30`)
  - `terrain` (`0.15`)
  - `forecast_rainfall` (`0.10`)
  - `satellite_detection` (`0.10`)
  - `soil_moisture` (`0.05`)
- **Missing-Factor Safeguard:** Unavailable factors are never zero-filled; remaining weights are dynamically normalized to `1.0` with `data_completeness` and `missing_factors` reported explicitly.
- **Categories:** `0–24 LOW`, `25–49 MODERATE`, `50–74 HIGH`, `75–100 CRITICAL`, or `INSUFFICIENT_DATA`.

### 4. Phase 6 — Grounded AI Decision-Support Agent
- **Engine:** `google.adk.agents.Agent` (when `GEMINI_API_KEY` / `GOOGLE_API_KEY` is configured and `GEOSENSE_ENABLE_LIVE_ADK=true`) with automatic fallback to a **deterministic grounded tool-router**.
- **Tools:** 14 backend tools querying Phases 1–5 & Phase 7 services (`app/agent/tools.py`).
- **Guardrails:** Blocks prompt injection, enforces JWT role-based access (`citizen`, `field_officer`, `authority`), and prohibits autonomous evacuations, rescue dispatch, or alert publication without human approval.

---

## 4. Platform Features (Phases 1–10)

| Phase | Module | Key Capabilities |
|:---:|:---|:---|
| **1** | **Satellite Detection & STAC** | Upload 6/14-band GeoTIFF/HDF5 or fetch live Sentinel-2 L2A scenes from Planetary Computer; georeferenced masks & overlays. |
| **2** | **Multimodal Susceptibility** | Pre-event terrain + optical susceptibility scoring across all 8 NE India states, persisted in DB with GeoJSON export. |
| **3** | **Dynamic Risk & Weather** | Open-Meteo 1h–30d rainfall windows, AWI proxy, 72h forecast, soil moisture, and 6-factor heuristic risk scoring. |
| **4** | **Unified GIS & Mapping** | 10-layer GeoJSON catalog, `bbox`/date/category filtering, geoBoundaries NE India ADM1 states, OSM Overpass roads & settlements. |
| **5** | **Explainable AI (XAI) & Trends** | Per-factor raw/normalized contribution breakdown (`formula_version`), historical trend tracking, and compatibility-checked comparisons. |
| **6** | **AI Decision-Support Agent** | Role-gated conversational orchestrator with session memory, situation reports, and zero fabricated telemetry. |
| **7** | **Emergency Resources** | Role-gated hospitals, shelters, rescue teams, fire/police stations; OSM import, verification workflow, exposure & response priority. |
| **8** | **Mobile App (Citizen & Officer)** | Dual-portal Expo app: live risk dashboard, interactive tile map, incident reporting, field verification, configurable backend URL modal. |
| **9** | **Alerts & Notifications** | Strict human-in-the-loop lifecycle (`PENDING_REVIEW → APPROVED → PUBLISHED`), multilingual templates, FCM push, SMTP email, optional Twilio SMS. |
| **10** | **Evaluation & CI** | Reproducible benchmark suite (`backend/evaluation/run_all.py`) and GitHub Actions CI (`.github/workflows/ci.yml`). |

---

## 5. Offline-First & Multilingual Voice Architecture

Designed for mountainous and disaster-affected regions with intermittent connectivity:

### Offline Data & Sync (`mobileapp/GeoSense/src/services/`)
- **SQLite Persistence (`offlineStorage.ts`):** `geosense_offline.db` stores `location_cache` (up to 20 locations with risk, weather, rainfall, detections, alerts, resources), `offline_map_packs`, `offline_queue`, `assistant_messages`, and `assistant_feedback_queue`.
- **Stale-While-Revalidate (`refreshService.ts`):** Renders cached location bundles immediately and syncs in the background with exponential backoff when online.
- **Offline Incident Queue (`offlineQueue.ts`):** Citizen and Field Officer incident reports (including photos) queue locally when offline and auto-sync when connectivity returns.
- **Offline Map Packs (`offlineMapService.ts`):** Downloads OpenStreetMap raster tiles and GIS bundles for offline field navigation.

### Hybrid Citizen Emergency Chatbot (`CitizenAssistantScreen.tsx`)
- **Realistic Chat UI (`ChatbotGraphics.tsx`):** Custom vector bot mascot avatar, animated radar-pulse hero graphic, bouncing-dot typing indicator, risk gauge bars, timestamps, and delivery checkmarks.
- **3-Layer Hybrid Engine:**
  1. **Online:** Connects to `POST /agent/sessions` & `POST /agent/chat` and syncs reviewed knowledge updates (`GET /assistant/knowledge-pack`).
  2. **Offline Deterministic Knowledge Pack (`emergencyKnowledgePack.ts` & `citizenAssistantEngine.ts`):** NDMA/SDMA-aligned life-safety guidance (active landslides, trapped/injured survival, evacuation, shelters, helplines) + cached SQLite risk/resource data.
  3. **Optional On-Device LLM (`localLlmService.ts`):** Supports downloading Qwen2.5-0.5B (~400 MB) or Qwen2.5-1.5B (~1.0 GB) GGUF models for local `llama.rn` inference.

### Offline Multilingual Voice AI (`voiceService.ts`)
- **10 Supported Languages:** English (`en`), Hindi (`hi`), Kannada (`kn`), Assamese (`as`), Khasi (`kha`), Garo (`grt`), Manipuri (`mni`), Mizo (`lus`), Nepali (`ne`), and Bengali (`bn`).
- **Voice Input (STT):** `expo-speech-recognition` with live interim transcripts, `requiresOnDeviceRecognition` + `EXTRA_PREFER_OFFLINE` when offline, and one-tap Android offline speech pack download prompts.
- **Voice Output (TTS):** `expo-speech` using on-device installed voices, with a header **Voice / Muted** auto-speak toggle and per-message **Listen / Stop** buttons.

---

## 6. Security & AES-256-GCM Encryption

- **Authentication & RBAC:** JWT Bearer tokens (`PyJWT`) with role-gated endpoints for `CITIZEN`, `FIELD_OFFICER`, `AUTHORITY`, and `ADMIN`.
- **Application-Level Field Encryption (`backend/app/utils/encryption.py`):**
  - Uses **AES-256-GCM** with a 12-byte random nonce per write, 16-byte authentication tag, and versioned format `enc:<version>:<base64url>`.
  - **AAD Binding:** Cryptographically binds every ciphertext to `<table>:<record_id>:<field>` to prevent row/column swapping.
  - **Encrypted Fields:** `users` (`full_name`, `phone` + `phone_hmac` HMAC-SHA256 for login lookup), `incidents` (`description`, `contact_info`), `field_inspections` (`observations`, `inspection_notes`), `emergency_resources` (`contact_number`).
  - **Key Rotation & Migration:** Supports `GEOSENSE_AES_PREVIOUS_KEYS` and idempotent migration via `python scripts/migrate_encrypt_existing_data.py`.

---

## 7. Repository Structure

```text
geosense/
├── README.md                         # Unified project documentation (this file)
├── .github/workflows/ci.yml          # GitHub Actions CI (backend pytest + mobile tsc)
├── docs/
│   ├── AES_ENCRYPTION.md             # Encryption spec, key rotation & migration guide
│   └── CITIZEN_EMERGENCY_CHATBOT.md  # Citizen assistant architecture & privacy notes
├── backend/
│   ├── app/
│   │   ├── main.py                   # FastAPI entrypoint & static UI routes
│   │   ├── api/                      # Route modules (satellite, susceptibility, risk, gis, agent, resources, auth, role, alert, assistant)
│   │   ├── agent/                    # Google ADK orchestrator & 14 grounded tools
│   │   ├── data/                     # NE India ADM1 GeoJSON boundaries
│   │   ├── db/                       # SQLite/PostGIS schema, seed data & encryption hooks
│   │   ├── gis/                      # Spatial utilities & OSM Overpass importer
│   │   ├── ml/                       # Prithvi ViT & Multimodal model managers
│   │   ├── schemas/                  # Pydantic request/response schemas
│   │   ├── services/                 # Weather, risk fusion, XAI, alerts, FCM, SMTP, SMS
│   │   ├── static/                   # Built-in HTML testing dashboards
│   │   └── utils/                    # AES-256-GCM encryption & validators
│   ├── evaluation/                   # Phase 10 benchmark scripts, report & plots
│   ├── model_weights/                # Cached Prithvi & Multimodal checkpoints
│   ├── scripts/                      # Data migration scripts
│   ├── tests/                        # Pytest test suites
│   ├── requirements.txt
│   └── .env.example
├── mobileapp/GeoSense/
│   ├── app.json                      # Expo config & native plugins
│   ├── package.json
│   ├── android/                      # Native Android Gradle project
│   └── src/
│       ├── app/                      # Expo Router entrypoints
│       ├── components/               # Reusable UI (ChatbotGraphics, BackendUrlModal, TileMapView, etc.)
│       ├── context/                  # Global AppContext (auth, location, offline sync)
│       ├── screens/                  # Auth, Citizen & Field Officer screens
│       └── services/                 # API client, SQLite cache, offline queue, voice, local LLM, i18n
└── desktopapp/
    ├── pom.xml                       # Maven + JavaFX 21 configuration
    ├── run.ps1                       # Windows compile & launch script
    └── src/main/java/com/geosense/authority/
        └── GeoSenseAuthorityApp.java # JavaFX Authority Console
```

---

## 8. Getting Started & Running Locally

### 1. Start the Backend Server (`backend/`)
1. Copy `backend/.env.example` to `backend/.env` and configure keys (including `GEOSENSE_AES_KEY`).
2. Install Python dependencies and start Uvicorn:
   ```powershell
   cd backend
   pip install -r requirements.txt
   python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
   ```
   - Health check: `http://localhost:8000/health`
   - Swagger API docs: `http://localhost:8000/docs`

### 2. Run the Mobile App (`mobileapp/GeoSense/`)
1. Install Node dependencies:
   ```powershell
   cd mobileapp\GeoSense
   npm install
   ```
2. Build & run on Android emulator or USB-connected device (required for native modules like `expo-sqlite`, `llama.rn`, `expo-speech-recognition`):
   ```powershell
   npx expo run:android
   ```
3. To build a release APK directly:
   ```powershell
   cd android
   .\gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
   ```
4. **Backend URL Configuration:** Tap the **Settings gear icon** in the top-right corner of the Login screen (or **Profile → Backend Server URL**) to enter your PC's LAN IP (`http://192.168.x.x:8000`), test `/health`, or reset to the default URL (`http://10.0.2.2:8000` on emulator).

### 3. Run the Authority Desktop App (`desktopapp/`)
```powershell
cd desktopapp
mvn javafx:run
# Or on Windows using the helper script:
.\run.ps1
```

---

## 9. API & Web Dashboards Reference

### Built-in Backend Web UIs
- **Satellite Detection UI:** `http://localhost:8000/` or `http://localhost:8000/ui`
- **Multimodal Susceptibility UI:** `http://localhost:8000/susceptibility-ui`
- **Dynamic Risk UI:** `http://localhost:8000/risk-ui`
- **Unified GIS Map UI:** `http://localhost:8000/gis-ui`
- **Explainable AI (XAI) & Trends UI:** `http://localhost:8000/xai-ui`
- **AI Decision-Support Agent UI:** `http://localhost:8000/agent-ui`
- **Emergency Resources & Priority UI:** `http://localhost:8000/resources-ui`

### Core API Groups
- **Auth & Roles:** `/auth/*`, `/incidents/*`, `/inspections/*`
- **Phase 1 Satellite:** `/health`, `/model/status`, `/detect`, `/satellite/scenes/search`, `/satellite/analyze-location`, `/satellite/detections`
- **Phase 2 Susceptibility:** `/susceptibility/analyze`, `/susceptibility/analyze/{id}`, `/susceptibility/model/info`
- **Phase 3 Weather & Risk:** `/weather/current`, `/weather/rainfall`, `/risk/analyze`, `/risk/hotspots`, `/risk/{location_id}`
- **Phase 4 GIS:** `/gis/health`, `/gis/layers`, `/gis/layers/{id}/features`, `/gis/location`, `/gis/exposure`, `/gis/import-osm-infrastructure`
- **Phase 5 XAI & Trends:** `/risk/{assessment_id}/explanation`, `/risk/{assessment_id}/contributing-factors`, `/risk/{location_id}/trends`, `/risk/{location_id}/comparison`
- **Phase 6 Agent & Assistant:** `/agent/sessions`, `/agent/chat`, `/agent/situation-report`, `/assistant/knowledge-pack`, `/assistant/feedback`
- **Phase 7 Resources:** `/resources`, `/resources/{id}/verify`, `/resources/near`, `/resources/recommend`, `/resources/exposure`, `/resources/response-priority`
- **Phase 9 Alerts:** `/alerts/generate`, `/alerts/{id}/approve`, `/alerts/{id}/publish`, `/notifications`, `/notifications/devices/register`

---

## 10. Testing, Evaluation & Known Limitations

### Running Tests
```powershell
# Backend unit & integration tests
cd backend
pytest -q

# Phase 10 evaluation suite (generates report & charts in backend/evaluation/results/)
python -m evaluation.run_all

# Mobile TypeScript check
cd mobileapp\GeoSense
npx tsc --noEmit
```

### Key Limitations & Disclaimers
- **Decision-Support Only:** Phase 2 susceptibility and Phase 3 risk scores are provisional heuristic indices requiring local GSI/NDMA landslide inventory calibration for North Eastern India—not calibrated failure probabilities or guaranteed forecasts.
- **Human-in-the-Loop:** Public alerts cannot be published without explicit Authority approval, and the AI agent cannot autonomously order evacuations or dispatch rescue teams.
- **Optical Satellite Constraints:** Phase 1 Sentinel-2 L2A detects currently visible surface changes and is affected by cloud cover.
- **SQLite vs. PostGIS:** Local SQLite uses bounding-box queries + Shapely checks; production deployments should enable `DATABASE_BACKEND=postgis` using `backend/app/db/postgis_schema.sql`.
