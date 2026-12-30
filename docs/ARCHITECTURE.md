# System Architecture

The GW-2 prototype (**Sahayata Guide — Plain-Language Scheme Discovery & Application Readiness Assistant**) uses a **3-tier Hybrid Neuro-Symbolic Architecture** that separates AI-assisted language understanding from deterministic eligibility and document-readiness logic.

---

## 1. 3-Tier Layout

```text
+-----------------------------------------------------------------------------+
| TIER 1: PRESENTATION LAYER (React + TypeScript + Vite + Tailwind + i18next) |
|                                                                             |
|  [1. Citizen Guided Wizard]   [2. Helper Console]    [3. Quality Scorecard] |
|   - Step 1: Plain intake       - Saved case sidebar   - 12-persona KPIs     |
|   - Step 2: Review Gate        - Conflict resolver    - Re-run benchmark    |
|   - Step 3: 4-State Matches    - 409 case-copy flow                         |
|   - Step 4: @media print plan  - Citizen handout                            |
+--------------------------------------+--------------------------------------+
                                       | HTTP / JSON (docs/API_CONTRACT.md)
                                       v
+-----------------------------------------------------------------------------+
| TIER 2: APPLICATION & NEURO-SYMBOLIC CORE (FastAPI + LangGraph + NetworkX)  |
|                                                                             |
|  +---------------------------+       +-----------------------------------+  |
|  | AI Language Layer         |       | Human-in-the-Loop Review Gate     |  |
|  | (Gemini 3.5 Flash-Lite +  | ----> | - Enforces confirmed: StrictBool  |  |
|  |  LangGraph + PydanticAI)  |       | - X-Session-Token ownership guard |  |
|  | - Pre-LLM redact_pii()    |       +-----------------+-----------------+  |
|  | - <citizen_input> bounds  |                         |                    |
|  | - Sanitized en/hi/mr      |                         v                    |
|  +---------------------------+       +-----------------------------------+  |
|                                      | Deterministic Symbolic Core       |  |
|                                      | - 4-State Rule Engine             |  |
|                                      |   (ELIGIBLE/INELIGIBLE/           |  |
|                                      |    INCOMPLETE/CONFLICT)           |  |
|                                      | - Pre-Submission Risk Scanner     |  |
|                                      | - NetworkX Document DAG Engine    |  |
|                                      +-----------------------------------+  |
+--------------------------------------+--------------------------------------+
                                       | sqlite3 (docs/DB_SCHEMA.md)
                                       v
+-----------------------------------------------------------------------------+
| TIER 3: PERSISTENCE & VERIFICATION (SQLite + pytest)                        |
|                                                                             |
|  - data/gw2.db: 6 tables (schemes, documents_dag, citizen_sessions,         |
|                 readiness_tracker, synthetic_application_records, eval_runs)|
|  - backend/tests/: 4 pytest suites (88 passing tests)                       |
+-----------------------------------------------------------------------------+
```

---

## 2. Directory Map

```text
sahayata-scheme-assistant/
├── docs/
│   ├── API_CONTRACT.md              # Exact JSON request/response schemas & validation rules
│   ├── ARCHITECTURE.md              # 3-tier layout, directory map, end-to-end data flow
│   ├── AUDIT_REPORT.md              # Initial audit + post-fix status
│   ├── DB_SCHEMA.md                 # Exact SQLite DDL for all 6 tables
│   ├── ENGINEERING_GUARDRAILS.md    # Hard guardrails, exclusions, 4-state & HITL rules
│   └── SECURITY_SOC_AUDIT.md        # OWASP & AI-safety audit + post-fix hardening status
├── data/
│   └── gw2.db                       # Single-file SQLite database (auto-initialized/seeded)
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI entrypoint, CORS, lifespan DB init, JSON 500 handler
│   │   ├── api/routes.py            # /api/intake, /api/evaluate, /api/readiness, /api/sessions, /api/eval
│   │   ├── core/config.py           # DB path, GEMINI_MODEL, MANDATORY_DISCLAIMER
│   │   ├── db/                      # database.py (DDL/migrations), seed.py (7 schemes, 13 docs, 3 app records)
│   │   ├── schemas/contracts.py     # Strict Pydantic v2 models (extra="forbid")
│   │   └── services/                # ai_intake.py, rule_evaluator.py, dag_planner.py, risk_scanner.py, benchmark_runner.py
│   ├── tests/
│   │   ├── test_compliance_audit.py # Strict compliance, boundary, and contract checks
│   │   ├── test_edge_cases.py       # Fallbacks, negations, Hindi/Marathi, state filtering, DAG cycles
│   │   ├── test_personas.py         # 12 synthetic personas (84 scheme checks)
│   │   └── test_security_audit.py   # 23 adversarial security, SoC & AI-safety tests
│   ├── .env.example
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── api/client.ts            # Typed fetch client + localStorage X-Session-Token handling
    │   ├── components/              # Layout.tsx (TopBar, FooterBanner), TriToggle.tsx
    │   ├── i18n/index.ts            # i18next (^27.2.17) locale bundles (en, hi, mr)
    │   ├── types/api.ts             # TypeScript API contracts
    │   ├── utils/labels.ts          # Plain-language field/value/gap mappers (no raw schema keys)
    │   ├── views/                   # Step1TellUs, Step2ConfirmDetails, Step3SchemeMatches, Step4VisitPlan, HelperConsole, QualityScorecard
    │   ├── App.tsx                  # Wizard state, ?session= URL guard, F5 localStorage recovery
    │   └── index.css                # Tailwind + @media print rules
    ├── .env.example
    ├── index.html                   # Inline SVG favicon + fonts
    └── package.json
```

