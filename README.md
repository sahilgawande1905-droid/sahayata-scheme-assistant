# Sahayata Guide

Plain-language welfare scheme discovery, eligibility checking, and document checklist planning for Indian citizens and community service operators.

[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![NetworkX](https://img.shields.io/badge/NetworkX-2B5B84?logo=python&logoColor=white)](https://networkx.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B?logo=opensourceinitiative&logoColor=white)](./LICENSE)

> **Guidance only:** Every API response, UI screen, and printable checklist carries the notice: *"Guidance only - not a guarantee of official approval."* All schemes, document wait times, sample profiles, and seed records in this repo are representative local snapshots modeled on public guidelines — not a live government portal.

---

## Overview

People trying to check welfare eligibility usually run into three problems. Circulars are scattered across central and state portals, pure LLM chatbots guess past missing answers or invent rules, and eligible applicants still get turned away at verification because of an unlinked Aadhaar bank account, an inactive KYC status, or an expired income certificate.

Sahayata Guide splits the job cleanly. An LLM handles plain-language intake and translation in English, Hindi, and Marathi across a guided 4-step citizen wizard (`Step 1 of 4` to `Step 4 of 4`, with strict `288`-key parity per locale), while an authenticated **CSC / Office Operator Workspace** (gated separately from the public citizen navbar) and deterministic Python logic evaluate eligibility, flag pre-submission bank and document risks, and plan the shortest office visit order.

---

## Features

- Accepts localized natural descriptions and `5` starter stories in English, Hindi, and Marathi (`No Aadhaar or personal ID numbers needed`) without requiring anyone to know scheme names. When no Gemini key is configured or the API times out, a local rule-based fallback handles common English, Hindi, Hinglish, and Marathi phrasing using word-boundary rules (`\b`-bounded regexes + Devanagari state mapping), enforces strict tri-state defaults (`null` for unmentioned booleans — never coerced to `false`), extracts explicit held and negated `DOC_*` document mentions via `extract_mentioned_held_docs()`, surfaces `follow_up_questions`, `missing_fields`, `extracted_field_names`, and `detected_held_doc_ids`, and starts a clean draft session when revising an already-confirmed story.
- Requires the citizen or operator to review and confirm extracted details (including all 33 supported Indian states and Union Territories, `"From your story"` transparency badges, a removable `"Documents already held (detected from your story)"` pill strip synced with `already_held_doc_ids`, contextual reproductive-health visibility, and SQLite-persisted contradiction resolution via `PATCH /api/sessions/{session_id}/draft`) before running any eligibility check, with a collapsible **Pre-Submission Bank & Document Check (Optional)** panel for Aadhaar-bank seeding, bank account KYC status, document demographic mismatches, and expired certificates.
- Evaluates seven central and state schemes into four explicit states (`ELIGIBLE` / `"May Qualify"`, `INELIGIBLE` / `"Not Eligible"`, `INCOMPLETE` / `"Need More Info"`, `CONFLICT` / `"Details Don't Match"`), renders an amber pre-submission risk banner, `Central`/`State` jurisdiction badges alongside dated rule snapshots (`effective_date`), `Local Officer Verification Required` callouts only on actionable matches (`discretionary = false` on `INELIGIBLE`), structured `failed_clauses` immutability metadata, plain-language near-miss gaps, and per-scheme checklist selection checkboxes.
- Scans for common payout and verification blockers: unlinked Aadhaar bank accounts, dormant bank accounts, expired certificates, and name or birth-date mismatches.
- Builds a deduplicated document plan grouped by issuing office into sequential visit phases (`Visit 1`, `Visit 2`, ...) using `NetworkX`, surfaces `Requires first:` prerequisite chips (filtering out already-obtained dependencies) and `Critical wait path` badges, keeps `already_held_doc_ids` and `readiness_tracker` synchronized in SQLite (`WAL` mode), returns live recalculated `remaining_docs`, `critical_path_days`, and completion percentages directly on status updates, and persists 4-state tracking (`PENDING`, `IN_PROGRESS`, `OBTAINED`, `BLOCKED`) across page reloads.
- Clean two-portal boundary separating the **Public Citizen Portal** (`Sahayata Guide`, `Start New Check`, `EN / हिंदी / मराठी` in the top bar; subtle `CSC / Office Portal` link in the footer) from the **Authenticated CSC Operator Workspace** protected by stateless HMAC-SHA256 Bearer auth (`POST /api/operator/login`, `GET /api/operator/me`, dev credentials tree-shaken out of production frontend builds):
  - **Case Queue:** Left-pane triage pills (`Conflict` / `Eligible` counts, `Citizen` vs `CSC Operator` origin), **Detail Mismatch Resolver** with mandatory `OverrideReasonCode` + optional note (`422` if omitted) and true in-place conflict resolution (`operator_override=true`, preserving `raw_input_text`, `already_held_doc_ids`, and immutable `original_confirmed_profile_json` while logging diffs to `operator_audit_log`), and a counter-ready **Citizen Handout** containing full verified profile attributes, scheme summary (collapsible `INELIGIBLE` schemes), risk warnings, an embedded **Document & Office Visit Checklist**, and an **Operator Amendments & Accountability Log** visible both on screen and in `@media print`.
  - **Assisted Intake:** Walk-in counter operator banner (`CSC Walk-In Counter Intake • Operator <id>`), **"Documents Citizen Brought to Desk Today"** multi-select chip strip using seeded `DOC_*` IDs, direct **"Open Printable Citizen Handout"** CTA on Step 3/4, and `sessionStorage` isolation so shared-kiosk operator cases and tokens never leak into citizen `localStorage`.
  - **Rule Audit:** Authenticated 3-tab governance console featuring **Accountability Log** (`GET /api/operator/audit-log`), **Counter Insights & Rulebook** (live KPIs, top rejection risks, and searchable/expandable scheme rulebook via `GET /api/operator/insights` and `GET /api/operator/rulebook`), and **Engine Integrity Check** (`12` sample practice profiles, `84/84` scheme checks across `7` seeded schemes) with `@media print` support across Citizen Checklist and Citizen Handout sheets.

---

## System Architecture

```mermaid
flowchart TB
    subgraph T1["Presentation Layer (React + TypeScript + Vite + Tailwind + i18next)"]
        WIZ["Public Citizen Portal (4-Step Wizard)"]
        LOGIN["CSC Operator Sign-In Gate"]
        OPS["Authenticated Operator Workspace (Case Queue, Assisted Intake, Rule Audit)"]
        API_CLI["Typed API Client (Bearer Auth, Session Token, Storage Isolation, 20s Timeout)"]
    end

    subgraph T2["Application Core (FastAPI + LangGraph + NetworkX)"]
        ROUTES["HTTP API Router & Role/Ownership Guards"]
        AUTH["Stateless HMAC-SHA256 Operator Auth"]
        AI["AI Language Layer (PII Redaction, Gemini 3.5 Flash-Lite or Regex Fallback, Output Filter)"]
        GATE["Confirmation Gate (Explicit Confirmation & Token/Override Guard)"]
        RULES["Deterministic Rule Engine"]
        RISK["Rejection Risk Scanner"]
        DAG["Document Dependency Planner"]
    end

    subgraph T3["Persistence and Tests (SQLite + pytest)"]
        DB["Local SQLite Store (7 tables)"]
        TESTS["Automated Test Suite (117 tests)"]
    end

    WIZ --> API_CLI
    LOGIN --> API_CLI
    OPS --> API_CLI
    API_CLI -->|HTTP JSON| ROUTES
    ROUTES --> AUTH
    ROUTES --> AI
    ROUTES --> GATE
    GATE --> RULES
    GATE --> RISK
    ROUTES --> DAG
    ROUTES --> DB
    TESTS -.->|verifies| ROUTES
```

---

## Workflow

```mermaid
sequenceDiagram
    actor User as Citizen
    actor Operator as CSC / Office Operator
    participant UI as Web App
    participant API as Backend API
    participant AI as AI Layer
    participant Core as Rules & Planner
    participant DB as SQLite Store

    Note over User,DB: Public Citizen Portal (localStorage + X-Session-Token)
    User->>UI: Enter story or pick preset (EN / HI / MR)
    UI->>API: POST /api/intake/extract
    API->>AI: Scrub PII & extract profile
    AI-->>API: Draft profile, missing fields & contradictions
    API->>DB: Save draft & mint X-Session-Token
    API-->>UI: Return draft profile

    User->>UI: Resolve contradictions, review & confirm details
    UI->>API: PATCH /api/sessions/{id}/draft & POST /api/evaluate
    API->>Core: Evaluate 7 schemes & scan risks
    Core-->>API: Verdicts, citations, failed clauses & risk flags
    API->>AI: Translate summaries (verdicts locked)
    API->>DB: Save confirmed profile & results
    API-->>UI: Return scheme matches & selectable options

    User->>UI: Choose schemes & view document plan
    UI->>API: POST /api/readiness/dag
    API->>Core: Deduplicate docs, order offices & sync held docs
    API->>DB: Save checklist (sync status & held docs)
    API-->>UI: Return office phases & critical-path wait

    User->>UI: Toggle held doc / update status / F5 reload
    UI->>API: PATCH /api/readiness/{id}/{doc_id} or GET on reload
    API->>DB: Update SQLite & recalculate wait metrics
    API-->>UI: Return live progress & topological checklist

    Note over Operator,DB: Authenticated CSC / Office Portal (sessionStorage + Bearer Auth)
    Operator->>UI: Click footer CSC / Office Portal & sign in
    UI->>API: POST /api/operator/login
    API-->>UI: Issue 8h HMAC-SHA256 Bearer token
    Operator->>UI: Inspect Case Queue / resolve conflict / audit rules
    UI->>API: POST /api/evaluate (operator_override=true + override_reason_code) or GET /api/operator/*
    API->>DB: Snapshot original, log diff to operator_audit_log & serve live insights/rulebook
    API-->>UI: Return updated handout (with audit trail) or 3-tab Rule Audit
```

---

## Quickstart

Clone the repository first:

```bash
git clone https://github.com/sahilgawande1905-droid/sahayata-scheme-assistant.git
cd sahayata-scheme-assistant
```

### Windows PowerShell

```powershell
# Backend
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env   # Optional: add GOOGLE_API_KEY (falls back offline if omitted)
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

```powershell
# Frontend (open a second terminal at repo root)
cd frontend
npm install
Copy-Item .env.example .env   # Optional: leave VITE_API_BASE_URL empty to use Vite /api proxy
npm run dev                   # http://localhost:5173
```

### Linux / macOS Bash

```bash
# Backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # Optional: add GOOGLE_API_KEY
pytest -q
uvicorn app.main:app --reload --port 8000
```

```bash
# Frontend (open a second terminal at repo root)
cd frontend
npm install
npm run dev                   # http://localhost:5173
```

### Environment Variables (Local Dev Defaults)

Optional operator auth overrides in `backend/.env` (or environment; local test defaults are used when unset):
- `SAHAYATA_OPERATOR_ID` (default `CSC-MH-01`)
- `SAHAYATA_OPERATOR_PASSCODE` (default `CSC-2026`)
- `SAHAYATA_OPERATOR_SECRET` (HMAC-SHA256 signing secret; replace with a strong secret outside local development)

In the frontend, local dev credentials are rendered only inside an `import.meta.env.DEV` guard in `OperatorLogin.tsx` so they are tree-shaken out of production `frontend/dist/` bundles.

### Database Reset (Local SQLite)

FastAPI automatically initializes tables (`init_db()`) and seeds the `7` schemes, `13` documents, and `3` backend fixture records (`seed_database()`) on startup if `data/gw2.db` does not exist. To reset local sessions and benchmark runs cleanly:

```powershell
# Stop uvicorn first (Ctrl+C), then from repo root (Windows PowerShell):
Remove-Item data\gw2.db* -ErrorAction SilentlyContinue
```

```bash
# macOS / Linux (after stopping uvicorn):
rm -f data/gw2.db*
```

Restart `uvicorn` to recreate a clean `data/gw2.db`.

### Local Walkthrough (Citizen Portal → Footer `CSC / Office Portal`)

1. **Citizen Portal (`http://localhost:5173`):**
   - Top bar displays **Sahayata Guide**, **Start New Check**, and the **`EN` / `हिंदी` / `मराठी`** language switcher (no internal console/scorecard tabs are exposed).
   - **Step 1 of 4 • Tell Us About Yourself:** Describe the citizen's situation in plain words (no Aadhaar or personal ID numbers needed) or click one of the `5` localized starter stories (e.g., *Rural widow needing pension & housing help*), then click **Continue**.
   - **Step 2 of 4 • Confirm Your Details:** Pick resolved values on any conflicting fields (persisted cleanly across `F5` reloads via `PATCH /api/sessions/{session_id}/draft`), fill highlighted missing details, optionally expand **Pre-Submission Bank & Document Check (Optional)** (Aadhaar-bank seeding, bank account status, name/DOB mismatch, expired certificates), and click **Looks Right — See My Schemes**.
   - **Step 3 of 4 • Your Scheme Matches:** Inspect **May Qualify**, **Not Eligible**, **Need More Info**, and **Details Don't Match** cards, **Local Officer Verification Required** callouts (only on actionable matches), and **Pre-Submission Rejection Risks to Fix Before Applying**. Choose schemes with the checklist checkboxes and click **View Office & Document Checklist (\<count\>)**.
   - **Step 4 of 4 • Document & Office Plan:** Follow sequential **Visit 1**, **Visit 2**, … phases, toggle **Already have some of these documents?**, update document statuses (`Pending`, `In Progress`, `Obtained`, `Blocked`) with live wait-time recalculation, reload (`F5`) to verify SQLite persistence, or click **Print Offline Checklist**.
2. **Authenticated CSC / Office Portal:**
   - Click **`CSC / Office Portal`** in the bottom-right footer to open **CSC / Office Operator Sign-In**.
   - Sign in with your configured operator credentials (`SAHAYATA_OPERATOR_ID` / `SAHAYATA_OPERATOR_PASSCODE`; in `vite dev`, the `import.meta.env.DEV` hint shows the default dev ID and passcode).
   - **Case Queue:** Review saved sessions using left-pane triage pills (**Conflict** / **Eligible**, **Citizen** vs. **CSC Operator** origin), clear mismatches in place via **Detail Mismatch Resolver** (`operator_override=true` with mandatory **Reason for Correction** and optional note), inspect **Citizen Handout** with the embedded **Document & Office Visit Checklist** and **Operator Amendments & Accountability Log**, or click **Print Handout for Citizen**.
   - **Assisted Intake & Rule Audit:** Run counter **Assisted Intake** with desk-brought document chips (`sessionStorage`-isolated) and direct **Open Printable Citizen Handout** navigation, or open the 3-tab **Rule Audit** (**Accountability Log**, **Counter Insights & Rulebook**, and **Engine Integrity Check** across `84/84` scheme checks), then click **Sign Out** to purge operator tokens and return to the Citizen Portal.

---

## API Endpoints

See [docs/API_CONTRACT.md](./docs/API_CONTRACT.md) for full request/response schemas and validation constraints.

| Method & Path | Access | What It Does |
| :--- | :--- | :--- |
| `POST /api/operator/login` | Public (`passcode`) | Issues an 8-hour HMAC-SHA256 `csc_operator` Bearer token |
| `GET /api/operator/me` | `csc_operator` Bearer (`401`) | Verifies the active operator session and returns `operator_id` and `role` |
| `POST /api/intake/extract` | Tokenized draft: Owner `X-Session-Token` or Operator (`403`; `409` on confirmed session; `401` on invalid Bearer) | Scrubs PII, enforces tri-state extraction, extracts `extracted_field_names` + `detected_held_doc_ids`, and merges `already_held_doc_ids_json` |
| `PATCH /api/sessions/{session_id}/draft` | Owner `X-Session-Token` or Operator (`403`; `409` if confirmed) | Persists Step 2 draft edits, `already_held_doc_ids`, and contradiction dismissals cleanly across reloads |
| `POST /api/evaluate` | Owner `X-Session-Token` or Operator (`operator_override=true` + `override_reason_code` required for operator edits, `422` if missing; `401` on invalid Bearer) | Evaluates all 7 schemes deterministically, snapshots `original_confirmed_profile_json` on first confirmation, logs operator diffs to `operator_audit_log`, and scans submission risks |
| `POST /api/readiness/dag` | Owner `X-Session-Token` or Operator (`403` on existing tokenized session; `401` on invalid Bearer) | Builds a deduplicated, office-grouped document checklist and syncs `already_held_doc_ids` with `readiness_tracker` |
| `GET /api/readiness/{session_id}` | Owner `X-Session-Token` or Operator (`401` / `403`) | Loads saved checklist progress, topological order, and risk warnings |
| `PATCH /api/readiness/{session_id}/{doc_id}` | Owner `X-Session-Token` or Operator (`403`; `401` on invalid Bearer) | Updates status in SQLite, syncs `already_held_doc_ids`, and returns recalculated wait/completion metrics |
| `GET /api/sessions` | `csc_operator` Bearer (`401`) | Lists saved sessions with triage counts (`conflict_count`, `eligible_count`) for the Case Queue |
| `GET /api/sessions/{id}` | Owner `X-Session-Token` or Operator (`401` / `403`) | Loads session detail, `confirmed_profile`, `original_confirmed_profile`, `audit_trail`, evaluations, and held documents |
| `GET /api/operator/audit-log` | `csc_operator` Bearer (`401`) | Returns newest-first operator amendment entries from `operator_audit_log` (`limit=50`) |
| `GET /api/operator/insights` | `csc_operator` Bearer (`401`) | Computes live counter KPIs, top pre-submission rejection risks, and scheme match counts from SQLite |
| `GET /api/operator/rulebook` | `csc_operator` Bearer (`401`) | Returns active seeded schemes with version, effective date, clauses, and resolved document metadata |
| `GET /api/eval/benchmark` & `POST /api/eval/benchmark/run` | `csc_operator` Bearer (`401`) | Returns the latest benchmark or runs all 12 practice personas for Engine Integrity Check |

---

## Data Model & Limitations

All **7 schemes**, **13 documents**, **12 synthetic practice personas** (**84** scheme checks), and **3 backend fixture application records** (`synthetic_application_records`) are self-contained rule snapshots defined in [`backend/app/db/seed.py`](./backend/app/db/seed.py) and [`backend/app/services/benchmark_runner.py`](./backend/app/services/benchmark_runner.py). They are modeled on public `myScheme` eligibility guidelines, not connected to any live portal.

| Scheme | Modeled Rules | Simplified vs. Official Portal |
| :--- | :--- | :--- |
| `IGNWPS` / `IGNOAPS` | Age bounds (`40–79` / `>=60`), BPL card, widow status & income `<= INR 1,00,000` | Dual-pension exclusivity is deferred to official sanction review |
| `PMAY_G` | Rural residence, no pucca house, income `<= INR 1,80,000`, Gram Sabha priority | Replaces multi-parameter SECC deprivation matrices with income + Gram Sabha flags |
| `PM_KISAN` | Farmer occupation, cultivable land ownership, non-income-tax payer | Institutional landholding and constitutional exclusions are folded into the tax check |
| `PMMVY` | Female, pregnant or lactating, `age >= 19`, income `<= INR 8,00,000` | Birth-order rules and 270-day registration windows are deferred to Anganwadi/PHC review |
| `YUVA_SKILL_STIPEND` | Maharashtra domicile, `age 18–35`, unemployed, income `<= INR 3,00,000`, skill-center seat | Education-tier stipend slabs are simplified into skill-center enrollment |
| `STATE_POST_MATRIC_SCHOLARSHIP` | Maharashtra domicile, student, `age 16–30`, income `<= INR 2,50,000`, `SC/ST/OBC/EWS`, `>= 75%` attendance | Consolidates department-specific scholarship sub-schemes into one rule set |

A few practical limits to keep in mind:
- Wait times and fees in the document graph are representative estimates for dependency ordering, not live district office SLAs.
- LLM intake can still misread ambiguous phrasing, which is why the confirmation screen cannot be skipped.
- When running offline without Gemini, the regex fallback covers common English, Hindi, Hinglish, and Marathi patterns but handles fewer edge phrasings than the model.
- Default model is `google:gemini-3.5-flash-lite` via `GEMINI_MODEL` (configured in `backend/app/core/config.py` and `backend/.env.example`).

---

## Security & Privacy

Every API payload is validated against strict Pydantic schemas that reject unknown keys and type-coerced booleans, while the frontend API client enforces a 20-second `AbortController` request timeout. Before any text reaches Gemini or SQLite, `redact_pii()` masks 12-digit ID numbers, emails, and Indian phone numbers, `<citizen_input>` delimiter tags are stripped from untrusted input, and output filters strip HTML tags and block approval-promise wording in English, Hindi, and Marathi while preserving negated disclaimers.

Citizen sessions and readiness checklists (`GET /api/sessions/{id}`, `GET /api/readiness/{id}`, `PATCH /api/sessions/{id}/draft`, `POST /api/readiness/dag`, `PATCH /api/readiness/{session_id}/{doc_id}`) are protected by a per-session `X-Session-Token` (verified in constant time with `secrets.compare_digest`), while CSC operator endpoints (`GET /api/sessions`, `GET /api/operator/me`, `GET /api/operator/audit-log`, `GET /api/operator/insights`, `GET /api/operator/rulebook`, `GET/POST /api/eval/benchmark*`) and cross-session Case Queue overrides (`EvaluateRequest.operator_override` with mandatory `override_reason_code`) require a valid HMAC-SHA256 `csc_operator` Bearer token (`backend/app/core/auth.py`). Invalid or expired Bearer tokens fail fast with `401 Unauthorized`, unauthorized session reads/mutations return `401`/`403` before invoking AI extraction, confirmed-session re-extraction returns `409 Conflict` for valid owners (`403` otherwise), citizen original confirmations are preserved in `original_confirmed_profile_json` with operator diffs recorded in `operator_audit_log`, and operator sessions/tokens are isolated in `sessionStorage` so shared kiosks never leak operator tokens into citizen `localStorage`. Additional production controls—external multi-operator OIDC/IdP authentication, dedicated repository layer, rate limiting, session TTL cleanup, and HTTPS/CSP headers—are tracked in [docs/SECURITY_SOC_AUDIT.md](./docs/SECURITY_SOC_AUDIT.md).

---

## Testing

```powershell
# Backend - Windows PowerShell (117 tests)
cd backend
.\.venv\Scripts\python.exe -m pytest -q
```

```bash
# Backend - macOS / Linux (117 tests)
cd backend
pytest -q
```

```bash
# Frontend type-check, bundle & dependency audit
cd frontend
npx tsc --noEmit
npm run build
npm audit --omit=dev
```

All 12 synthetic personas (84 scheme checks) pass eligibility, checklist completeness, and missing/conflict handling checks (`117/117` backend `pytest` tests passing; `288/288/288` i18n keys across `en`/`hi`/`mr`).

---

## Project Structure

```text
sahayata-scheme-assistant/
├── backend/
│   ├── app/
│   │   ├── api/routes.py               # FastAPI endpoints & role/ownership authorization
│   │   ├── core/
│   │   │   ├── auth.py                 # Stateless HMAC-SHA256 CSC operator Bearer auth
│   │   │   └── config.py               # DB path, model config, disclaimer
│   │   ├── db/                         # SQLite schema & seeded rule snapshots
│   │   ├── schemas/contracts.py        # Request & response models
│   │   ├── services/                   # AI intake, rule evaluator, DAG planner, risk scanner, benchmark
│   │   └── main.py                     # App entrypoint, CORS (Authorization + X-Session-Token) & JSON 500 handler
│   ├── tests/                          # 6 pytest suites (117 tests: 33 compliance, 29 edge, 10 operator auth, 17 persona, 5 phase R1, 23 security)
│   ├── .env.example
│   └── requirements.txt
├── data/                               # Local SQLite database (data/gw2.db, gitignored)
├── docs/
│   ├── API_CONTRACT.md                 # Endpoint contracts & validation rules
│   ├── ARCHITECTURE.md                 # System layout & data flow
│   ├── AUDIT_REPORT.md                 # Quality & compliance audit summary
│   ├── DB_SCHEMA.md                    # SQLite DDL for all 7 tables
│   ├── ENGINEERING_GUARDRAILS.md       # Architectural & AI-safety guardrails
│   └── SECURITY_SOC_AUDIT.md           # Security & AI-safety audit report
├── frontend/
│   ├── src/
│   │   ├── api/client.ts               # API client, Bearer & X-Session-Token headers, sessionStorage isolation
│   │   ├── components/                 # Portal-aware Layout (Citizen navbar vs. Operator tabs) & TriToggle
│   │   ├── i18n/index.ts               # en / hi / mr translations (288 keys per locale)
│   │   ├── types/api.ts                # TypeScript API types
│   │   ├── utils/labels.ts             # Plain-language label mappers (fields, docs, audit reasons)
│   │   ├── views/                      # Citizen Step 1–4 wizard, OperatorLogin, Case Queue (HelperConsole), Rule Audit (QualityScorecard)
│   │   ├── App.tsx                     # Dual-portal state management, URL guard, token isolation & reload recovery
│   │   └── index.css                   # Tailwind + print styles
│   ├── .env.example
│   ├── index.html
│   └── package.json
├── .gitignore
├── LICENSE
└── README.md
```

---

## References

- Gupta, S. (2017), *"Perils of the Paperwork"* (J-PAL)
- Scroll.in / Artha India Research Advisors on fragmented welfare delivery and Aadhaar-seeding exclusion

---

## License

Released under the [MIT License](./LICENSE).
