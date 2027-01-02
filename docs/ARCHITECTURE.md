# System Architecture

**Sahayata Guide** (`sahayata-scheme-assistant`) uses a **3-tier Hybrid Neuro-Symbolic Architecture** that isolates probabilistic AI language processing from deterministic eligibility evaluation, pre-submission risk scanning, and document-dependency planning.

---

## 1. System Architecture Diagram

```mermaid
flowchart TB
    subgraph T1["Tier 1: Presentation Layer (React 19 + TypeScript + Vite + Tailwind + i18next)"]
        WIZ["Public Citizen Portal (4-Step Wizard)"]
        LOGIN["CSC Operator Sign-In Gate"]
        OPS["Authenticated Operator Workspace (Case Queue, Assisted Intake, Rule Audit)"]
        API_CLI["Typed API Client (Bearer Auth, Session Token, Storage Isolation, 20s Timeout, URL Guard)"]
    end

    subgraph T2["Tier 2: Application & Neuro-Symbolic Core (FastAPI + LangGraph + NetworkX)"]
        ROUTES["HTTP API Router & Role/Ownership Guards"]
        AUTH["Stateless HMAC-SHA256 Operator Auth"]
        AI["AI Language Layer (PII Redaction + Gemini 3.5 Flash-Lite / Regex Fallback + Output Sanitizer)"]
        GATE["Human-in-the-Loop Gate (Explicit Confirmation & Token/Override Guard)"]
        RULES["Deterministic 4-State Rule Engine"]
        RISK["Pre-Submission Risk Scanner"]
        DAG["NetworkX Document DAG Planner"]
    end

    subgraph T3["Tier 3: Persistence & Verification (SQLite + pytest)"]
        DB["Local SQLite Store (WAL mode, 6 tables)"]
        TESTS["Automated Test Suite (112 tests)"]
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
│   │   ├── main.py                  # FastAPI entrypoint, CORS (Authorization + X-Session-Token), lifespan DB init, JSON 500 handler
│   │   ├── api/routes.py            # /api/operator/*, /api/intake, /api/evaluate, /api/readiness, /api/sessions, /api/eval
│   │   ├── core/
│   │   │   ├── auth.py              # Stateless HMAC-SHA256 operator credentials & Bearer token verification
│   │   │   └── config.py            # DB path, GEMINI_MODEL, MANDATORY_DISCLAIMER
│   │   ├── db/                      # database.py (WAL/timeout/FK pragmas, DDL), seed.py (7 schemes, 13 docs, 3 fixture records)
│   │   ├── schemas/contracts.py     # Strict Pydantic v2 models (extra="forbid")
│   │   └── services/                # ai_intake.py, rule_evaluator.py, dag_planner.py, risk_scanner.py, benchmark_runner.py
│   ├── tests/
│   │   ├── test_compliance_audit.py # 33 strict compliance, boundary, DAG, token & contract tests
│   │   ├── test_edge_cases.py       # 29 fallback, negation, Hindi/Marathi, state, rule/DAG sync & draft tests
│   │   ├── test_operator_auth.py    # 10 CSC operator auth, IDOR, override, 401 expiry & 409 re-extract tests
│   │   ├── test_personas.py         # 17 tests covering 12 synthetic personas (84 scheme checks)
│   │   └── test_security_audit.py   # 23 adversarial security, SoC & AI-safety tests
│   ├── .env.example
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── api/client.ts            # Typed fetch client, Bearer & X-Session-Token headers, sessionStorage isolation, 20s timeout
    │   ├── components/              # Layout.tsx (Citizen navbar vs. Operator tabs + Footer link), TriToggle.tsx
    │   ├── i18n/index.ts            # i18next (^27.2.17) locale bundles (en, hi, mr — 235 keys per locale)
    │   ├── types/api.ts             # TypeScript API contracts
    │   ├── utils/labels.ts          # Plain-language field/value/gap/literal mappers (no raw schema keys)
    │   ├── views/                   # Step1TellUs, Step2ConfirmDetails, Step3SchemeMatches, Step4VisitPlan, OperatorLogin, HelperConsole (Case Queue), QualityScorecard (Rule Audit)
    │   ├── App.tsx                  # Dual-portal isolation, wizard state, ?session= URL guard, F5 recovery
    │   └── index.css                # Tailwind + @media print rules (high-contrast banners & .no-print)
    ├── .env.example
    ├── index.html                   # Inline SVG favicon + fonts
    └── package.json
```

---

## 3. End-to-End Data Flow

