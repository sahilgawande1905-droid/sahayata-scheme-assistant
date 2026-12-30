# GW-2 Brutal Evidence-Based Audit Report

> **Post-Fix Status (2026-12-30):** All P0/P1 items from this initial 2026-12-27 audit have since been resolved:
> - `frontend/` React + TypeScript + Vite + Tailwind + `i18next` (`^27.2.17`, `0` npm vulnerabilities) UI built and verified across **`10/10` live headless Edge Playwright flows** (including `@media print`, `F5` reload recovery, `en`/`hi`/`mr` toggle, `localStorage` `X-Session-Token` + `409` `"Save as New Case Copy"` fallback in `HelperConsole.tsx`, Quality Scorecard with `0` leaked `DOC_` strings, and `?session=` URL guard).
> - `GEMINI_MODEL` updated to `google:gemini-3.5-flash-lite`, `readiness_tracker` & `citizen_sessions` GET/PATCH endpoints added, state filtering enforced in `seed.py`, `CitizenProfileStrict` validation enforced, and `README.md` + `LICENSE` + `frontend/.env.example` added.
> - **Test Suite (`88 passed`):** `test_personas.py`, `test_edge_cases.py`, `test_compliance_audit.py` (renamed from `test_audit_strict.py`), and `test_security_audit.py`. See [docs/SECURITY_SOC_AUDIT.md](SECURITY_SOC_AUDIT.md) for the security, SoC & AI-safety hardening status and deferred Phase 3 items.

**Audit Date:** 2026-12-27  
**Target Repository:** `sahayata-scheme-assistant`  
**Audit Sources:**
- (A) Hackathon Rules & GW-2 Spec (`Incursion2027_Track4_Glass_Wall.pdf`, pages 4, 8, 9)
- (B) Submitted Deck Claims (`hacksters.pptx` — not present in workspace; audited against all enumerated slide claims from Slides 2–8)
- (C) Locked Internal Docs (`docs/ENGINEERING_GUARDRAILS.md`, `docs/ARCHITECTURE.md`, `docs/DB_SCHEMA.md`, `docs/API_CONTRACT.md`)

---

## 1. Executive Verdict

**VERDICT: BLOCKED (NOT READY FOR DEMO OR REACT INTEGRATION)**

The deterministic Python rule engine, NetworkX DAG planner, and Risk Scanner core are solid on happy-path inputs, **but the system is currently blocked on multiple P0/P1 failures**:
1. **No frontend exists (`frontend/` is empty)** — violating the core "web application" requirement.
2. **Live Gemini AI is dead in production (`ai_mode: "fallback"` on every request)** — `google:gemini-2.5-flash` is retired (`404 ModelNotFoundError`) and fails after 3.02s.
3. **Database persistence for checklist progress (`readiness_tracker`) and sessions (`citizen_sessions`) is write-only** — there is no `GET` or `PATCH` endpoint to read/update checklist progress or reload a session across visits.
4. **State schemes do not filter by `state`** — `seed.py` has zero `state` rules, so citizens in Maharashtra and Karnataka get identical verdicts on "State" schemes.
5. **String numbers crash `/api/evaluate` with HTTP 500** (`TypeError: '<=' not supported between instances of 'str' and 'int'`).
6. **Zero documentation of data sources, assumptions, limitations, baseline comparisons, or tool/library licenses** (no `README.md`).

### Verdict Summary Counts
| Verdict | Count |
| :--- | :---: |
| `PASS` | 16 |
| `PARTIAL` | 11 |
| `FAIL` | 14 |
| `NOT_BUILT` | 6 |
| `UNVERIFIED_LIVE` | 1 |

*(Note: `UNVERIFIED_LIVE` applies to Gemini live multilingual extraction/translation, which could not be verified live because `google:gemini-2.5-flash` returns HTTP 404.)*

---

## 2. Blocker Table (P0 / P1 / P2)

