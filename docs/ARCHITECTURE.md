# System Architecture

**Sahayata Guide** (`sahayata-scheme-assistant`) uses a **3-tier Hybrid Neuro-Symbolic Architecture** that isolates probabilistic AI language processing from deterministic eligibility evaluation, pre-submission risk scanning, and document-dependency planning.

---

## 1. System Architecture Diagram

```mermaid
flowchart TB
    subgraph T1["Tier 1: Presentation Layer (React 19 + TypeScript + Vite + Tailwind + i18next)"]
        WIZ["Citizen Guided Wizard (Step1TellUs to Step4VisitPlan)"]
        HLP["Helper Console (Saved Cases, Conflict Resolver, 409 Case Copy)"]
        QSC["Quality Scorecard (12-Persona KPIs & Re-run)"]
        API_CLI["Typed API Client (localStorage Token, 20s Timeout, URL Guard)"]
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
        DB["SQLite data/gw2.db (WAL mode, 6 tables)"]
        TESTS["pytest Suite (92 tests: 33 compliance, 19 edge, 17 persona, 23 security)"]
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

## 2. Directory Map

```text
sahayata-scheme-assistant/
├── docs/
│   ├── API_CONTRACT.md              # Exact JSON request/response schemas & validation rules
│   ├── ARCHITECTURE.md              # 3-tier layout, directory map, end-to-end data flow
│   ├── AUDIT_REPORT.md              # System quality & compliance audit
│   ├── DB_SCHEMA.md                 # Exact SQLite DDL for all 6 tables
│   ├── ENGINEERING_GUARDRAILS.md    # Architectural boundaries, 4-state & AI-safety guardrails
│   └── SECURITY_SOC_AUDIT.md        # OWASP & AI-safety audit report
├── data/
│   └── gw2.db                       # Single-file SQLite database (auto-initialized/seeded)
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI entrypoint, CORS, lifespan DB init, JSON 500 handler
│   │   ├── api/routes.py            # /api/intake, /api/evaluate, /api/readiness, /api/sessions, /api/eval
│   │   ├── core/config.py           # DB path, GEMINI_MODEL, MANDATORY_DISCLAIMER
│   │   ├── db/                      # database.py (WAL/timeout/FK pragmas, DDL), seed.py (7 schemes, 13 docs, 3 app records)
│   │   ├── schemas/contracts.py     # Strict Pydantic v2 models (extra="forbid")
│   │   └── services/                # ai_intake.py, rule_evaluator.py, dag_planner.py, risk_scanner.py, benchmark_runner.py
│   ├── tests/
│   │   ├── test_compliance_audit.py # 33 strict compliance, boundary, DAG, token & contract tests
│   │   ├── test_edge_cases.py       # 19 fallback, negation, Hindi/Marathi, state & DAG cycle tests
│   │   ├── test_personas.py         # 17 tests covering 12 synthetic personas (84 scheme checks)
│   │   └── test_security_audit.py   # 23 adversarial security, SoC & AI-safety tests
│   ├── .env.example
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── api/client.ts            # Typed fetch client + localStorage X-Session-Token + 20s AbortController timeout
    │   ├── components/              # Layout.tsx (TopBar, FooterBanner), TriToggle.tsx
    │   ├── i18n/index.ts            # i18next (^27.2.17) locale bundles (en, hi, mr)
    │   ├── types/api.ts             # TypeScript API contracts
    │   ├── utils/labels.ts          # Plain-language field/value/gap/literal mappers (no raw schema keys)
    │   ├── views/                   # Step1TellUs, Step2ConfirmDetails, Step3SchemeMatches, Step4VisitPlan, HelperConsole, QualityScorecard
    │   ├── App.tsx                  # Wizard state, follow-ups/missing fields, ?session= URL guard, F5 recovery
    │   └── index.css                # Tailwind + @media print rules (high-contrast banners & .no-print)
    ├── .env.example
    ├── index.html                   # Inline SVG favicon + fonts
    └── package.json
