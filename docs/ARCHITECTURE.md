# System Architecture

The GW-2 prototype (**Plain-Language Scheme Discovery & Application Readiness Assistant**) uses a **3-tier Hybrid Neuro-Symbolic Architecture** that separates AI-assisted language understanding from deterministic eligibility and document-readiness logic.

---

## 1. 3-Tier Layout

```text
+-----------------------------------------------------------------------------+
| TIER 1: PRESENTATION LAYER (React + Tailwind CSS + i18next + jsPDF/@print)  |
|                                                                             |
|  [1. Citizen Guided Wizard]   [2. CSC Operator Console]   [3. Benchmark Tab]|
|   - Plain-language intake      - Assisted rapid intake     - Pytest runner  |
|   - Review Gate (Edit/Confirm) - Multi-scheme overrides    - Accuracy &     |
|   - 4-State Results + Cites    - Office-grouped DAG view     4-state audit  |
|   - Offline Printable PDF                                                   |
+--------------------------------------+--------------------------------------+
                                       | HTTP / JSON (docs/API_CONTRACT.md)
                                       v
+-----------------------------------------------------------------------------+
| TIER 2: APPLICATION & NEURO-SYMBOLIC CORE (FastAPI + LangGraph + NetworkX)  |
|                                                                             |
|  +---------------------------+       +-----------------------------------+  |
|  | AI Language Layer         |       | Human-in-the-Loop Review Gate     |  |
|  | (Gemini 3.5 Flash-Lite +  | ----> | - Enforces confirmed == true      |  |
|  |  LangGraph + PydanticAI)  |       | - Rejects unconfirmed /api/eval   |  |
|  | - Intake extraction       |       +-----------------+-----------------+  |
|  | - Plain/local translation |                         |                    |
|  +---------------------------+                         v                    |
|                                      +-----------------------------------+  |
|                                      | Deterministic Symbolic Core       |  |
|                                      | - 4-State Rule Engine             |  |
|                                      |   (ELIGIBLE/INELIGIBLE/           |  |
|                                      |    INCOMPLETE/CONFLICT)           |  |
|                                      | - NetworkX Document DAG Engine    |  |
|                                      |   (dedup, office grouping,        |  |
|                                      |    critical-path wait times)      |  |
|                                      +-----------------------------------+  |
+--------------------------------------+--------------------------------------+
                                       | sqlite3 (docs/DB_SCHEMA.md)
                                       v
+-----------------------------------------------------------------------------+
| TIER 3: PERSISTENCE & VERIFICATION (SQLite + pytest)                        |
|                                                                             |
|  - data/gw2.db: schemes, documents_dag, citizen_sessions,                   |
|                 readiness_tracker, eval_runs                                |
|  - backend/tests/: pytest synthetic persona benchmark suite                 |
+-----------------------------------------------------------------------------+
```

---

## 2. Directory Map

```text
gw2-scheme-assistant/
├── docs/
│   ├── RULES_FOR_AI.md          # Hard guardrails, exclusions, 4-state & HITL rules
│   ├── ARCHITECTURE.md          # 3-tier layout, directory map, data flow
│   ├── DB_SCHEMA.md             # Exact SQLite DDL for all 5 tables
│   └── API_CONTRACT.md          # Exact JSON request/response schemas
├── data/
│   └── gw2.db                   # Single-file SQLite database (auto-initialized/seeded)
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI entrypoint, CORS, lifespan DB init
│   │   ├── api/                 # Route handlers (/api/intake, /api/evaluate, /api/readiness, /api/eval)
│   │   ├── core/                # Config, deterministic rule engine, NetworkX DAG engine
│   │   ├── db/                  # SQLite connection helper, schema DDL runner, synthetic seed data
│   │   ├── schemas/             # Pydantic v2 models matching docs/API_CONTRACT.md
│   │   └── services/            # LangGraph + Gemini 2.5 Flash + PydanticAI intake/translation service
│   └── tests/                   # pytest unit tests & synthetic persona benchmark runner
└── frontend/
    ├── src/
    │   ├── i18n/                # i18next locale bundles (e.g., en, hi)
    │   ├── components/          # Shared UI (DisclaimerBanner, ReviewGate, PrintableChecklist)
    │   ├── views/               # CitizenWizard, OperatorConsole, BenchmarkTab
    │   └── api/                 # Typed fetch client matching docs/API_CONTRACT.md
    └── package.json
```

---

## 3. End-to-End Data Flow

1. **Plain-Language Intake (`POST /api/intake/extract`)**
   - Citizen or CSC operator enters free-text description (in English or local language) in Tier 1.
   - LangGraph + Gemini 3.5 Flash-Lite + PydanticAI extracts structured profile attributes into a draft schema, flags missing fields, and generates plain-language follow-up questions.
   - Draft profile is saved in `citizen_sessions` (`is_profile_confirmed = 0`).

2. **Human-in-the-Loop Review Gate (Frontend)**
   - Tier 1 renders the extracted facts as editable fields.
   - The user/operator verifies, corrects, or fills missing fields and explicitly clicks **Confirm & Evaluate**.

3. **Deterministic 4-State Evaluation (`POST /api/evaluate`)**
   - FastAPI verifies `confirmed == true` (otherwise returns `400 Bad Request`).
   - Confirmed profile is saved to `citizen_sessions` (`is_profile_confirmed = 1`).
   - The pure-Python Rule Engine evaluates every active scheme in `schemes` against the confirmed profile, returning `ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, or `CONFLICT` with exact `clause_id`, `effective_date`, and `discretionary` flags.
   - Optional AI translation step converts the cited deterministic output into plain/local language without altering any verdict or citation.

4. **Document Readiness DAG (`POST /api/readiness/dag`)**
   - For selected/eligible schemes, the NetworkX DAG engine loads `documents_dag` from SQLite, deduplicates shared documents across schemes, subtracts `already_held_doc_ids`, groups remaining documents by `issuing_office`, and computes the topological order and **critical-path wait time** (longest weighted path in days).
   - Progress is persisted in `readiness_tracker`.
   - Frontend renders the interactive checklist and supports offline printing via CSS `@media print` / `jsPDF`.

5. **Synthetic Persona Benchmark (`GET /api/eval/benchmark`)**
   - Runs or retrieves the `pytest` synthetic persona benchmark suite, persisting summary metrics and per-persona pass/fail details in `eval_runs`.