| Priority | Issue | Exact Location | Concrete Failure Impact |
| :---: | :--- | :--- | :--- |
| **P0** | **Live Gemini model retired (`404 NOT_FOUND`)** | `backend/app/services/ai_intake.py:18` (`MODEL_NAME = "google:gemini-2.5-flash"`) | Every live `/api/intake/extract` call burns ~3.0s, throws `ModelNotFoundError (404)`, and drops to regex fallback. |
| **P0** | **Frontend completely missing** | `frontend/` (0 files) | Fails GW-2 Guideline 02 ("Build a web application") and all UI deliverables (Citizen Wizard, CSC Console, Review Gate UI, Printable Checklist, Scorecard). |
| **P0** | **No `readiness_tracker` read/update API** | `backend/app/api/routes.py:126-182` | `readiness_tracker` is written on `POST /api/readiness/dag` (`routes.py:155-174`) but **never read or updated**. Checklist progress cannot persist across visits. |
| **P0** | **HTTP 500 on string numeric inputs** | `backend/app/services/rule_evaluator.py:109-127`, `backend/app/schemas/contracts.py:42` | Passing `"annual_income_inr": "45000"` in `confirmed_profile` crashes `actual <= expected` with unhandled `TypeError` (HTTP 500). |
| **P0** | **State schemes ignore `state` field** | `backend/app/db/seed.py:216-306`, `436-492` | `STATE_POST_MATRIC_SCHOLARSHIP` and `YUVA_SKILL_STIPEND` have no `state` rule clause. `Maharashtra` vs `Karnataka` vs `None` all return `ELIGIBLE`. |
| **P1** | **Typo keys silently corrupt `/api/evaluate` to `INCOMPLETE`** | `backend/app/schemas/contracts.py:24,42` | `confirmed_profile: dict[str, Any]` accepts `{"annual_income": 45000}` with HTTP 200 instead of 422, silently marking income `MISSING`. |
| **P1** | **Unknown `scheme_ids` return HTTP 200 empty DAG** | `backend/app/services/dag_planner.py:21-25`, `routes.py:143-151` | `POST /api/readiness/dag` with `{"scheme_ids": ["FAKE_999"]}` returns `200 OK` with `total_unique_docs: 0`. |
| **P1** | **Benchmark does not report checklist completeness or uncertain/conflict rate** | `backend/app/services/benchmark_runner.py:156-215` | `eval_runs` only computes `passed_personas / total_personas` (100% on 11 personas). No checklist completeness metric, no isolated `INCOMPLETE`/`CONFLICT` rate, and only checks `expected_statuses` subset (not all 7 schemes). |
| **P1** | **No assisted-mode (`mode`) support in API** | `backend/app/schemas/contracts.py:27-46`, `routes.py` | No `mode` field (`citizen` vs `csc_operator`) exists in requests, DB schema, or behavior. |
| **P1** | **No `README.md` / Guideline 03 & 05 disclosures** | Repo root (missing `README.md`) | Missing data sources, synthetic assumptions, limitations, baseline comparisons (Guideline 03), and external tool/AI/library license disclosures (Guideline 05). |
| **P1** | **`citizen_sessions` is write-only** | `backend/app/api/routes.py:39-61,93-112` | Sessions are inserted/updated in SQLite (`routes.py:39,93`) but there is no `GET /api/sessions/{session_id}` to resume a session or load multi-turn state from DB. |
| **P2** | **No structured conflict diffs or dedicated near-miss gap object** | `backend/app/services/rule_evaluator.py:180-191` | Conflicts exist (`field_a`, `value_a`, `field_b`, `value_b`, `reason`), but multi-turn intake contradictions are plain strings (`list[str]`) and near-miss gaps are concatenated into `plain_language_summary` rather than structured objects. |
| **P2** | **Hinglish & Devanagari Hindi/Marathi fallback gaps** | `backend/app/services/ai_intake.py:139-250` | Fallback regex misses Hinglish (`"Meri umar 65 saal hai..."` -> `age: None`) and Devanagari `"रुपये"` / `"उत्पन्न"` patterns when `GOOGLE_API_KEY` is absent or Gemini fails. |
| **P2** | **Repeated `GET /api/eval/benchmark` bloats `eval_runs`** | `backend/app/api/routes.py:186-210` | Default `run=true` inserts a new row into `eval_runs` on every GET call. |
| **P2** | **`git` repository not initialized** | Repo root (`fatal: not a git repository`) | `git status` exits with code 1; no commit history or `.gitignore` enforcement until `git init`. |

