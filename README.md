# Sahayata Guide (`sahayata-scheme-assistant`) — Plain-Language Scheme Discovery & Application Readiness Assistant

**Team:** Hacksters | **Track:** Incursion 2027 - Glass Wall (`GW-2`)  
**Safeguard:** *Guidance only - not a guarantee of official approval.*

---

## 1. Overview & Hybrid Neuro-Symbolic Architecture

GW-2 helps citizens and Common Service Centre (CSC) operators discover eligible welfare schemes, resolve missing or conflicting facts, flag pre-submission rejection risks (unseeded Aadhaar-bank accounts, dormant bank accounts, expired certificates, demographic mismatches), and generate a deduplicated, office-grouped document checklist with critical-path wait times.

```text
Plain-Language Input (en / hi / mr)
  │
  ▼
[AI Language Layer: Gemini 3.5 Flash-Lite + LangGraph + PydanticAI]
  │  Extracts draft profile + structured contradictions (never decides eligibility)
  ▼
[Human-in-the-Loop Review Gate]  ──(confirmed=true)──▶ [Deterministic Symbolic Core]
                                                          ├── 4-State Rule Engine (ELIGIBLE / INELIGIBLE / INCOMPLETE / CONFLICT)
                                                          ├── Pre-Submission Risk Scanner
                                                          └── NetworkX Document Dependency DAG (Critical Path)
```

---

## 2. Setup, Test & Run Commands

```bash
git clone https://github.com/sahilgawande1905-droid/sahayata-scheme-assistant.git
cd sahayata-scheme-assistant
```

### Backend Setup & Run (Windows PowerShell 5.1)
```powershell
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env   # Add your GOOGLE_API_KEY
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### Frontend Setup & Run (Windows PowerShell 5.1)
```powershell
cd frontend
npm install
npm run dev                   # Runs Vite dev server on http://localhost:5173 (proxies /api -> :8000)
npm run build                 # Type-checks (tsc) and outputs production bundle to frontend/dist/
```

### Backend & Frontend Setup (Linux / macOS Bash)
```bash
# Backend
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # Add your GOOGLE_API_KEY
python -m pytest -v
uvicorn app.main:app --reload --port 8000