---

## 3. End-to-End Data Flow

1. **Plain-Language Intake & Sanitization (`POST /api/intake/extract`)**
   - Citizen enters free-text description (`en`, `hi`, or `mr`) in `Step1TellUs.tsx` (or picks a starter preset).
   - Backend scrubs 12-digit IDs, emails, and Indian mobile numbers via `redact_pii()` before LLM invocation or SQLite storage.
   - LangGraph + Gemini 3.5 Flash-Lite (`GEMINI_MODEL`) + PydanticAI zero-tool agent extracts structured profile attributes wrapped in `<citizen_input>` delimiters, with deterministic offline regex fallback (hyphenated ages, Devanagari state map, housing & Gram Sabha negation rules).
   - `_sanitize_extracted_profile()` and `_sanitize_llm_text()` enforce `CitizenProfileStrict` bounds, strip HTML/scripts, and block approval-promise phrases.
   - Draft is saved to `citizen_sessions` (`is_profile_confirmed = 0`) and returns `X-Session-Token` (persisted by `client.ts` in `localStorage`).

2. **Human-in-the-Loop Review Gate (`Step2ConfirmDetails.tsx`)**
   - Renders extracted facts as editable inputs/tri-toggles with plain-language labels (`utils/labels.ts`) and flags unanswered fields (`Not answered yet`).
   - User/operator confirms or corrects details and clicks **Looks Right — See My Schemes**.

3. **Deterministic 4-State Evaluation (`POST /api/evaluate`)**
   - FastAPI enforces `confirmed: StrictBool` (`confirmed == true`) and checks `X-Session-Token` before overwriting an already-confirmed profile (`409 Conflict` otherwise).
   - Pure-Python `rule_evaluator.py` evaluates all 7 active schemes (`ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, `CONFLICT`) with exact dated citations (`clause_id`, `effective_date`, `discretionary`).
   - `risk_scanner.py` checks `AADHAAR_UNSEEDED`, `BANK_ACCOUNT_INACTIVE`, `EXPIRED_CERTIFICATE`, and `DEMOGRAPHIC_MISMATCH`.
   - `translate_verdicts()` translates `plain_language_summary` for `hi`/`mr` without mutating `status`, `clause_id`, `missing_fields`, `conflicts`, or `near_miss_gaps`.

4. **Document Readiness DAG & `F5` Persistence (`POST /api/readiness/dag`, `GET`/`PATCH /api/readiness/...`)**
   - `dag_planner.py` (`NetworkX`) deduplicates shared documents across matched schemes, groups by `issuing_office`, and computes the critical-path wait time in days.
   - Checkbox updates persist via `PATCH /api/readiness/{session_id}/{doc_id}` and survive full `F5` reloads (`App.tsx` restores `?session=` + `localStorage` state) without overwriting `is_completed`.
   - `Step4VisitPlan.tsx` supports clean `@media print` offline handouts.

5. **Helper Console Cross-Tab & `409` Case-Copy Fallback (`HelperConsole.tsx`)**
   - `client.ts` stores `X-Session-Token` in `localStorage` (with `sessionStorage` fallback), enabling CSC operators to resolve conflicts across tabs on the same browser (`200 OK`).
   - If a confirmed session lacks an ownership token (e.g., older pre-token session or another browser) and `POST /api/evaluate` returns `409`, `HelperConsole.tsx` catches it cleanly and offers a one-click **"Save as New Case Copy"** flow (`csc_copy_<timestamp>`).

6. **Quality Scorecard (`GET /api/eval/benchmark`, `POST /api/eval/benchmark/run`)**
   - Reads the latest persisted `eval_runs` row idempotently (`run=false`) or executes the `12`-persona (`84`-check) benchmark (`run=true` / `POST`), displaying `100.0%` accuracy, checklist completeness, and uncertain/conflict handling in `QualityScorecard.tsx`.