---

## 3. Full Compliance Matrix

### A. Hackathon Rules (`Incursion2027_Track4_Glass_Wall.pdf`)

| Rule / Requirement | Verdict | Evidence (`file:line` / Output) |
| :--- | :---: | :--- |
| **G02: Web application** | `NOT_BUILT` | `frontend/` directory is completely empty (`Get-ChildItem -Recurse -File -Path frontend` returned 0 files). |
| **G02: Dated scheme rules modeled on `myScheme` (central + state, filtered by `state`)** | `PARTIAL` | `seed.py:160-496` has 7 schemes with `effective_date` (`2023-04-01` to `2024-07-01`), but `myScheme` source IDs/URLs are not labeled and **0 schemes filter by `state`** (`test_state_filtering_differentiates_state_schemes` FAILED). |
| **G02: Synthetic citizen records AND separate synthetic application records** | `PARTIAL` | `benchmark_runner.py:10-153` has 11 synthetic personas (`SYNTH_PERSONA_01`..`11`), but application-risk fields (`income_cert_days_old`, `name_dob_mismatch`, `bank_account_status`) are inline dict keys on personas 08–09 rather than separate application records in DB. |
| **G02: Plain-language matching with "why you qualify"** | `PASS` | `rule_evaluator.py:148-206` returns per-clause `citations` (`clause_id`, `rule_text`, `effective_date`, `outcome`, `discretionary`) and `plain_language_summary`. |
| **G02: Prerequisite doc chains, dependencies, offices, wait times** | `PASS` | `seed.py:4-156` + `dag_planner.py:8-138` model 13 docs with `prerequisites_json`, `issuing_office`, `avg_wait_days`, `fees_inr`, and NetworkX critical-path DP. |
| **G02: Incomplete & conflicting info handled (never guesses/defaults to `False`)** | `PASS` | `rule_evaluator.py:98-100` returns `MISSING` when `None`/absent; `_detect_conflicts` (`rule_evaluator.py:6-87`) detects 6 conflict pairs. |
| **G02: Pre-submission rejection risk assessment** | `PASS` | `risk_scanner.py:4-42` checks all 4 risks (`AADHAAR_UNSEEDED`, `BANK_ACCOUNT_INACTIVE`, `EXPIRED_CERTIFICATE`, `DEMOGRAPHIC_MISMATCH`). |
| **G02: Application-readiness tracker persists across visits** | `FAIL` | `routes.py:155-174` writes to `readiness_tracker`, but no `GET` or `PATCH` endpoint exists (`GET /api/readiness/sess_persist` -> `404`). |
| **G02: Assisted-mode workflow (CSC operator / family helper)** | `FAIL` | No `mode` field in `contracts.py`, `routes.py`, or `database.py`. |
| **G02: Must-Show Demo metrics (eligibility accuracy, checklist completeness, uncertain/conflict handling)** | `FAIL` | `benchmark_runner.py:156-235` only computes persona-level `accuracy_pct`. Checklist completeness and uncertain/conflict rates are not computed or returned. |
| **G02: Non-promise rule & mandatory disclaimer on every endpoint** | `PASS` | `Select-String` across `backend/app/**/*.py` found zero promise words; only `config.py:14` (`"Guidance only - not a guarantee of official approval."`). Verified on all 4 endpoints in `test_disclaimer_ascii_clean_every_endpoint_and_language`. |
| **G03: Data sources, assumptions, limitations, baseline comparisons documented** | `FAIL` | No `README.md` exists; none of the 4 docs in `docs/` document synthetic assumptions, limitations, or baseline comparisons. |
| **G04: Zero real PII, secrets, live `.gov.in` scraping, or forbidden DBs** | `PASS` | Hygiene greps returned 0 matches for `bs4`, `selenium`, `playwright`, `scrapy`, `requests`, `.gov.in`, vector DBs, API key patterns, or 12-digit Aadhaar/10-digit phone numbers. |
| **G04: `.gitignore` coverage & `git` status** | `PARTIAL` | `.gitignore:1-9` covers `**/.env`, `*.db`, `backend/.venv/`, `frontend/node_modules/`, `frontend/dist/`, `**/__pycache__/`, `.pytest_cache/`. However, `git` is installed (`2.55.0.windows.5`) but **not initialized** (`fatal: not a git repository`). |
| **G05: External tools, AI models, and third-party licenses disclosed** | `FAIL` | No license file (`LICENSE`) or third-party tool/model/license disclosure exists in the repository. |