# Frontend (in a second terminal)
cd frontend
npm install
npm run dev
```

### Verified Counts
- **7** dated welfare schemes (`IGNWPS`, `IGNOAPS`, `STATE_POST_MATRIC_SCHOLARSHIP`, `PMAY_G`, `PM_KISAN`, `PMMVY`, `YUVA_SKILL_STIPEND`)
- **13** document nodes with prerequisite DAG & critical-path wait times
- **12** synthetic citizen personas (**84** scheme-level eligibility checks, `100.0%` benchmark accuracy)
- **3** separate `synthetic_application_records` (`APP_REC_08`, `APP_REC_09`, `APP_REC_CLEAN`)
- **88** passing `pytest` tests across `test_personas.py`, `test_edge_cases.py`, `test_compliance_audit.py`, and `test_security_audit.py`

### Repository Structure & Documentation
```text
sahayata-scheme-assistant/
├── backend/
│   ├── app/                  # FastAPI entrypoint, routes, config, SQLite DB & seed, schemas, AI/rule/DAG/risk/benchmark services
│   ├── tests/                # test_personas.py, test_edge_cases.py, test_compliance_audit.py, test_security_audit.py
│   ├── .env.example          # Safe placeholder template (never commit .env)
│   └── requirements.txt
├── data/                     # Local SQLite database (data/gw2.db, gitignored)
├── docs/
│   ├── API_CONTRACT.md       # Endpoint request/response schemas, X-Session-Token & validation rules
│   ├── ARCHITECTURE.md       # 3-tier Hybrid Neuro-Symbolic architecture & data flow
│   ├── AUDIT_REPORT.md       # Initial audit + post-fix status
│   ├── DB_SCHEMA.md          # SQLite DDL for all 6 tables
│   ├── ENGINEERING_GUARDRAILS.md # Neuro-symbolic guardrails & AI safety rules
│   └── SECURITY_SOC_AUDIT.md # OWASP & AI-safety hardening audit
├── frontend/
│   ├── src/                  # React + TypeScript + Tailwind + i18next (en/hi/mr) UI
│   ├── .env.example          # Optional VITE_API_BASE_URL override template
│   ├── index.html            # Inline SVG favicon + fonts
│   └── package.json          # i18next ^27.2.17 (0 runtime vulnerabilities)
├── .gitignore
├── LICENSE                   # MIT License
└── README.md
```

---

## 3. Data Sources, How Synthetic Data Was Generated & myScheme Alignment (Guideline 03)

- **Data Sources:** All 7 schemes, 13 documents, 12 synthetic citizen personas, and 3 `synthetic_application_records` are **synthetic rule snapshots modeled on public `myScheme` guidelines** — not a live government feed.
- **How Synthetic Data Was Generated:** No organizer dataset was provided for Track GW-2; all rules, documents, personas, and application records were self-built deterministically in [backend/app/db/seed.py](backend/app/db/seed.py) and [backend/app/services/benchmark_runner.py](backend/app/services/benchmark_runner.py):
  - **Scheme Rules (`schemes` table):** Authored as dated JSON clause arrays (`clause_id`, `field`, `operator`, `value`, `effective_date`, `discretionary`, `rule_text`) modeled on published `myScheme` eligibility criteria.
  - **Document DAG (`documents_dag` table):** Authored as 13 common Indian welfare documents with synthetic `avg_wait_days`, `fees_inr`, `issuing_office`, and prerequisite edges (`DOC_AADHAAR` -> `DOC_DOMICILE` -> `DOC_CASTE_CERT`, etc.).
  - **Synthetic Personas (`SYNTH_PERSONA_01`–`SYNTH_PERSONA_12`):** Constructed to cover all 4 evaluation states (`ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, `CONFLICT`), near-miss numeric gaps, discretionary clauses, state-domicile filtering, and multi-scheme shared-certificate deduplication.
  - **Separate Application Records (`synthetic_application_records` table):** Linked via `application_record_id` (`APP_REC_08`, `APP_REC_09`, `APP_REC_CLEAN`) to model pre-submission DBT/certificate risks (`AADHAAR_UNSEEDED`, `BANK_ACCOUNT_INACTIVE`, `EXPIRED_CERTIFICATE`, `DEMOGRAPHIC_MISMATCH`) separately from citizen profile attributes.

### myScheme Alignment & Real-World Simplifications

| Scheme (`scheme_id`) | Modeled Rule Snapshot | Real-World Simplification (Deferred to Official Portal) |
| :--- | :--- | :--- |
| **`IGNWPS` / `IGNOAPS`** (NSAP) | Age bounds (`40–79` / `>=60`), BPL card, `IGNWPS` widow & `<= INR 1,00,000` income | NSAP dual-pension exclusivity (cannot draw both IGNWPS & IGNOAPS simultaneously) is deferred to official sanction verification. |
| **`PMAY_G`** | Rural residence, no pucca house, `<= INR 1,80,000` annual income (`INR 15,000/month`), discretionary Gram Sabha priority | Replaces the 10/13 SECC deprivation/exclusion parameters with a simplified `<= INR 1,80,000` income cap + Gram Sabha flag. |
| **`PM_KISAN`** | Farmer occupation, cultivable land ownership, non-income-tax payer | Detailed institutional landholding, former/serving constitutional post-holder, and professional-body exclusions are consolidated into the non-taxpayer check. |
| **`PMMVY`** | Female, pregnant/lactating, `age >= 19`, `<= INR 8,00,000` annual income | PMMVY 2.0 birth-order limits (1st child / 2nd girl child) and 270-day LMP/registration timing rules are deferred to Anganwadi/PHC verification. |
| **`YUVA_SKILL_STIPEND`** (MMYKPY-modeled) | Maharashtra domicile, `age 18–35`, unemployed, `<= INR 3,00,000` income, discretionary skill-center seat | Minimum educational qualification tiers (12th pass / ITI / diploma / graduate stipend slabs) under MMYKPY are simplified into district skill-center enrollment. |
| **`STATE_POST_MATRIC_SCHOLARSHIP`** | Maharashtra domicile, student, `age 16–30`, `<= INR 2,50,000` income, `SC/ST/OBC/EWS`, discretionary `>= 75%` attendance | Consolidates department-specific scholarship sub-schemes and tuition/maintenance slab calculations into one representative state rule set. |

