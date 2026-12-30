# Sahayata Guide (`sahayata-scheme-assistant`)

**Plain-Language Welfare Scheme Discovery, Eligibility Auditing & Document Readiness Assistant**

[![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.169.0-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![NetworkX](https://img.shields.io/badge/NetworkX-3.7-2B5B84)](https://networkx.org/)
[![Tests](https://img.shields.io/badge/pytest-88%20passed-2E7D32)](./backend/tests)
[![npm audit](https://img.shields.io/badge/npm%20audit-0%20vulnerabilities-2E7D32)](./frontend/package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

> **Guidance Only:** Every API response, UI screen, and printable checklist enforces the safeguard: *"Guidance only - not a guarantee of official approval."* All schemes, document wait times, citizen personas, and application records in this repository are synthetic rule snapshots for local demonstration and verification.

---

## 1. Motivation & Problem Statement

Last-mile public welfare delivery often breaks down before an application is even evaluated:
- **Fragmented eligibility circulars:** Citizens must interpret multi-page central and state rules without knowing which schemes apply or which clauses depend on local officer discretion.
- **Silent assumptions & false confidence:** Pure LLM chatbots frequently guess past missing facts (e.g., assuming `false` for unstated criteria), fabricate rule citations, or use approval-promise language.
- **Pre-submission DBT & certificate rejections:** Eligible applicants are still rejected at payout or verification due to unseeded Aadhaar-bank accounts, dormant bank KYC, expired income certificates, or name/DOB mismatches.
- **Redundant office trips:** Citizens apply scheme-by-scheme instead of reusing shared certificates (such as an Income Certificate or Aadhaar) across multiple schemes in prerequisite order.

**Sahayata Guide** solves this with a **3-tier Hybrid Neuro-Symbolic Architecture**: an LLM handles only plain-language intake and multilingual phrasing (`en`, `hi`, `mr`), while a **Human-in-the-Loop Review Gate** and a **deterministic Python + `NetworkX` symbolic core** own every eligibility verdict, risk warning, and document dependency plan.

---

## 2. Key Capabilities

- **Plain-Language Multilingual Intake (`en` / `hi` / `mr`):** Extracts structured citizen profile attributes and multi-turn contradictions from natural text via `Gemini 3.5 Flash-Lite` + `LangGraph` + `PydanticAI`, with deterministic regex fallback (covering hyphenated ages, Devanagari state names, and housing/Gram Sabha negations).
- **Human-in-the-Loop Review Gate:** Draft extractions are never evaluated automatically. `POST /api/evaluate` enforces `confirmed: StrictBool` (`confirmed === true`) after the citizen or operator inspects and edits fields in `Step2ConfirmDetails`.
- **Honest 4-State Deterministic Rule Engine:** Evaluates all 7 dated central and state schemes into `ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE` (never guesses missing fields), or `CONFLICT` (detects 6 logical contradiction pairs), with dated `clause_id` citations, near-miss numeric gaps, and `discretionary` flags.
- **Pre-Submission Rejection Risk Scanner:** Evaluates inline flags or separate `synthetic_application_records` (`APP_REC_08`, `APP_REC_09`, `APP_REC_CLEAN`) for `AADHAAR_UNSEEDED`, `BANK_ACCOUNT_INACTIVE`, `EXPIRED_CERTIFICATE`, and `DEMOGRAPHIC_MISMATCH`.
- **`NetworkX` Document Dependency DAG:** Deduplicates shared certificates across matched schemes, groups remaining documents by `issuing_office`, computes topological prerequisite order and longest-path critical wait times in days, and persists checklist progress across full `F5` reloads.
- **Assisted Helper Console & Print-Ready Handouts:** Includes a `HelperConsole` for Common Service Centre (CSC) operators and family helpers with cross-tab `localStorage` `X-Session-Token` persistence, a `409` **"Save as New Case Copy"** fallback for locked cases, `@media print` 1-page offline checklists, and a 12-persona `QualityScorecard`.

---

## 3. System Architecture

```mermaid
flowchart TB
    subgraph T1["Tier 1: Presentation Layer (React 19 + TypeScript + Vite + Tailwind + i18next)"]
        WIZ["Citizen Guided Wizard (Step1TellUs -> Step4VisitPlan)"]
        HLP["Helper Console (Saved Cases, Conflict Resolver, 409 Case Copy)"]
        QSC["Quality Scorecard (12-Persona KPIs & Re-run)"]
        API_CLI["Typed API Client (localStorage X-Session-Token & URL Guard)"]
    end

    subgraph T2["Tier 2: Application & Neuro-Symbolic Core (FastAPI + LangGraph + NetworkX)"]
        ROUTES["FastAPI Router (/api/intake, /api/evaluate, /api/readiness, /api/sessions, /api/eval)"]
        AI["AI Language Layer (redact_pii + Gemini 3.5 Flash-Lite / Regex Fallback + Output Sanitizer)"]
        GATE["Human-in-the-Loop Gate (confirmed: StrictBool + X-Session-Token Guard)"]
        RULES["Deterministic 4-State Rule Engine (rule_evaluator.py)"]
        RISK["Pre-Submission Risk Scanner (risk_scanner.py)"]
        DAG["NetworkX Document DAG Planner (dag_planner.py)"]
    end

    subgraph T3["Tier 3: Persistence & Verification (SQLite + pytest)"]
        DB["SQLite data/gw2.db (schemes, documents_dag, citizen_sessions, readiness_tracker, synthetic_application_records, eval_runs)"]
        TESTS["pytest Suite (88 tests across 4 files)"]
    end

    WIZ --> API_CLI
    HLP --> API_CLI
    QSC --> API_CLI
    API_CLI -->|HTTP / JSON| ROUTES
    ROUTES --> AI
    ROUTES --> GATE
    GATE --> RULES
    GATE --> RISK
    ROUTES --> DAG
    ROUTES --> DB
    TESTS -.->|verifies| ROUTES
```

---

## 4. End-to-End Application Workflow

```mermaid
sequenceDiagram
    actor User as Citizen / Helper
    participant UI as React Frontend (Vite)
    participant API as FastAPI Backend
    participant AI as AI Language Layer
    participant Core as Symbolic Core (Rules, Risk, NetworkX)
    participant DB as SQLite (data/gw2.db)

    User->>UI: Enter plain-language story (en / hi / mr)
    UI->>API: POST /api/intake/extract
    API->>AI: redact_pii() + <citizen_input> extraction
    AI-->>API: Draft profile, missing_fields, contradictions
    API->>DB: Save draft (is_profile_confirmed = 0) + mint X-Session-Token
    API-->>UI: 200 OK + X-Session-Token (saved to localStorage)

    User->>UI: Review, edit & confirm details (Step 2 Gate)
    UI->>API: POST /api/evaluate (confirmed: true + X-Session-Token)
    API->>Core: Evaluate 7 schemes + scan_submission_risks()
    Core-->>API: 4-state verdicts, citations, near-miss gaps, risk_warnings
    API->>AI: translate_verdicts() (summary text only; verdicts immutable)
    API->>DB: Persist confirmed profile & evaluations (is_profile_confirmed = 1)
    API-->>UI: 200 OK + Step 3 matched schemes

    User->>UI: Open Office & Document Checklist (Step 4)
    UI->>API: POST /api/readiness/dag
    API->>Core: NetworkX dedup, office grouping & critical-path DP
    API->>DB: Upsert readiness_tracker (preserving is_completed)
    API-->>UI: 200 OK + office_groups & critical_path_days

    User->>UI: Tick document checkbox / reload (F5)
    UI->>API: PATCH /api/readiness/{session_id}/{doc_id}
    API->>DB: Update is_completed & status
    UI->>API: GET /api/sessions/{id} & GET /api/readiness/{id} on reload
    API-->>UI: Restored Step 4 checklist state
```

---

## 5. Tech Stack & API Overview

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React `^19.0.0`, TypeScript `^5.7.3`, Vite `^6.2.0`, Tailwind CSS `^3.4.17`, `i18next` `^27.2.17`, `react-i18next` `^15.4.1`, CSS `@media print` |
| **Backend** | Python, FastAPI `0.169.0`, Uvicorn `0.58.0`, Pydantic `2.14.4`, NetworkX `3.7`, `httpx` `0.29.0` |
| **AI Language Layer** | `pydantic-ai-slim[google]` `2.84.0`, `google-genai` `3.12.0` (`google:gemini-3.5-flash-lite`), `langgraph` `1.3.6` |
| **Database & Tests** | SQLite (`data/gw2.db`), `pytest` `9.2.0` |

### Key API Endpoints (Full Spec: [docs/API_CONTRACT.md](./docs/API_CONTRACT.md))

| Method & Path | Purpose | Key Guards |
| :--- | :--- | :--- |
| `POST /api/intake/extract` | Extract draft profile & contradictions | `redact_pii()`, `raw_text` `1..4000`, `403` on confirmed overwrite without `X-Session-Token` |
| `POST /api/evaluate` | Deterministic 4-state evaluation & risks | `confirmed: StrictBool`, `extra="forbid"`, `409` on confirmed edit without `X-Session-Token` |
| `POST /api/readiness/dag` | Deduplicated `NetworkX` document plan | `scheme_ids` `1..25`, `422` on unknown/empty schemes, preserves `is_completed` |
| `GET /api/readiness/{session_id}` | Load persisted checklist & risks | `session_id` regex `^[A-Za-z0-9_-]{2,64}$`, `404` if missing |
| `PATCH /api/readiness/{session_id}/{doc_id}` | Toggle document completion status | `doc_id` regex `^[A-Za-z0-9_-]{2,64}$`, `is_completed: StrictBool` |
| `GET /api/sessions` & `GET /api/sessions/{id}` | List & inspect saved sessions | `limit` `1..100` |
| `GET /api/eval/benchmark` & `POST /api/eval/benchmark/run` | Read cached or run 12-persona benchmark | Idempotent when `run=false` |

---

## 6. Quickstart (Local Setup & Running)

```bash
git clone https://github.com/sahilgawande1905-droid/sahayata-scheme-assistant.git
cd sahayata-scheme-assistant
```

### Windows PowerShell 5.1
```powershell
# 1. Backend
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env   # Add your GOOGLE_API_KEY (optional: falls back offline if omitted)
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000

# 2. Frontend (in a second terminal)
cd frontend
npm install
Copy-Item .env.example .env   # Optional: leave VITE_API_BASE_URL empty to use Vite /api proxy
npm run dev                   # http://localhost:5173
```

### Linux / macOS Bash
```bash
# 1. Backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # Add your GOOGLE_API_KEY (optional)
pytest -q
uvicorn app.main:app --reload --port 8000

# 2. Frontend (in a second terminal)
cd frontend
npm install
npm run dev                   # http://localhost:5173
```

---

## 7. Synthetic Rule Catalog, `myScheme` Modeling & Limitations

All **7 schemes**, **13 document nodes**, **12 synthetic citizen personas** (**84** scheme-level checks), and **3 `synthetic_application_records`** (`APP_REC_08`, `APP_REC_09`, `APP_REC_CLEAN`) are self-contained synthetic snapshots authored in [`backend/app/db/seed.py`](./backend/app/db/seed.py) and [`backend/app/services/benchmark_runner.py`](./backend/app/services/benchmark_runner.py), modeled on public `myScheme` guidelines—not a live government feed.

| Scheme (`scheme_id`) | Modeled Rule Snapshot | Simplification Deferred to Official Portal |
| :--- | :--- | :--- |
| **`IGNWPS` / `IGNOAPS`** (NSAP) | Age bounds (`40–79` / `>=60`), BPL card, `IGNWPS` widow & `<= INR 1,00,000` income | Dual-pension exclusivity (cannot draw both simultaneously) is deferred to sanction review. |
| **`PMAY_G`** | Rural residence, no pucca house, `<= INR 1,80,000` income, discretionary Gram Sabha priority | Replaces multi-parameter SECC deprivation/exclusion matrices with an income cap + Gram Sabha flag. |
| **`PM_KISAN`** | Farmer occupation, cultivable land ownership, non-income-tax payer | Institutional landholding and constitutional/professional exclusion lists are consolidated into non-taxpayer check. |
| **`PMMVY`** | Female, pregnant/lactating, `age >= 19`, `<= INR 8,00,000` income | Birth-order limits and 270-day registration timing rules are deferred to Anganwadi/PHC verification. |
| **`YUVA_SKILL_STIPEND`** | Maharashtra domicile, `age 18–35`, unemployed, `<= INR 3,00,000` income, discretionary skill-center seat | Education-tier stipend slabs are simplified into district skill-center enrollment. |
| **`STATE_POST_MATRIC_SCHOLARSHIP`** | Maharashtra domicile, student, `age 16–30`, `<= INR 2,50,000` income, `SC/ST/OBC/EWS`, discretionary `>= 75%` attendance | Consolidates department-specific scholarship sub-schemes and tuition slabs into one state rule set. |

### Known Limitations
- **Synthetic estimates:** Document `avg_wait_days` and `fees_inr` are representative estimates for critical-path planning, not live district SLA guarantees.
- **Probabilistic intake:** Even with strict Pydantic validation, an LLM can misread colloquial phrasing; the mandatory `confirmed: StrictBool` Review Gate requires human verification before evaluation.
- **Offline fallback scope:** When no API key is configured or Gemini times out (>15s), `_deterministic_rule_extract()` handles common English, Hindi, Hinglish, and Marathi patterns with narrower phrasing coverage than Gemini.

---

## 8. Security, AI Safety & Roadmap

- **Implemented Controls:**
  - `ConfigDict(extra="forbid")` on all request schemas + `StrictBool` confirmation gate + bounded `raw_text` (`1..4000`), `scheme_ids` (`<=25`), and regex-validated `session_id`/`doc_id`.
  - Pre-LLM & pre-SQLite `redact_pii()` (masks 12-digit IDs, emails, Indian mobile numbers), `<citizen_input>` prompt delimiters, zero-tool PydanticAI agents, `_sanitize_extracted_profile()`, `_sanitize_llm_text()` (strips HTML/scripts and blocks approval-promise words in `en`/`hi`/`mr`), and immutable `translate_verdicts()`.
  - `X-Session-Token` ownership protection (`403`/`409`) with cross-tab `localStorage` persistence and `HelperConsole` `409` **"Save as New Case Copy"** fallback; global JSON `500` handler; `i18next ^27.2.17` (`0` npm runtime vulnerabilities).
- **Planned Production Hardening:**
  1. User authentication & RBAC for `GET /api/sessions` (prototype currently runs in unauthenticated local synthetic mode).
  2. Extracting inline SQL in `backend/app/api/routes.py` into a dedicated DB repository module.
  3. Per-IP/session rate limiting, session TTL cleanup, HTTPS/CSP headers, and disabling `/docs` & `--reload` in production.

---

## 9. Testing & Benchmark Verification

| Check | Command | Verified Result |
| :--- | :--- | :--- |
| **Backend Suite** | `.\.venv\Scripts\python.exe -m pytest -q` | **`88 passed`** (`test_compliance_audit.py`: 29, `test_edge_cases.py`: 19, `test_personas.py`: 17, `test_security_audit.py`: 23) |
| **Frontend Types & Build** | `npx tsc --noEmit && npm run build` | Exit `0` (`59` modules bundled to `frontend/dist/`) |
| **Dependency Audit** | `npm audit --omit=dev` | **`0` vulnerabilities** |
| **Synthetic Benchmark** | `GET /api/eval/benchmark?run=false` | `12/12` personas passed (`84` scheme checks): `100.0%` eligibility accuracy, `100.0%` checklist completeness, `100.0%` uncertain/conflict handling |

---

## 10. Repository Structure, Documentation & License

```text
sahayata-scheme-assistant/
├── backend/
│   ├── app/
│   │   ├── api/routes.py               # FastAPI endpoints
│   │   ├── core/config.py              # DB path, GEMINI_MODEL, MANDATORY_DISCLAIMER
│   │   ├── db/                         # database.py (SQLite DDL/migrations), seed.py
│   │   ├── schemas/contracts.py        # Strict Pydantic v2 contracts
│   │   ├── services/                   # ai_intake.py, rule_evaluator.py, dag_planner.py, risk_scanner.py, benchmark_runner.py
│   │   └── main.py                     # App entrypoint, CORS, lifespan init, JSON 500 handler
│   ├── tests/                          # test_compliance_audit.py, test_edge_cases.py, test_personas.py, test_security_audit.py
│   ├── .env.example
│   └── requirements.txt
├── data/                               # Local SQLite DB (data/gw2.db, gitignored)
├── docs/
│   ├── API_CONTRACT.md                 # Request/response schemas, headers & validation rules
│   ├── ARCHITECTURE.md                 # 3-tier Hybrid Neuro-Symbolic architecture & data flow
│   ├── AUDIT_REPORT.md                 # System quality & compliance audit
│   ├── DB_SCHEMA.md                    # SQLite DDL for all 6 tables
│   ├── ENGINEERING_GUARDRAILS.md       # Architectural boundaries & AI-safety guardrails
│   └── SECURITY_SOC_AUDIT.md           # OWASP & AI-safety audit + hardening status
├── frontend/
│   ├── src/
│   │   ├── api/client.ts               # Typed fetch client + localStorage X-Session-Token handling
│   │   ├── components/                 # Layout.tsx, TriToggle.tsx
│   │   ├── i18n/index.ts               # en / hi / mr translations (i18next ^27.2.17)
│   │   ├── types/api.ts                # TypeScript API contracts
│   │   ├── utils/labels.ts             # Plain-language field, value & gap mappers
│   │   ├── views/                      # Step1TellUs–Step4VisitPlan, HelperConsole, QualityScorecard
│   │   ├── App.tsx                     # Wizard state, ?session= guard, F5 recovery
│   │   └── index.css                   # Tailwind + @media print rules
│   ├── .env.example
│   ├── index.html                      # Inline SVG favicon + fonts
│   └── package.json
├── .gitignore
├── LICENSE
└── README.md
```

- **Documentation Index:** [API Contract](./docs/API_CONTRACT.md) · [Architecture](./docs/ARCHITECTURE.md) · [Database Schema](./docs/DB_SCHEMA.md) · [Engineering Guardrails](./docs/ENGINEERING_GUARDRAILS.md) · [Audit Report](./docs/AUDIT_REPORT.md) · [Security & SoC Audit](./docs/SECURITY_SOC_AUDIT.md)
- **Model Migration Note (`2026-12-01`):** `google:gemini-2.5-flash` was retired by Google for new API users (`404 NOT_FOUND`); `GEMINI_MODEL` defaults to `google:gemini-3.5-flash-lite`.
- **Research References:**
  - Gupta, S. (2017), *"Perils of the Paperwork"* (J-PAL)
  - Scroll.in / Artha India Research Advisors on fragmented welfare delivery and Aadhaar-seeding exclusion
- **License:** [MIT License](./LICENSE)