---

### B. PPT Claim-vs-Code Truth Table (`hacksters.pptx` Claims)

| Slide | Claim | Verdict | Evidence |
| :---: | :--- | :---: | :--- |
| **Slide 3** | Plain Q&A (no scheme names needed) | `PARTIAL` | `POST /api/intake/extract` (`routes.py:24-73`) accepts free text, but live Gemini fails (`404`) and fallback regex misses Hinglish/Marathi inputs. |
| **Slide 3** | Editable "Confirm Details" review gate enforced server-side | `PARTIAL` | Server-side gate enforced in `routes.py:78-82` (`confirmed is not True` -> `400`); editable UI is `NOT_BUILT`. |
| **Slide 3** | Honest 4-state decisions (`ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, `CONFLICT`), never guesses | `PASS` | `rule_evaluator.py:130-206` returns exact 4 states; `test_missing_vs_false_vs_none_across_all_7_schemes` passed. |
| **Slide 3** | Targeted follow-ups, ordered doc checklist with offices & wait times, risk warnings, disclaimer | `PASS` | `ai_intake.py:217-272`, `dag_planner.py:92-119`, `risk_scanner.py:4-42`, `config.py:14`. |
| **Slide 4** | AI strictly for language only (cannot mutate `status`, `clause_id`, `missing_fields`, `conflicts`) | `PASS` | `ai_intake.py:381-425` (`translate_verdicts`) only overwrites `plain_language_summary` by `scheme_id` key; verified by `test_translate_verdicts_cannot_mutate_status_or_citations`. (Note: PPT phrase "eliminating hallucination risk" is an overclaim when intake extraction uses an LLM.) |
| **Slide 4** | Single-file SQLite saving rules, sessions, conflicts, AND checklist progress across visits | `PARTIAL` | Single-file `data/gw2.db` (`config.py:10-12`) saves all 5 tables, but `citizen_sessions` and `readiness_tracker` have **no read/resume endpoints**. |
| **Slide 4** | Automated `pytest` suite, zero live scraping | `PASS` | 27 existing tests pass; zero scraping imports. |
| **Slide 5** | 1 certificate unlocking 3+ schemes + grouping by issuing office | `PASS` | Verified in `test_dag_shared_cert_4_schemes_and_critical_path_by_hand`: `DOC_INCOME_CERT` unlocks 4 schemes, grouped by `issuing_office`. |
| **Slide 5** | All 4 pre-submission risks + discretionary clauses flagged for official verification | `PASS` | `risk_scanner.py:11-40` + `rule_evaluator.py:194-195` (`"Note: Final approval includes a discretionary review clause."`). |
| **Slide 5** | Conflict structured side-by-side diffs & near-miss 1 vs 2+ gaps | `PARTIAL` | Rule conflicts return structured `{field_a, value_a, field_b, value_b, reason}` (`rule_evaluator.py:24-85`), but intake contradictions are unstructured strings (`ai_intake.py:195-198`) and near-miss gaps are plain text (`rule_evaluator.py:185`). |
| **Slide 5** | Bonuses: Citizen Wizard, CSC Console, `en`/`hi`/`mr` toggle, Printable Checklist, Scorecard | `NOT_BUILT` | All 5 UI views are `NOT_BUILT` (`frontend/` empty). Backend supports `en`/`hi`/`mr` template translation (`ai_intake.py:345-378`) and benchmark JSON (`routes.py:186`). |
| **Slide 6–7** | Zero real user data; single SQLite (no CWD bug); checklist persistence; Slide 7 benchmark metrics | `FAIL` | CWD DB path bug is fixed (`config.py:10-12` resolves `C:\Users\sahil\sahayata-scheme-assistant\data\gw2.db` from both root and `backend/`), **but** checklist persistence has no read/update API and Slide 7 metrics (`Checklist Completeness`, `Missing & Conflict Handling Rate`) are absent from `benchmark_runner.py`. |
| **Slide 8** | Phase 2/3 items not falsely claimed as built; source verification documented | `PARTIAL` | Code/docs do not falsely claim Phase 2/3 features, **but** PPT citations (Indus Action 2026, ACM FAccT 2026, JEP 2025) and source assumptions are undocumented in the repo. |

---

### C. Internal Guardrail & Contract Drift Audit

| Check | Verdict | Evidence |
| :--- | :---: | :--- |
| **`docs/DB_SCHEMA.md` DDL & `PRAGMA foreign_keys = ON;`** | `PASS` | `database.py:5-76` matches all 5 tables/columns/FKs; `database.py:74` executes `PRAGMA foreign_keys = ON;`. |
| **Table read/write completeness** | `FAIL` | `readiness_tracker` (`routes.py:155`) is **write-only** (never queried for status display/update). `citizen_sessions` (`routes.py:39,93`) is **write-only** (never read). |
| **Endpoint contract drift (`contracts.py` vs `API_CONTRACT.md`)** | `PARTIAL` | `contracts.py:37-38` adds `contradictions` and `ai_mode`, and `contracts.py:69-70` adds `risk_warnings` and `ai_mode` — these are missing from `docs/API_CONTRACT.md` examples. `API_CONTRACT.md:39` lists `disability_pct` which is not in `CitizenProfileSchema` or `ExtractedProfileSchema`. |
| **`CitizenProfileSchema` (`extra="allow"`) & typo key safety** | `FAIL` | `contracts.py:24` (`extra="allow"`) and `contracts.py:42` (`confirmed_profile: dict[str, Any]`) silently accept typo keys like `annual_income` (`test_evaluate_typo_key_rejected` returned 200 instead of 422). |
| **SQL injection & CORS** | `PASS` | All SQLite queries in `routes.py`, `seed.py`, `dag_planner.py`, `rule_evaluator.py`, `benchmark_runner.py` use `?` parameterized placeholders. `main.py:23-33` restricts CORS to `localhost:5173` and `localhost:3000`. |
| **Error handling (no raw 500 stack traces)** | `FAIL` | `test_rule_engine_negative_absurd_and_string_inputs` proved `"annual_income_inr": "45000"` causes an unhandled `TypeError` -> HTTP 500 in `rule_evaluator.py:115`. |
| **`backend/requirements.txt` vs `backend/.venv`** | `PASS` | All 10 packages in `backend/requirements.txt` are pinned (`==`) and match `pip list --format=freeze` in `backend/.venv`. |

---

## 4. Live Gemini Diagnosis

Executed 1 real (non-mocked) `POST /api/intake/extract` request against `TestClient(app)` with `GOOGLE_API_KEY` loaded from `backend/.env`:
- **`_has_valid_api_key()`:** `True`
- **HTTP Status:** `200`
- **Latency:** `3.02s`
- **Returned `ai_mode`:** `"fallback"`
- **Python Warning:**
  ```text
  DeprecatedModelWarning: Model 'google:gemini-2.5-flash' is deprecated by its provider, with a retirement date of 2026-12-01, from which it routes requests to 'gemini-3.5-flash-lite'. It recommends 'gemini-3.5-flash-lite' instead. See https://aistudio.google.com/docs/deprecations#gemini-2.5-flash-models
  ```
- **Exact Logged Exception (`logging.WARNING`):**
  ```text
  Gemini intake extraction failed (ModelNotFoundError: status_code: 404, model_name: gemini-2.5-flash, body: {'error': {'code': 404, 'message': 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-started).', 'status': 'NOT_FOUND'}}); falling back to deterministic extractor.
  ```
- **Root Cause:** `MODEL_NAME = "google:gemini-2.5-flash"` (`ai_intake.py:18`) is retired for new API users and returns HTTP 404 `NOT_FOUND` from Google's Gemini API, forcing every live request into deterministic fallback.

---

## 5. Exact Test & Hygiene Command Outputs

### Pytest Suite (`Set-Location backend; .\.venv\Scripts\python.exe -m pytest -v`)
- **Existing tests (`test_edge_cases.py` + `test_personas.py`):** **27 passed, 0 failed**
- **Adversarial audit suite (`test_audit_strict.py`):** **22 passed, 6 failed**
- **Combined total:** `6 failed, 49 passed, 1 warning in 7.49s`

Failed tests in `tests/test_audit_strict.py`:
1. `test_rule_engine_negative_absurd_and_string_inputs` — `assert 500 in (200, 422)` (`"annual_income_inr": "45000"` caused HTTP 500 `TypeError` in `rule_evaluator.py:115`).
2. `test_state_filtering_differentiates_state_schemes` — `AssertionError: assert ('ELIGIBLE' == 'INCOMPLETE' or 'ELIGIBLE' != 'ELIGIBLE')` (`STATE_POST_MATRIC_SCHOLARSHIP` ignores `state`).
3. `test_dag_empty_unknown_duplicate_scheme_ids` — `assert 200 in (400, 404, 422)` (`FAKE_999` returned `200 OK` with 0 docs).
4. `test_readiness_tracker_persistence_across_visits` — `assert 404 == 200` (`GET /api/readiness/sess_persist` does not exist).
5. `test_intake_hindi_marathi_hinglish_fallback` — `assert None == 65` (Hinglish `"Meri umar 65 saal hai..."` failed age extraction).
6. `test_evaluate_typo_key_rejected` — `assert 200 == 422` (typo key `annual_income` silently accepted).

### Repo Hygiene Checks
- **DB files on disk:** `C:\Users\sahil\sahayata-scheme-assistant\data\gw2.db (61440 bytes)` (single file; `DB_PATH` resolves identically from repo root and `backend/`).
- **Git check:** `git version 2.55.0.windows.5`; `git status` -> `fatal: not a git repository (or any of the parent directories): .git` (exit code 1).
- **Forbidden imports / `.gov.in` grep:** 0 matches.
- **PII / secret pattern grep:** 0 matches.
- **Non-promise wording grep:** Only `backend\app\core\config.py:14:MANDATORY_DISCLAIMER = "Guidance only - not a guarantee of official approval."`.

---

## 6. Honest Benchmark Audit (`benchmark_runner.py`)

- **Persona Count:** 11 synthetic personas (`SYNTH_PERSONA_01`–`SYNTH_PERSONA_11`).
- **Reported Accuracy:** `100.0%` (`11 / 11` passed).
- **Integrity Critique:**
  1. **Subset-only checking:** `benchmark_runner.py:168-171` only checks `persona["expected_statuses"]` (1–2 schemes on personas 02–11, 5 schemes on persona 01) rather than all 7 schemes. Across `11 * 7 = 77` scheme evaluations, only `16` (`20.8%`) are actually asserted.
  2. **Missing Demo Metrics:** `Checklist Completeness` (required by GW-2 Must-Show Demo & Slide 7) and `Missing & Conflict Handling Rate` (Slide 7) are **not computed** anywhere in `benchmark_runner.py`.
  3. **DB Bloat:** `GET /api/eval/benchmark` defaults to `run=true` (`routes.py:186`), inserting a new `eval_runs` row on every page load.