- **Assumptions & Limitations:**
  - **Document estimates:** `avg_wait_days` and `fees_inr` are representative synthetic estimates for critical-path demonstration.
  - **LLM intake is probabilistic:** Even with structured Pydantic schemas, an LLM can misinterpret colloquial phrasing; the mandatory `confirmed=true` Review Gate (`StrictBool`) mitigates this by requiring human verification before evaluation. (This system does **not** claim to eliminate hallucination risk.)
  - **Fallback regex limitations:** When offline or rate-limited, `_deterministic_rule_extract` covers common English, Hindi, Hinglish, and Marathi patterns but has narrower phrasing coverage than Gemini.
  - **Full-stack UI:** React + TypeScript + Vite + Tailwind CSS + `i18next` (`^27.2.17`, `en`/`hi`/`mr`) frontend is built in `frontend/` with Citizen Guided Wizard (`Step1TellUs`–`Step4VisitPlan`), `HelperConsole` (with `localStorage` `X-Session-Token` persistence and `409` `"Save as New Case Copy"` fallback), `QualityScorecard`, plain-language label mapping (`frontend/src/utils/labels.ts`), and `@media print` offline checklist.
- **Baseline Comparison:**
  - *Manual / static portal baseline:* Citizens read multi-page circulars per scheme, receive no cross-scheme document deduplication, no dependency ordering, and no pre-submission DBT risk check.
  - *GW-2 Symbolic Core:* Evaluates all 7 schemes deterministically with dated `clause_id` citations, isolates `INCOMPLETE`/`CONFLICT` cases without guessing (`100%` uncertain handling rate across synthetic personas), and computes the shortest critical-path document plan via `NetworkX`.

### Security & Production Hardening Roadmap
- **Implemented Protections (P0 Hardening):** Strict `ConfigDict(extra="forbid")` on all request models, `StrictBool` confirmation gate, strict `session_id`/`doc_id` regex bounds (`^[A-Za-z0-9_-]{2,64}$`), `raw_text` (`max_length=4000`) & `scheme_ids` (`max_length=25`) caps, per-session `X-Session-Token` overwrite guard (`403`/`409`) on confirmed sessions, pre-LLM & pre-SQLite PII redaction (`redact_pii`), `<citizen_input>` prompt delimiters, zero-tool PydanticAI agents, `_sanitize_extracted_profile()` & `_sanitize_llm_text()` (HTML/script stripping + `en`/`hi`/`mr` promise-phrase blocking), immutable `translate_verdicts()`, global JSON `500` exception handler, frontend `?session=` URL validation, and `i18next` upgraded to `^27.2.17` (`0` npm runtime vulnerabilities).
- **Deferred to Phase 3 Production Hardening:**
  1. User authentication & RBAC (prototype runs in unauthenticated local synthetic mode so Helper Console can inspect sample cases).
  2. Extracting SQL statements from `backend/app/api/routes.py` into a dedicated DB repository layer.
  3. Per-IP / per-session rate limiting (`slowapi` / API gateway) and retention TTL cleanup for `citizen_sessions`.
  4. HTTPS/TLS termination, strict `Content-Security-Policy` headers, disabling `/docs` & `--reload` in production, and pinning immutable Gemini model snapshots.

---

## 4. External Tools, Libraries, References & Model Migration (Guideline 05)

- **Libraries & Licenses:**
  - `fastapi`, `pydantic`, `pydantic-ai-slim`, `google-genai`, `langgraph`, `httpx`, `pytest`, `uvicorn` (MIT / Apache-2.0 / BSD-3-Clause)
  - `networkx` (BSD-3-Clause), `python-dotenv` (BSD-3-Clause)
- **Model Migration Note (`2026-12-01`):** `google:gemini-2.5-flash` was retired by Google for new API users (`404 NOT_FOUND`). The backend defaults `GEMINI_MODEL` to `google:gemini-3.5-flash-lite` via `backend/.env` (`backend/.env.example`).
- **Cited Research References:**
  - Gupta, S. (2017), *"Perils of the Paperwork"* (J-PAL)
  - Scroll.in / Artha India Research Advisors on India's fragmented welfare & Aadhaar-seeding exclusion
  - Additional deck context references: Indus Action (2026), ACM FAccT (2026), JEP (2025)
- **Repository License:** [MIT](./LICENSE)
