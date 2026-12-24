# GeoSense Citizen Emergency Assistant — Architecture & Guide

## 1. Architecture & Data Flow
The **GeoSense Citizen Emergency Assistant** (`CitizenAssistantScreen.tsx`) uses a **hybrid online + offline-first architecture**:

- **Online Mode**:
  1. Creates or reuses an authenticated agent session (`POST /agent/sessions`).
  2. Sends the citizen's query, `preferred_language`, and `location_context` (device GPS or user-selected monitoring location) to `POST /agent/chat`.
  3. Reuses existing GeoSense agent tools (`nearby_resource_finder_tool`, `read_alerts_tool`, `landslide_risk_analysis_tool`, `risk_explanation_tool`) and overlays reviewed local safety steps from the bundled Knowledge Pack.
  4. Syncs reviewed knowledge-pack updates (`GET /assistant/knowledge-pack`) and any queued de-identified feedback (`POST /assistant/feedback`).

- **Offline Mode (Airplane Mode / Poor Connectivity)**:
  - **Layer A — Validated Emergency Knowledge Pack** (`mobileapp/GeoSense/src/services/emergencyKnowledgePack.ts`): Versioned (`v1.0.0`), NDMA/SDMA-aligned guidance for active landslides, trapped/injured survival, evacuation, shelters, road safety, risk explanation, incident reporting, helplines, and preparedness.
  - **Layer B — Deterministic Retrieval Engine** (`mobileapp/GeoSense/src/services/citizenAssistantEngine.ts`): Classifies urgent intents locally (including transliterated/regional terms), never blocks life-safety advice on GPS or network, and attaches locally cached SQLite (`geosense_offline.db`) risk assessments, alerts, and verified resources with explicit cached timestamps and uncertainty warnings.
  - **Layer C — On-Device LLM Evaluation**: Expo SDK 58 / RN 0.88 currently does not bundle a native GGUF runtime (`llama.rn` / ExecuTorch). `onDeviceModelAdapter` explicitly reports `isAvailable: false` rather than pretending a cloud model runs offline.

## 2. Supported Languages
- **Default**: English (`en`)
- **Validated Core Emergency Pack**: English (`en`), Hindi (`hi`), Kannada (`kn`), Assamese (`as`), Khasi (`kha`), Nepali (`ne`)
- **Extensible UI & Fallback**: Garo (`grt`), Manipuri (`mni`), Mizo (`lus`), Bengali (`bn`) — when a specific safety entry is not yet reviewed in a language, the engine falls back to reviewed English guidance with a visible fallback warning.

## 3. Privacy, Retention & Continuous Improvement
- Chat history is stored locally on-device in SQLite (`assistant_messages`) and controlled by an explicit **History Save (ON/OFF)** toggle plus a one-tap **Delete History** action.
- Raw conversations are never automatically used for model training.
- Citizen feedback (`POST /assistant/feedback`) strips emails, phone numbers, and exact coordinates before storing in `assistant_feedback` with `review_status = PENDING_REVIEW` for Authority/Admin review (`GET /assistant/admin/feedback`, `POST /assistant/admin/knowledge-entries`).

## 4. Verification Commands
- Backend: `cd backend && pytest tests/test_citizen_assistant.py`
- Mobile: `cd mobileapp/GeoSense && npx tsc --noEmit`