1. **Plain-Language Intake & Sanitization (`POST /api/intake/extract`)**
   - Citizen (or operator in **Assisted Intake**) enters free-text description (`en`, `hi`, or `mr`) in `Step1TellUs.tsx` (`Step 1 of 4`, `No Aadhaar or personal ID numbers needed`) or picks from `5` localized `en`/`hi`/`mr` starter stories.
   - `App.tsx` (`handleExtract`) tracks `isProfileConfirmed`: when revising a story after reaching Step 3/4, it starts a fresh draft session cleanly instead of colliding with confirmed-session immutability (`409 Conflict` on confirmed owner re-extraction). Otherwise it resets stale `evaluations`, `riskWarnings`, `dag`, `checklistSchemeIds`, `heldDocIds`, `completedMap`, and `docStatusMap`.
   - `routes.py` opens SQLite (`WAL` mode + `busy_timeout = 5000`), fails fast with `401` on invalid/expired Bearer headers or `403` on unauthorized tokenized drafts **before** invoking `run_intake_pipeline()`, and **closes the SQLite connection before `await`ing external LLM calls**.
   - Backend scrubs 12-digit IDs, emails, and Indian mobile numbers via `redact_pii()` and strips `<citizen_input>` / `</citizen_input>` tags via `_strip_prompt_delimiter_tags()` before LLM invocation or SQLite storage.
   - LangGraph + Gemini 3.5 Flash-Lite (`GEMINI_MODEL`) + PydanticAI zero-tool agent extracts structured profile attributes wrapped in `<citizen_input>` delimiters, with deterministic offline regex fallback (`\b`-bounded `"man"`/`"gram"` rules, hyphenated ages, Devanagari state map, housing & Gram Sabha negation rules).
   - `_sanitize_extracted_profile()` and `_sanitize_llm_text()` enforce `CitizenProfileStrict` bounds, strip HTML/scripts, block approval-promise phrases while preserving negated disclaimers, and humanize contradiction/fallback strings.
   - Draft is saved to `citizen_sessions` (`is_profile_confirmed = 0`, `mode` derived server-side) and returns `X-Session-Token` (stored in `sessionStorage` when in Operator mode, or `localStorage` in Citizen mode), alongside `follow_up_questions` and `missing_fields`.

2. **Human-in-the-Loop Review Gate (`Step2ConfirmDetails.tsx` & `PATCH /api/sessions/{session_id}/draft`)**
   - Renders `Step 2 of 4`, displays `follow_up_questions` in a top prompt banner, highlights reported `missing_fields` (without false highlighting on untouched optional fields), renders a synced 33-state/UT `<select>` dropdown matching `ai_intake.py`, parses `attendance_pct` as a float clamped to `0..100`, hides/clears `is_pregnant_or_lactating` when `gender === 'male'`, and displays plain-language labels (`utils/labels.ts`).
   - Persists contradiction dismissals (`Use <value>`) on draft sessions via `PATCH /api/sessions/{session_id}/draft` so dismissed contradictions remain resolved across `F5` reloads.
   - Includes a collapsible **Pre-Submission Bank & Document Check (Optional)** panel exposing `aadhaar_bank_seeded`, `bank_account_status`, `name_dob_mismatch`, and `expired_certificates` (`DOC_INCOME_CERT`, `DOC_CASTE_CERT`, `DOC_DOMICILE`), all defaulting to `null`/empty when untouched.
   - User/operator confirms or corrects details and clicks **Looks Right — See My Schemes**.

3. **Deterministic 4-State Evaluation (`POST /api/evaluate`)**
   - FastAPI enforces `confirmed: StrictBool` (`confirmed == true`), verifies `X-Session-Token` or `csc_operator` Bearer auth, and rejects conflicting updates on already-confirmed sessions with `409 Conflict` unless submitted by an authenticated `csc_operator` with `operator_override: true` (in-place update preserving `raw_input_text` and `already_held_doc_ids`).
   - Pure-Python `rule_evaluator.py` evaluates all 7 active schemes (`ELIGIBLE` / `"May Qualify"`, `INELIGIBLE` / `"Not Eligible"`, `INCOMPLETE` / `"Need More Info"`, `CONFLICT` / `"Details Don't Match"`) with exact dated citations, structured `failed_clauses` (`is_mutable`), clean `"; "`-joined summaries (no `.;` or raw Python quotes), and `discretionary = false` enforced on `INELIGIBLE`.
   - `risk_scanner.py` checks `AADHAAR_UNSEEDED`, `BANK_ACCOUNT_INACTIVE`, `EXPIRED_CERTIFICATE`, and `DEMOGRAPHIC_MISMATCH`.
   - `routes.py` **closes the SQLite connection before `await`ing `translate_verdicts()`**, which translates `plain_language_summary` for `hi`/`mr` without mutating `status`, `clause_id`, `missing_fields`, `conflicts`, `near_miss_gaps`, or `failed_clauses`, then reopens SQLite to persist confirmed results.
   - `Step3SchemeMatches.tsx` (`Step 3 of 4`) renders an amber **Pre-Submission Rejection Risks to Fix Before Applying** banner whenever `riskWarnings.length > 0`, displays `Central`/`State` jurisdiction badges alongside `effective_date`, suppresses `Local Officer Verification Required` on `INELIGIBLE`, formats gaps/literals/currency cleanly (`utils/labels.ts`, decimal-safe ₹ formatting), provides per-scheme selection checkboxes for the Step 4 checklist, and falls back to `INCOMPLETE` schemes when 0 schemes are `ELIGIBLE`.

