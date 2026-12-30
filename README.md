# Sahayata Guide

Plain-language welfare scheme discovery, eligibility checking, and document checklist planning for Indian citizens and community service operators.

[![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![NetworkX](https://img.shields.io/badge/NetworkX-2B5B84?logo=python&logoColor=white)](https://networkx.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B?logo=opensourceinitiative&logoColor=white)](./LICENSE)

> **Guidance only:** Every API response, UI screen, and printable checklist carries the notice: *"Guidance only - not a guarantee of official approval."* All schemes, document wait times, citizen profiles, and application records in this repo are synthetic snapshots for local use and testing.

---

## Overview

People trying to check welfare eligibility usually run into three problems. Circulars are scattered across central and state portals, pure LLM chatbots guess past missing answers or invent rules, and eligible applicants still get turned away at verification because of an unlinked Aadhaar bank account, an inactive KYC status, or an expired income certificate.

Sahayata Guide splits the job cleanly. An LLM handles plain-language intake and translation in English, Hindi, and Marathi, while a human confirmation step and deterministic Python logic decide eligibility, flag document risks, and plan the shortest office visit order.

---

## Features

- Accepts natural descriptions in English, Hindi, or Marathi and extracts structured details without requiring anyone to know scheme names. When no Gemini key is configured or the API times out, a local rule-based fallback handles common phrasing using word-boundary rules (`\b`-bounded regexes) and surfaces `follow_up_questions` and `missing_fields` directly on the review screen.
- Requires the citizen or operator to review and confirm extracted details (including all 33 supported Indian states and Union Territories) before running any eligibility check.
- Evaluates seven central and state schemes into four explicit states (`ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, `CONFLICT`) with dated rule citations, near-miss gaps, and flags for clauses that depend on local officer review. Flags missing details instead of guessing.
- Scans for common payout and verification blockers: unlinked Aadhaar bank accounts, dormant bank accounts, expired certificates, and name or birth-date mismatches.
- Builds a deduplicated document plan grouped by issuing office into prerequisite-ordered visit phases using `NetworkX`, estimates critical-path wait times, falls back to `INCOMPLETE` schemes (or disables the checklist with a plain-language note) when zero schemes qualify, and saves checkbox progress in SQLite (`WAL` mode) across page reloads.
- Operator helper console for reviewing saved sessions, resolving conflicting profile details across tabs (clearing superseded fields cleanly to `null`), and copying locked sessions into a new editable case.
- High-contrast `@media print` one-page checklists and handouts (hiding operator sidebars and action controls) and a built-in 12-persona benchmark view.

---

## System Architecture

```mermaid
flowchart TB
    subgraph T1["Presentation Layer (React + TypeScript + Vite + Tailwind + i18next)"]
        WIZ["Citizen Guided Wizard (Step1TellUs to Step4VisitPlan)"]
        HLP["Helper Console (Saved Cases, Conflict Resolver, Case Copy)"]
        QSC["Quality Scorecard (12-Persona Benchmark)"]
        API_CLI["Typed API Client (localStorage Token and URL Guard)"]
    end

    subgraph T2["Application Core (FastAPI + LangGraph + NetworkX)"]
        ROUTES["FastAPI Router (/api/intake, /api/evaluate, /api/readiness, /api/sessions, /api/eval)"]
        AI["AI Language Layer (PII Redaction, Gemini 3.5 Flash-Lite or Regex Fallback, Output Filter)"]
        GATE["Confirmation Gate (Explicit Boolean Check + Session Token Guard)"]
        RULES["Deterministic Rule Engine (rule_evaluator.py)"]
        RISK["Rejection Risk Scanner (risk_scanner.py)"]
        DAG["Document Dependency Planner (dag_planner.py)"]
    end

    subgraph T3["Persistence and Tests (SQLite + pytest)"]
        DB["SQLite data/gw2.db (6 tables)"]
        TESTS["pytest Suite (88 tests)"]
    end

    WIZ --> API_CLI
    HLP --> API_CLI
    QSC --> API_CLI
    API_CLI -->|HTTP JSON| ROUTES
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
    actor User as Citizen / Helper
    participant UI as React Frontend (Vite)
    participant API as FastAPI Backend
    participant AI as AI Language Layer
    participant Core as Symbolic Core (Rules, Risk, NetworkX)
    participant DB as SQLite (data/gw2.db)

    User->>UI: Enter plain-language story (en / hi / mr)
    UI->>API: POST /api/intake/extract
    API->>AI: redact_pii() + delimited citizen_input extraction
    AI-->>API: Draft profile, missing_fields, contradictions
    API->>DB: Save draft (is_profile_confirmed = 0) + mint X-Session-Token
    API-->>UI: 200 OK + X-Session-Token (saved to localStorage)

    User->>UI: Review, edit & confirm details (Step 2 Gate)
    UI->>API: POST /api/evaluate (confirmed: true + X-Session-Token)
    API->>Core: Evaluate 7 schemes + scan_submission_risks()
    Core-->>API: 4-state verdicts, citations, near-miss gaps, risk_warnings
    API->>AI: translate_verdicts() - summary text only, verdicts immutable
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

---

## API Endpoints

See [docs/API_CONTRACT.md](./docs/API_CONTRACT.md) for full request/response schemas and validation constraints.

| Method & Path | What It Does |
| :--- | :--- |
| `POST /api/intake/extract` | Scrubs PII and extracts draft profile fields, missing fields, and contradictions |
| `POST /api/evaluate` | Evaluates all 7 schemes deterministically and scans submission risks after confirmation |
| `POST /api/readiness/dag` | Builds a deduplicated, office-grouped document checklist and critical-path estimate |
| `GET /api/readiness/{session_id}` | Loads saved checklist progress and risk warnings |
| `PATCH /api/readiness/{session_id}/{doc_id}` | Marks a document obtained or pending in SQLite |
| `GET /api/sessions` & `GET /api/sessions/{id}` | Lists and loads saved sessions for the helper console and reload recovery |
| `GET /api/eval/benchmark` & `POST /api/eval/benchmark/run` | Returns the cached benchmark or runs all 12 synthetic personas |

---

## Data Model & Limitations

All **7 schemes**, **13 documents**, **12 synthetic personas** (**84** scheme checks), and **3 synthetic application records** are self-contained rule snapshots defined in [`backend/app/db/seed.py`](./backend/app/db/seed.py) and [`backend/app/services/benchmark_runner.py`](./backend/app/services/benchmark_runner.py). They are modeled on public `myScheme` guidelines, not connected to any live portal.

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
- Default model is `google:gemini-3.5-flash-lite` via `GEMINI_MODEL` (configured after `gemini-2.5-flash` was retired for new API users in December 2026).

---

## Security & Privacy

Every API payload is validated against strict Pydantic schemas that reject unknown keys and type-coerced booleans, while the frontend API client enforces a 20-second `AbortController` request timeout. Before any text reaches Gemini or SQLite, `redact_pii()` masks 12-digit ID numbers, emails, and Indian phone numbers, `<citizen_input>` delimiter tags are stripped from untrusted input, and output filters strip HTML tags and block approval-promise wording in English, Hindi, and Marathi while preserving negated disclaimers.

Confirmed sessions and readiness checklists (`POST /api/readiness/dag`, `PATCH /api/readiness/{session_id}/{doc_id}`) are protected by a per-session `X-Session-Token` stored in browser `localStorage` and verified in constant time with `secrets.compare_digest` (omitting token echoes on unauthenticated draft overwrites), returning `403` or `409` on unauthorized access or overwrites; in the helper console, a `409` offers a one-click copy-case workflow instead of failing. Planned production hardening—user authentication/RBAC, extracting inline SQL from `routes.py` into a repository layer, rate limiting, session TTL cleanup, and HTTPS/CSP headers—is tracked in [docs/SECURITY_SOC_AUDIT.md](./docs/SECURITY_SOC_AUDIT.md).

---

## Testing

```powershell
# Backend - Windows PowerShell (92 tests)
cd backend
.\.venv\Scripts\python.exe -m pytest -q
```

```bash
# Backend - macOS / Linux (92 tests)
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

All 12 synthetic personas (84 scheme checks) pass eligibility, checklist completeness, and missing/conflict handling checks.

---

## Project Structure

```text
sahayata-scheme-assistant/
├── backend/
│   ├── app/
│   │   ├── api/routes.py               # FastAPI endpoints
│   │   ├── core/config.py              # DB path, model config, disclaimer
│   │   ├── db/                         # SQLite schema & synthetic seed data
│   │   ├── schemas/contracts.py        # Request & response models
│   │   ├── services/                   # AI intake, rule evaluator, DAG planner, risk scanner, benchmark
│   │   └── main.py                     # App entrypoint, CORS & JSON 500 handler
│   ├── tests/                          # 4 pytest suites (92 tests: 33 compliance, 19 edge, 17 persona, 23 security)
│   ├── .env.example
│   └── requirements.txt
├── data/                               # Local SQLite database (data/gw2.db, gitignored)
├── docs/
│   ├── API_CONTRACT.md                 # Endpoint contracts & validation rules
│   ├── ARCHITECTURE.md                 # System layout & data flow
│   ├── AUDIT_REPORT.md                 # Quality & compliance audit summary
│   ├── DB_SCHEMA.md                    # SQLite DDL for all 6 tables
│   ├── ENGINEERING_GUARDRAILS.md       # Architectural & AI-safety boundaries
│   └── SECURITY_SOC_AUDIT.md           # Security & AI-safety audit report
├── frontend/
│   ├── src/
│   │   ├── api/client.ts               # API client & localStorage token handling
│   │   ├── components/                 # Shared layout & tri-state toggle
│   │   ├── i18n/index.ts               # en / hi / mr translations
│   │   ├── types/api.ts                # TypeScript API types
│   │   ├── utils/labels.ts             # Plain-language label mappers
│   │   ├── views/                      # 4-step wizard, helper console & scorecard
│   │   ├── App.tsx                     # State management, URL guard & reload recovery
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