```

---

## 3. End-to-End Data Flow

1. **Plain-Language Intake & Sanitization (`POST /api/intake/extract`)**
   - Citizen enters free-text description (`en`, `hi`, or `mr`) in `Step1TellUs.tsx` (or picks a starter preset).
   - `routes.py` opens SQLite (`WAL` mode + `busy_timeout = 5000`), validates session ownership in constant time (`secrets.compare_digest`), and **closes the SQLite connection before `await`ing `run_intake_pipeline()`**.
   - Backend scrubs 12-digit IDs, emails, and Indian mobile numbers via `redact_pii()` and strips `<citizen_input>` / `</citizen_input>` tags via `_strip_prompt_delimiter_tags()` before LLM invocation or SQLite storage.
   - LangGraph + Gemini 3.5 Flash-Lite (`GEMINI_MODEL`) + PydanticAI zero-tool agent extracts structured profile attributes wrapped in `<citizen_input>` delimiters, with deterministic offline regex fallback (`\b`-bounded `"man"`/`"gram"` rules, hyphenated ages, Devanagari state map, housing & Gram Sabha negation rules).
   - `_sanitize_extracted_profile()` and `_sanitize_llm_text()` enforce `CitizenProfileStrict` bounds, strip HTML/scripts, block approval-promise phrases while preserving negated disclaimers, and humanize contradiction/fallback strings.
   - Draft is saved to `citizen_sessions` (`is_profile_confirmed = 0`) and returns `X-Session-Token` (omitted without DB overwrite when an unauthenticated caller targets an existing draft session), alongside `follow_up_questions` and `missing_fields`.

2. **Human-in-the-Loop Review Gate (`Step2ConfirmDetails.tsx`)**
   - Renders `follow_up_questions` in a top prompt banner, highlights all `missing_fields`, renders a synced 33-state/UT `<select>` dropdown matching `ai_intake.py`, parses `attendance_pct` as a float clamped to `0..100`, and displays plain-language labels (`utils/labels.ts`).
   - User/operator confirms or corrects details and clicks **Looks Right — See My Schemes**.

3. **Deterministic 4-State Evaluation (`POST /api/evaluate`)**
   - FastAPI enforces `confirmed: StrictBool` (`confirmed == true`) and checks `X-Session-Token` via `secrets.compare_digest` before overwriting an already-confirmed profile (`409 Conflict` otherwise).
   - Pure-Python `rule_evaluator.py` evaluates all 7 active schemes (`ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, `CONFLICT`) with exact dated citations (`clause_id`, `effective_date`, `discretionary`).
   - `risk_scanner.py` checks `AADHAAR_UNSEEDED`, `BANK_ACCOUNT_INACTIVE`, `EXPIRED_CERTIFICATE`, and `DEMOGRAPHIC_MISMATCH`.
   - `routes.py` **closes the SQLite connection before `await`ing `translate_verdicts()`**, which translates `plain_language_summary` for `hi`/`mr` without mutating `status`, `clause_id`, `missing_fields`, `conflicts`, or `near_miss_gaps`, then reopens SQLite to persist confirmed results.
   - `Step3SchemeMatches.tsx` renders `effective_date` and clause citations on all 4 card types, displays `cf.reason` and guidance on `CONFLICT` cards, formats gaps/literals via `labels.ts`, and falls back to `INCOMPLETE` schemes (or disables the checklist button with a note) when 0 schemes qualify.

4. **Document Readiness DAG & `F5` Persistence (`POST /api/readiness/dag`, `GET`/`PATCH /api/readiness/...`)**
   - `dag_planner.py` (`NetworkX`) deduplicates shared documents across matched schemes, schedules `office_groups` into prerequisite-before-dependent visit phases via `_schedule_office_phases()`, and computes the critical-path wait time in days; `GET /api/readiness/{session_id}` preserves the same topological order via `sort_tracked_docs_topologically()`.
   - `POST /api/readiness/dag` and `PATCH /api/readiness/{session_id}/{doc_id}` enforce `X-Session-Token` ownership (`403` on mismatch) when a session has a stored token, and `client.ts` forwards the token from `localStorage` with a 20s timeout.
   - Checkbox updates persist via `PATCH /api/readiness/{session_id}/{doc_id}` (surfacing any API errors in the UI) and survive full `F5` reloads (`App.tsx` restores `?session=` + `localStorage` state) without overwriting `is_completed`.
   - `Step4VisitPlan.tsx` and `index.css` enforce high-contrast `print:bg-white print:text-black` summary banners for `@media print`.

5. **Helper Console Cross-Tab & `409` Case-Copy Fallback (`HelperConsole.tsx`)**
   - `client.ts` stores `X-Session-Token` in `localStorage` (with `sessionStorage` fallback), enabling operators to resolve conflicts across tabs on the same browser (`200 OK`) by clearing the superseded conflict field to `null` (safe for both boolean and non-boolean fields).
   - If a confirmed session lacks an ownership token and `POST /api/evaluate` returns `409`, `HelperConsole.tsx` offers a one-click **"Save as New Case Copy"** flow (`csc_copy_<timestamp>`), and marks sidebars/controls with `.no-print` for clean citizen handouts.

6. **Quality Scorecard (`GET /api/eval/benchmark`, `POST /api/eval/benchmark/run`)**
   - Reads the latest persisted `eval_runs` row idempotently (`run=false`) or executes the `12`-persona (`84`-check) benchmark (`run=true` / `POST`), displaying `100.0%` accuracy, checklist completeness, and uncertain/conflict handling in `QualityScorecard.tsx`.