4. **Document Readiness DAG & `F5` Persistence (`POST /api/readiness/dag`, `GET`/`PATCH /api/readiness/...`)**
   - `dag_planner.py` (`NetworkX`) deduplicates shared documents across selected schemes, schedules `office_groups` into prerequisite-before-dependent visit phases (`Visit 1`, `Visit 2`, ...) via `_schedule_office_phases()`, and computes `remaining_docs`, `critical_path_days`, and `critical_path_doc_ids`; `GET /api/readiness/{session_id}` preserves the same topological order via `sort_tracked_docs_topologically()`.
   - Calling `POST /api/readiness/dag` synchronizes `already_held_doc_ids` into `readiness_tracker` (`OBTAINED`/`is_completed = 1` for held docs, resetting removed held docs to `PENDING`, preserving other tracked statuses).
   - Calling `PATCH /api/readiness/{session_id}/{doc_id}` updates SQLite, synchronizes `citizen_sessions.already_held_doc_ids_json`, and returns live recalculated `remaining_docs`, `critical_path_days`, `completed_docs`, `total_docs`, `completion_pct`, and `already_held_doc_ids` so `Step4VisitPlan.tsx` updates counts and wait days immediately without waiting for `F5`.
   - `Step4VisitPlan.tsx` (`Step 4 of 4`) hides already-obtained dependencies from `"Requires first:"` prerequisite chips, surfaces `Critical wait path` badges, supports interactive **Already have some of these documents?** toggles, and enforces high-contrast `@media print` layouts (`print:bg-white print:text-black`, `.no-print` controls, static print-only status pills).

5. **Portal Isolation & Authenticated CSC Operator Workspace (`OperatorLogin.tsx`, `HelperConsole.tsx`)**
   - Public Citizen navbar exposes ONLY `Sahayata Guide`, `Start New Check`, and `EN / हिंदी / मराठी`; clicking the footer's `CSC / Office Portal` link opens `OperatorLogin.tsx` (`POST /api/operator/login`, local test creds guarded behind `import.meta.env.DEV` so production bundles exclude `CSC-MH-01`/`CSC-2026`).
   - Entering Operator Workspace or signing in resets wizard state and clears `?session=` URL state; Assisted Intake session IDs, steps, and `X-Session-Token`s live strictly in `sessionStorage` and are purged alongside `sahayata_session_id` on Sign Out so kiosk sessions never cross between operators and citizens. Any `401` across operator views (`onAuthExpired`) returns cleanly to sign-in.
   - Inside **Case Queue** (`HelperConsole.tsx`), each left-pane case card displays server-computed `conflict_count` and `eligible_count` triage pills plus `Citizen`/`CSC Operator` origin badges. **Detail Mismatch Resolver** clears superseded fields to `null` and executes in-place `evaluateSchemes(..., mode: 'csc_operator', operator_override: true)` while preserving `raw_input_text` and `already_held_doc_ids`.
   - **Citizen Handout** renders the full Applicant Profile Summary grid, actionable scheme cards (with `INELIGIBLE` tucked into a `print:hidden` disclosure), Risk Warnings, and an embedded **Office-by-Office Document Checklist** with live status updates and a `"Generate Document Checklist"` CTA when `GET /api/readiness/{session_id}` returns `404`.

6. **Rule Audit (`GET /api/eval/benchmark`, `POST /api/eval/benchmark/run`)**
   - Operator-authenticated (`401` otherwise) benchmark dashboard reading the latest persisted `eval_runs` row (`run=false`) or running the `12`-persona (`84`-check) benchmark (`run=true` / `POST`), displaying `100%` (`84/84 scheme checks across 12 sample profiles`), checklist completeness, missing/conflict handling, separated `Expected Outcome` and `Audit Result` (`Pass` / `Fail`) columns, and failure `notes` diagnostics in `QualityScorecard.tsx`.
