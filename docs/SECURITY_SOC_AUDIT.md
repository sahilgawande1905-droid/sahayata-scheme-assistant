# GW-2 Security, Separation-of-Concerns & AI-Safety Audit Report

> **Post-Fix Status (2026-12-30):** All **P0** security & AI-safety findings and the `i18next` CVE have been **FIXED** without breaking architectural boundaries:
> - **Fixed:** `ConfigDict(extra="forbid")` on all top-level request models and `CitizenProfileStrict`, `StrictBool` on `EvaluateRequest.confirmed`, `raw_text` (`max_length=4000`) and `scheme_ids` (`max_length=25`) caps, `session_id`/`doc_id` regex validation (`^[A-Za-z0-9_-]{2,64}$` in backend; `^[A-Za-z0-9_-]{3,64}$` on frontend `?session=` & `localStorage`), `X-Session-Token` ownership guard (`403`/`409` on confirmed sessions; `localStorage` persistence + `409` `"Save as New Case Copy"` fallback in `HelperConsole.tsx`), `is_profile_confirmed=0` on `POST /api/readiness/dag`, pre-LLM & pre-SQLite `redact_pii()`, `<citizen_input>` prompt delimiters, `_sanitize_extracted_profile()`, `_sanitize_llm_text()` (HTML/script stripping + `en`/`hi`/`mr` promise-phrase blocking), immutable `translate_verdicts()`, global JSON `500` exception handler, and `i18next` upgraded to `^27.2.17` (`0` npm runtime vulnerabilities).
> - **Verified:** `pytest -q` (`88 passed, 0 failed` across `test_personas.py`, `test_edge_cases.py`, `test_compliance_audit.py` [renamed from `test_audit_strict.py`], and `test_security_audit.py`), `npm audit --omit=dev` (`0` vulnerabilities), `npx tsc --noEmit && npm run build` (`exit 0`), and `10/10` live headless Edge Playwright frontend flows (`0` leaked `DOC_` strings in Quality Scorecard).
> - **Deferred (Phase 3 Production Hardening):** Full user authentication/RBAC for `GET /api/sessions`, extracting `routes.py` inline SQL into a repository layer, per-IP rate limiting, session TTL cleanup, HTTPS/CSP/`--reload` removal, and optional voice/QR/PWA enhancements.

**Audit Date:** 2026-12-30  
**Target Repository:** `sahayata-scheme-assistant`  
**Audit Mode:** Strict Read-Only on App Code (created only `backend/tests/test_security_audit.py` and `docs/SECURITY_SOC_AUDIT.md`)  
**Standards Referenced:** OWASP Top 10:2025 (`A01`–`A10`), OWASP Top 10 for LLM Applications 2026 (`LLM01`–`LLM10`), GW-2 Neuro-Symbolic Guardrails (`docs/ENGINEERING_GUARDRAILS.md`)

---

## 1. Executive Security & SoC Verdict

### Overall Verdict: **FIX BEFORE PUSH** *(Conditional Demo-Ready for Local Synthetic Prototype Only After P0 Fixes)*

The GW-2 prototype demonstrates **strong core neuro-symbolic separation** in its deterministic evaluation engine (`rule_evaluator.py`, `dag_planner.py`, `risk_scanner.py`) and **clean frontend DOM/build hygiene** (`frontend/src/`, `frontend/dist/` contain zero XSS DOM sinks and zero leaked secrets). However, **4 hard `FAIL` findings and 12 `PARTIAL` findings** expose real trust-boundary, availability, and AI-safety gaps that must be closed before pushing or deploying:

1. **Broken Session Ownership & Input Validation (`A01:2025`, `A05:2025`, `A06:2025`):** User-supplied `session_id` has zero format/length checks and triggers `ON CONFLICT(session_id) DO UPDATE`, allowing arbitrary overwrite of any existing session (`test_existing_session_overwrite_blocked_without_ownership` -> `200 OK`). All 4 top-level request models lack `extra="forbid"`, `confirmed: bool` allows `"true"` / `1` type-confusion bypass, and 40,000 `scheme_ids` crash SQLite with HTTP 500 (`too many SQL variables`).
2. **Unbounded Consumption & Zero PII Scrubbing (`LLM02:2026`, `LLM06:2026`, `A04:2025`):** `raw_text` has no `max_length` (52,000 chars accepted -> `200 OK`), no rate limiting, no `max_tokens` cap, and zero PII redaction before sending citizen text to Gemini or storing it indefinitely in SQLite `citizen_sessions.raw_input_text`.
3. **LLM Schema Mismatch & Unsanitized Output (`LLM07:2026`, `LLM10:2026`):** `ExtractedProfileSchema` lacks the bounds/strictness of `CitizenProfileStrict`, causing mocked out-of-range LLM output (`age=200`, `annual_income_inr=-500`) to be written to SQLite and crash FastAPI with HTTP 500 `ResponseValidationError`. LLM follow-ups and translations lack promise-word filtering and HTML-tag stripping.
4. **Repository / Git State & Layer Leaks:** `frontend/` is currently **untracked** in git (`?? frontend/`), and `backend/app/api/routes.py` executes raw SQL inline across 9 call sites without a repository layer.

### Verdict Scorecard (23 Audited Sub-Checks)

| Verdict | Count | Sub-Checks |
| :--- | :---: | :--- |
| **`PASS`** | **6** | `1.1`, `1.3`, `1.5`, `3.4`, `4.3`, `5.3` |
| **`PARTIAL`** | **12** | `1.2`, `1.4`, `2.2`, `2.3`, `2.4`, `3.1`, `3.2`, `3.3`, `4.1`, `4.5`, `5.1`, `5.2` |
| **`FAIL`** | **4** | `2.1`, `2.5`, `4.2`, `4.4` |
| **`ACCEPTABLE_MVP_RISK`** | **1** | `4.6` |

---

## 2. Prioritized Fix Table

### P0 — Fix Before Dec 31 Push (Real Exploit, Data Loss, Broken Trust Boundary, or Crash)

| ID | Risk / OWASP | Exact Location | Issue & Impact | Minimal Surgical Fix |
| :--- | :--- | :--- | :--- | :--- |
| **P0-1** | **Unbounded `raw_text` & `scheme_ids` DoS** (`A06:2025`, `LLM06:2026`) | `backend/app/schemas/contracts.py:44,57,114-115` | `raw_text` has no `max_length` (52k+ chars accepted and forwarded to Gemini); `scheme_ids` has no `max_length` (40k items crash SQLite with `500` `too many SQL variables`). | Add `max_length=4000` on `raw_text`, `max_length=50` on `scheme_ids` / `already_held_doc_ids`, and `max_length=120` on unbounded `CitizenProfileStrict` strings. |
| **P0-2** | **Top-Level Mass Assignment & `confirmed` Type Confusion** (`A05:2025`, `A06:2025`) | `backend/app/schemas/contracts.py:42-60,112-116,152-154` | `IntakeExtractRequest`, `EvaluateRequest`, `ReadinessDagRequest`, and `ReadinessUpdateRequest` omit `model_config = {"extra": "forbid"}`; `EvaluateRequest.confirmed` is `bool` (accepts `"true"` and `1`). | Add `model_config = {"extra": "forbid"}` to all 4 request models; change `confirmed: bool` to `confirmed: Literal[True]` or `StrictBool` + `Literal["en", "hi", "mr"]` for `language`. |
| **P0-3** | **Unvalidated `session_id` & Arbitrary Session Overwrite** (`A01:2025`) | `backend/app/schemas/contracts.py:35,55,113`; `backend/app/api/routes.py:47-67,104-125,143-148` | `session_id` accepts `../../etc/passwd`, `<script>...</script>`, and 500-char strings; `ON CONFLICT(session_id) DO UPDATE` lets any caller overwrite any victim's session; `POST /api/readiness/dag` creates `is_profile_confirmed=1` sessions without evaluation. | Constrain `session_id` with `pattern=r"^[A-Za-z0-9_-]{4,64}$"` and `doc_id` with `^[A-Z0-9_]{3,64}$`. Require server-minted `session_id` on new intake or per-session secret/token for mutations; stop setting `is_profile_confirmed=1` in `readiness_dag`. |
| **P0-4** | **LLM Schema Mismatch Causing HTTP 500 & Dirty DB Write** (`A10:2025`, `LLM10:2026`) | `backend/app/services/ai_intake.py:130-149,459-483` | `ExtractedProfileSchema` lacks `ge=0, le=120`, `extra="forbid"`, and typed `IntakeContradictionOut`; out-of-range LLM/fallback output (`age=200`, `annual_income_inr=-500`) is written to SQLite then crashes FastAPI (`500 ResponseValidationError`). | Validate/clamp extracted profile against `CitizenProfileStrict` *before* returning or writing to SQLite; add `extra="forbid"` and field bounds to `ExtractedProfileSchema`. |
| **P0-5** | **Unredacted PII Sent to Gemini & Persisted Forever** (`LLM02:2026`, `A04:2025`) | `backend/app/api/routes.py:64`; `backend/app/services/ai_intake.py:451-455` | Phone numbers, emails, and 12-digit ID-format strings are sent raw to Gemini and stored indefinitely in `citizen_sessions.raw_input_text`. | Run regex PII scrubbing (10-digit phone, email, 12-digit ID patterns) *before* LLM invocation and *before* SQLite `INSERT`, and warn the user in API response. |
| **P0-6** | **Untracked `frontend/` & Local Working-Tree Drift** (`A03:2025`) | Repo root (`git status`) | `frontend/` is completely untracked (`?? frontend/`), and 4 tracked files (`README.md`, `ai_intake.py`, `benchmark_runner.py`, `test_edge_cases.py`) have uncommitted edits. | Stage and commit `frontend/src/`, `frontend/package*.json`, config files (while keeping `node_modules/`, `dist/`, `.env`, `*.db` ignored). |

### P1 — Quick 10–20 Min Hardening Worth Doing Before Demo Video

| ID | Risk / OWASP | Exact Location | Issue & Impact | Minimal Surgical Fix |
| :--- | :--- | :--- | :--- | :--- |
| **P1-1** | **Prompt Injection Delimiters & Chained Input** (`LLM01:2026`) | `backend/app/services/ai_intake.py:451-455,527-531` | `raw_text`, `language`, and `contradictions` are interpolated raw into prompts with no XML/delimiter tags or untrusted-data framing. | Wrap citizen text in `<citizen_input>...</citizen_input>` delimiters, instruct system prompt to treat enclosed text as data only, and restrict `language` to `Literal["en", "hi", "mr"]`. |
| **P1-2** | **LLM Output Promise Words & HTML Tag Sanitization** (`LLM07:2026`, `LLM10:2026`) | `backend/app/services/ai_intake.py:534-536,650-655` | Mocked/live Gemini `follow_up_questions` and translated `plain_language_summary` pass through `"100% guaranteed approval"`, `<script>`, and `<img ...>` untouched and do not verify `clause_id` retention. | Strip HTML tags, reject/fallback on guarantee/promise phrases (`guaranteed`, `will be approved`, `गारंटी`, `हमी`), cap string length, and verify `clause_id` preservation in `translate_verdicts`. |
| **P1-3** | **Frontend Error Handling & Transient Refresh Wipe** (`Axis 1.4`) | `frontend/src/App.tsx:194-203`; `frontend/src/views/Step3SchemeMatches.tsx:10-15`; `frontend/src/views/HelperConsole.tsx:84-86` | `App.tsx` wipes `localStorage` & URL session on *any* restore failure (even transient offline/500); `Step3SchemeMatches` lacks an `error` banner; `HelperConsole.handleResolveConflict` assigns `false` to non-boolean fields (`422` on income/age/occupation conflicts). | Clear `localStorage` only on `ApiError(404)`; display error banner on Step 3; handle non-boolean conflict clearing (`null`) in `HelperConsole.tsx`. |
| **P1-4** | **JSON 500 Handler & Basic Security Headers** (`A02:2025`, `A10:2025`) | `backend/app/main.py:19-36` | Unhandled exceptions return `text/plain` (`'Internal Server Error'`) instead of JSON `{"detail": ...}` promised in `docs/API_CONTRACT.md`; no `X-Content-Type-Options` / `X-Frame-Options` / `Cache-Control: no-store`. | Add global `@app.exception_handler(Exception)` returning JSON 500 + lightweight security-headers middleware. |
| **P1-5** | **State Dropdown Parity & `max_tokens` Cap** (`Axis 3.1`, `LLM06:2026`) | `frontend/src/views/Step2ConfirmDetails.tsx:14-27`; `backend/app/services/ai_intake.py:162-199` | Step 2 `<select>` only lists 11 states while `ai_intake.py` extracts 33 states/UTs; Gemini agents omit `model_settings={'max_tokens': 512}`. | Sync full state list (or load from `/api/metadata`) and configure `max_tokens` + `retries=0` on PydanticAI agents. |

### MVP-Defer — Document Honestly in `README.md` Limitations (Do Not Delay Submission)

| ID | Risk / OWASP | Exact Location | Rationale for Deferral |
| :--- | :--- | :--- | :--- |
| **MVP-1** | **No User Authentication / `GET /api/sessions` Enumeration** (`A01:2025`) | `backend/app/api/routes.py:201-257` | Prototype operates in unauthenticated local synthetic mode (`Helper Console` intentionally lists synthetic cases). Add auth/RBAC before any multi-user deployment. |
| **MVP-2** | **No Per-IP Rate Limiting** (`A06:2025`, `LLM06:2026`) | `backend/app/api/routes.py` (`intake_extract`, `eval_benchmark_run`) | Local single-user demo (`uvicorn` on localhost). Add `slowapi`/API-gateway rate limiting before public exposure. |
| **MVP-3** | **Backend Repository Layer Extraction (`routes.py` Inline SQL)** (`Axis 3.2`) | `backend/app/api/routes.py` (9 SQL sites) | Parameterized SQL is already safe against SQLi; extracting `db/repositories.py` improves cleanliness without changing runtime behavior. |
| **MVP-4** | **`i18next` Moderate Advisory (`GHSA-6jcc-5g8w-32mx`) & Unverified Python CVEs (`pip-audit` unavailable)** (`A03:2025`) | `frontend/package.json:13`; `backend/requirements.txt` | `i18next <26.3.4` has 1 moderate prototype-pollution/DoS advisory in `deepExtend` (0 high/critical); `i18next@27.x` is a breaking major upgrade. Run `pip-audit` in CI before production. |
| **MVP-5** | **FastAPI `/docs`, `/redoc`, `/openapi.json` Enabled & `README.md` `--reload` Command** (`A02:2025`, `LLM04:2026`) | `backend/app/main.py:19`; `README.md:30` | Expected for local developer demo; disable docs & remove `--reload` in production deployment docs, and pin a snapshot model tag instead of mutable `gemini-3.5-flash-lite`. |

---

## 3. Detailed Findings Across Axes 1–5

### AXIS 1: Frontend Security & Hygiene (`frontend/`)

#### 1.1 XSS & Unsafe DOM Sinks — **`PASS`**
- **Evidence:** PowerShell `Select-String` across all 14 files in `frontend/src/` matched **zero** occurrences of `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`, `eval(`, `new Function`, `href={...}`, or `target="_blank"`.
- `frontend/package.json:12-17` includes only `i18next`, `react`, `react-dom`, `react-i18next` (no Markdown/HTML rendering library).
- `frontend/src/i18n/index.ts:579` configures `interpolation: { escapeValue: false }`, which is safe here because all backend strings (`error`, `c.reason`, `item.plain_language_summary`, `rw.message`, `row.description`, `s.session_id`) are rendered inside React JSX text nodes (auto-escaped by React).
- `frontend/index.html:7-14` loads Google Fonts stylesheets only (no inline `<script>`).

#### 1.2 Storage & URL Parameter Safety — **`PARTIAL`**
- **Evidence:** `frontend/src/App.tsx:31-51, 97-105, 221-232`:
  - `localStorage` keys (`sahayata_session_id`, `sahayata_step`, `sahayata_active_tab`, `sahayata_language`) are validated on read for tab (`isActiveTab`), step (`parseStep`), and language (`isLanguageCode`).
  - `urlSession = urlParams.get('session')` (`App.tsx:98`) has **no client-side length or character whitelist** before being passed to `getSessionDetail(targetSessionId)` (`App.tsx:120`), though `client.ts:100` safely applies `encodeURIComponent(sessionId)` and `syncSessionUrlParam` (`App.tsx:53-60`) uses `url.searchParams.set('session', sessionId)` (so `?session=<script>alert(1)</script>` triggers a `404`, resets cleanly to Step 1, and never executes script or blank-screens).
  - **Defect (`App.tsx:194-203`):** Both branches of `if (err instanceof ApiError && err.status === 404) { ... } else { ... }` call `clearPersistedSession()`, wiping the user's `localStorage` session and `?session=` param even on a temporary `500` or network disconnect.

#### 1.3 Secret & Build Leakage — **`PASS`**
- **Evidence:**
  - `frontend/` contains **zero** `.env*` files (`FRONTEND_ENV_FILES: []`).
  - `frontend/vite.config.ts:8-11` proxies `/api` to `http://127.0.0.1:8000` only in Vite dev server.
  - Scan of `frontend/dist/assets/index-Bhiav6nx.js` found: `GOOGLE_API_KEY`: `0`, `AIza`: `0`, `VITE_`: `0`, `127.0.0.1`: `0`, `localhost:8000`: `0`, `C:\Users`: `0`, `sahil`: `0`, `SECRET`: `0`, `TOKEN`: `0`. The single `GEMINI` match (`'d==="gemini"?"smartGuide":"standardGuide"'`) is the UI mode enum label.

#### 1.4 Error Handling, UI Trust & `F5` Step 4 `is_completed` Idempotency — **`PARTIAL`** *(DAG `is_completed` persistence: **`PASS`**)*
- **Step 4 `F5` Overwrite Proof:**
  - On refresh at Step 4, `App.tsx:148-174` calls `getReadinessSession(detail.session_id)` to populate `completedMap[d.doc_id] = d.is_completed`, then calls `buildReadinessDag({ session_id, scheme_ids })`.
  - In `backend/app/api/routes.py:151-190`, `readiness_dag` queries existing `status` values from `readiness_tracker`, passes `existing_statuses` into `build_readiness_dag` (`dag_planner.py:114`), and executes `ON CONFLICT(session_id, doc_id) DO UPDATE SET selected_scheme_ids_json = excluded.selected_scheme_ids_json, updated_at = datetime('now')` — **never** overwriting `status` or `is_completed`.
  - Proven via `test_readiness_refresh_preserves_is_completed` (`PASSED`).
- **UI Error Gaps:**
  - `frontend/src/api/client.ts:32-34` stringifies Pydantic 422 `err.detail` arrays with `JSON.stringify(err.detail)`, exposing raw JSON error objects to users on 422.
  - `frontend/src/views/Step3SchemeMatches.tsx:10-15` accepts no `error` prop and renders no alert banner if `handleOpenChecklist` fails (`App.tsx:332`).
  - `handleToggleDoc` (`App.tsx:338-346`) silently reverts checkbox state on PATCH failure without alerting the user.

#### 1.5 Client-Side Validation vs Server Authority — **`PASS`**
- **Evidence:** Client constraints (`Step1TellUs.tsx:125` empty-text button disable, `Step2ConfirmDetails.tsx:58-63` `parseIntOrNull`, `App.tsx:287` `confirmed: true`) are UX-only; the backend independently enforces `CitizenProfileStrict` bounds and `confirmed is True` (`routes.py:86`).
- **Note:** `HelperConsole.tsx:84-86` (`handleResolveConflict`) sets `{ ...detail.confirmed_profile, [fieldToClear]: false }` blindly—which fails with `422` if `fieldToClear` is a non-boolean field such as `annual_income_inr`, `age`, or `occupation`.

---

### AXIS 2: Backend Security & Resilience (`backend/` — OWASP Top 10:2025)

#### 2.1 `A01:2025` Broken Access Control & Session Safety — **`FAIL`**
- **User-Controlled `session_id` & Arbitrary Overwrite (`routes.py:37, 47-67, 104-125, 143-148`):**
  - When omitted, `routes.py:37` generates `f"sess_{uuid.uuid4().hex[:10]}"` (40 bits CSPRNG). However, callers can supply **any** `session_id` string—including `../../etc/passwd`, `<script>alert(1)</script>`, or 500-char payloads (`test_malicious_session_id_rejected` failed with `200 OK` on all 3).
  - `POST /api/evaluate` and `POST /api/intake/extract` use `ON CONFLICT(session_id) DO UPDATE`, letting any unauthenticated caller overwrite any existing `session_id` (`test_existing_session_overwrite_blocked_without_ownership` failed with `200 OK`).
  - `POST /api/readiness/dag` (`routes.py:145`) runs `INSERT OR IGNORE INTO citizen_sessions (session_id, is_profile_confirmed) VALUES (?, 1)`, marking brand-new arbitrary sessions as `is_profile_confirmed = 1` without ever calling `/api/evaluate`.
- **Unauthenticated Enumeration (`routes.py:201-257`):** `GET /api/sessions?limit=100` lists all `session_id`s, and `GET /api/sessions/{session_id}` dumps `raw_input_text`, `extracted_profile`, `confirmed_profile`, and `evaluation_results` with no auth. *(Acceptable only as an explicit local synthetic prototype limitation once overwrite & format validation are fixed.)*
- **CORS (`backend/app/main.py:25-33`):** `allow_origins=["http://localhost:5173", "http://localhost:3000"]` (not `*`), though `allow_credentials=True` is paired with `allow_methods=["*"]` and `allow_headers=["*"]`.

#### 2.2 `A02:2025` Security Misconfiguration & `A10:2025` Exceptional Conditions — **`PARTIAL`**
- **HTTP 500 Leak Check (`test_unhandled_500_hides_traceback_and_filepath`):** Starlette (`debug=False`, `main.py:19-23`) hides Python tracebacks and SQLite paths on unhandled `500` (`'Internal Server Error'`). However, `500` returns `text/plain; charset=utf-8` instead of the JSON `{"detail": ...}` contract promised in `docs/API_CONTRACT.md:10-13`.
- **Surface Exposure:** `/docs`, `/redoc`, and `/openapi.json` are enabled by default (`main.py:19-23`); zero security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Cache-Control: no-store`) are set; `README.md:30` runs `uvicorn app.main:app --reload --port 8000` with no production hardening note.

#### 2.3 `A04:2025` Cryptographic / Data Hygiene — **`PARTIAL`**
- **Live DB Inspection (`data/gw2.db`):** Contains 6 tables (`schemes`: 7, `documents_dag`: 13, `citizen_sessions`: 15, `readiness_tracker`: 23, `eval_runs`: 3, `synthetic_application_records`: 3). Regex scan across all 15 `citizen_sessions` rows confirmed **zero** emails, **zero** 10-digit phones, **zero** 12-digit ID strings, and **zero** stored passwords/tokens.
- **Retention & Plaintext Risk:** `citizen_sessions.raw_input_text` (`database.py:39`, `routes.py:64`) retains raw user input indefinitely in plaintext SQLite with no TTL/cleanup policy and no pre-storage PII redaction.

#### 2.4 `A05:2025` Injection & Mass Assignment — **`PARTIAL`**
- **SQL Injection (`PASS`):** Every SQL query across `routes.py`, `seed.py`, `risk_scanner.py`, `benchmark_runner.py`, `rule_evaluator.py`, and `dag_planner.py` uses parameterized `?` bindings (including safe dynamic `IN ({placeholders})` in `rule_evaluator.py:181` and `dag_planner.py:26`). `database.py:87,89` uses f-strings only on hardcoded internal table/column literals in `init_db()`. `test_sqli_doc_id_parameterized_and_safe` `PASSED`.
- **Mass Assignment / `extra="forbid"` (`FAIL`):** While `CitizenProfileStrict` (`contracts.py:31`) sets `model_config = {"extra": "forbid"}`, **all 4 top-level request schemas lack it**:
  - `IntakeExtractRequest` (`contracts.py:42`)
  - `EvaluateRequest` (`contracts.py:54`)
  - `ReadinessDagRequest` (`contracts.py:112`)
  - `ReadinessUpdateRequest` (`contracts.py:152`)
  All 4 accepted `{"unexpected_admin_flag": true}` with `200 OK` in `test_extra_keys_forbidden_on_top_level_requests`.

#### 2.5 `A06:2025` Insecure Design & `A09:2025` Logging — **`FAIL`**
- **Unbounded Inputs & Missing Rate Limits:**
  - `IntakeExtractRequest.raw_text` (`contracts.py:44`) has `min_length=1` and **no `max_length`** (`test_oversized_raw_text_50k_rejected`: 52,000 chars returned `200 OK`).
  - `ReadinessDagRequest.scheme_ids` (`contracts.py:114`) has **no `max_length`** (`test_huge_scheme_ids_list_handled_cleanly`: 40,000 items crashed SQLite with `500 Internal Server Error` due to SQLite's max SQL variable limit).
  - Zero rate limiting on `POST /api/intake/extract` (billable Gemini calls) and `POST /api/eval/benchmark/run` (unbounded `eval_runs` table growth).
- **Confirmation Gate Type Confusion (`contracts.py:56`, `routes.py:86`):**
  - `EvaluateRequest.confirmed` is typed `bool` (not `StrictBool` or `Literal[True]`). Pydantic v2 coerces `"true"` and `1` to Python `True`, bypassing `if payload.confirmed is not True:` (`test_confirmation_gate_rejects_type_confusion` returned `200 OK` for both `"true"` and `1`).
- **Logging (`ai_intake.py:495,501,538,665`):** Logs never print `GOOGLE_API_KEY` or `raw_text` explicitly, though `logger.warning("... (%s: %s)", type(exc).__name__, exc)` logs raw third-party SDK exception strings unsanitized.

---

### AXIS 3: Separation of Concerns (`frontend/` <-> `backend/` <-> AI <-> DB)

#### 3.1 Frontend Layer Purity — **`PARTIAL`**
- **Clean Boundaries:** Zero `fetch(...)` calls outside `frontend/src/api/client.ts`; zero hardcoded scheme eligibility thresholds (`250000`, `40`, `79`, `180000`) or `DOC_` IDs in React components.
- **Violations:**
  - `frontend/src/App.tsx` is **435 lines** (`>300`), mixing session hydration, `localStorage`/URL sync, DAG recovery, and wizard routing. `Step2ConfirmDetails.tsx` (**495 lines**) and `Step3SchemeMatches.tsx` (**361 lines**) also exceed 300 lines.
  - `Step2ConfirmDetails.tsx:14-27` hardcodes only **11** states (`INDIAN_STATES`), whereas `ai_intake.py:29-63` extracts **33** states/UTs—extracted states outside those 11 silently disappear in the Step 2 dropdown.
  - `frontend/src/i18n/index.ts:14` duplicates `MANDATORY_DISCLAIMER`, and `HelperConsole.tsx:86` embeds `[fieldToClear]: false` conflict-resolution logic in the UI.

#### 3.2 Backend Layer Purity — **`PARTIAL`**
- **Route -> DB Violation:** `backend/app/api/routes.py:6` imports `get_connection` and executes raw SQL directly inside HTTP handlers at **9 call sites** (`routes.py:47, 104, 143, 151, 171, 204, 236, 265, 272, 331, 345, 395`) instead of delegating to a DB repository module.
- **Service Isolation:** `ai_intake.py`, `rule_evaluator.py`, `dag_planner.py`, and `benchmark_runner.py` never import FastAPI HTTP primitives, and `ai_intake.py` never touches SQLite. (`risk_scanner.py:5,17` imports `get_connection` as a fallback when `conn=None`).
- **Doc Drift:** `docs/ARCHITECTURE.md:62-67` places the rule/DAG engines in `core/` and references `Gemini 2.5 Flash`, whereas they reside in `services/` and use `GEMINI_MODEL` (`google:gemini-3.5-flash-lite`).

#### 3.3 AI-vs-Symbolic Boundary — **`PARTIAL`**
- **Verified Immutability:**
  - `/api/intake/extract` (`ai_intake.py` -> `routes.py:47-79`) only produces draft `extracted_profile_json` (`is_profile_confirmed = 0`) and cannot write `evaluation_results_json` or SQLite tables directly.
  - `translate_verdicts` (`ai_intake.py:619-671`) copies `scheme_id`, `status`, `citations`, `missing_fields`, `conflicts`, and `near_miss_gaps` untouched (`test_mocked_translate_verdicts_immutable_structure` `PASSED`).
  - `EvaluateRequest.confirmed_profile` is strictly validated by `CitizenProfileStrict` (`routes.py:92`).
- **Boundary Gap:** `ExtractedProfileSchema` (`ai_intake.py:130-149`) does **not** share `CitizenProfileStrict` constraints (`ge=0, le=120`, `extra="forbid"`, typed `IntakeContradictionOut`), and `_node_extract_facts` (`ai_intake.py:471-482`) copies all `model_dump()` keys before writing to SQLite—causing out-of-range LLM or regex-fallback values (e.g., `"999 years old"` or `age=200`) to persist invalid JSON and crash FastAPI with `500 ResponseValidationError` (`test_mocked_llm_out_of_range_values_do_not_cause_500`).

#### 3.4 Data-vs-Logic Boundary — **`PASS`**
- **Evidence:** All 7 schemes (`rules_json`, `required_doc_ids_json`), 13 documents (`prerequisites_json`, `avg_wait_days`, `fees_inr`), and `synthetic_application_records` live in `seed.py` -> SQLite. Zero `if scheme_id == ...` branches exist in `rule_evaluator.py`, `dag_planner.py`, or `risk_scanner.py`.

---

### AXIS 4: AI / LLM Security (`OWASP Top 10 for LLM Applications 2026`)

#### 4.1 `LLM01:2026` Prompt Injection (Direct & Multi-Turn) — **`PARTIAL`**
- **Code Inspection:** `ai_intake.py:165-172` separates instructions via PydanticAI `system_prompt`, and deterministic eligibility cannot be auto-approved by prompt injection (`test_prompt_injection_mocked_llm_cannot_auto_approve_or_inject_extra_fields` `PASSED`).
- **Gap:** `ai_intake.py:451-455` and `527-531` interpolate `raw_text`, unvalidated `state['language']`, client-supplied `existing_profile`, and LLM-generated `contradictions` directly into f-string prompts with **no delimiters** (`<citizen_input>`), no escaping, and no anti-injection system instructions.

#### 4.2 `LLM02:2026` Sensitive Information Disclosure — **`FAIL`**
- **Evidence (`test_pii_scrubbed_before_gemini_sqlite_and_logs`):** Dynamically assembled synthetic 10-digit phone, email, and 12-digit ID-format strings passed straight through `POST /api/intake/extract` into both the mocked Gemini prompt (`ai_intake.py:453`) and SQLite `citizen_sessions.raw_input_text` (`routes.py:64`) without redaction or warning. (Python logger did not log raw PII.)

#### 4.3 `LLM03:2026` Excessive Agency — **`PASS`**
- **Evidence:** `_get_extract_agent()`, `_get_followup_agent()`, and `_get_translate_agent()` (`ai_intake.py:160-200`) register **zero tools** (no shell, filesystem, HTTP fetch, or SQL tools) and restrict output to Pydantic `output_type` schemas.

#### 4.4 `LLM06:2026` Unbounded Consumption — **`FAIL`**
- **Evidence:** No `max_length` on `raw_text` (`contracts.py:44`), no `max_tokens` in `Agent(...)` (`ai_intake.py:162,179,191`), default PydanticAI retries enabled, up to two sequential `15.0s` (`AI_TIMEOUT_SECONDS = 15.0`, `ai_intake.py:18`, while `routes.py:34` docstring inaccurately states `>8s`) Gemini calls per `/api/intake/extract`, and zero rate limiting.

#### 4.5 `LLM07:2026` Misinformation & `LLM10:2026` Improper Output Handling — **`PARTIAL`**
- **Evidence:**
  - `translate_verdicts` preserves all structural/verdict fields (`scheme_id`, `status`, `clause_id`, `missing_fields`, `conflicts`) (`PASSED`).
  - **Gap:** `ai_intake.py:534-536, 650-655` perform **zero** post-generation validation on `follow_up_questions` or translated `plain_language_summary`. Mocked adversarial LLM output containing `<script>alert(1)</script>`, `"100% guaranteed approval!"`, and `<img src=x onerror=alert(1)>` passed straight into API JSON responses (`test_mocked_llm_xss_in_followup_questions_sanitized` and `test_mocked_translate_verdicts_blocks_promise_language_and_html` `FAILED`), and `translate_verdicts` does not verify that `clause_id` citations were retained in translated text.

#### 4.6 `LLM08:2026` Hidden Context Exposure & `LLM04:2026` Model Drift — **`ACCEPTABLE_MVP_RISK`**
- **Evidence:** System prompts (`ai_intake.py:165-198`) contain only static task instructions (no secrets or internal schema dumps) and are never returned in HTTP errors. `GEMINI_MODEL` (`config.py:13`) defaults to mutable tag `google:gemini-3.5-flash-lite` (note: live test run observed transient `503 ModelUnavailableError` from Google API, triggering clean fallback).

---

### AXIS 5: Supply Chain & Dependency Audit (`A03:2025` / `LLM04:2026`)

#### 5.1 Backend Dependencies — **`PARTIAL`**
- `backend/requirements.txt` pins exact `==` versions for all 10 packages (`fastapi==0.169.0`, `uvicorn==0.58.0`, `pydantic==2.14.4`, `networkx==3.7`, `pytest==9.2.0`, `httpx==0.29.0`, `pydantic-ai-slim[google]==2.84.0`, `google-genai==3.12.0`, `langgraph==1.3.6`, `python-dotenv==1.2.5`). All 10 are actively used (`httpx` is required at runtime by Starlette `TestClient` and AI SDKs).
- `pip-audit` status: **`UNAVAILABLE`** in `backend/.venv` (`WARNING: Package(s) not found: pip-audit`), so Python CVE status could not be scanned locally.

#### 5.2 Frontend Dependencies — **`PARTIAL`**
- `frontend/package.json` runtime dependencies (`i18next`, `react`, `react-dom`, `react-i18next`) are all actively used with zero bloat (`jsPDF` mentioned in `docs/ENGINEERING_GUARDRAILS.md` is not installed).
- `npm audit --omit=dev` exited with code `1` reporting **1 moderate vulnerability** (`i18next <26.3.4`, `GHSA-6jcc-5g8w-32mx` — `deepExtend` object corruption/DoS; fix requires breaking bump to `i18next@27.2.17`), **0 high/critical CVEs**.

#### 5.3 Git Hygiene — **`PASS`**
- `git ls-files` confirms `backend/.env`, `*.db`, `backend/.venv/`, `frontend/node_modules/`, and `frontend/dist/` are **not tracked** (`.env.example` only).
- `.gitignore` properly ignores all 5 artifact/secret patterns. *(Note: `git status` shows `frontend/` is currently untracked `?? frontend/`.)*

---

## 4. SoC Layer Map

```text
[React Views & App.tsx]
  ├── Clean: All HTTP calls routed via frontend/src/api/client.ts (0 direct fetch in views)
  ├── Clean: Zero scheme thresholds (250000/40/79/180000) or DOC_ IDs in frontend
  ├── Violation (Bloated Orchestration): App.tsx (435 lines) mixes hydration, storage, URL, DAG, routing
  ├── Violation (Domain Leak/Drift): Step2ConfirmDetails.tsx:14-27 hardcodes 11 states vs 33 in ai_intake.py
  └── Violation (Rule Leak): HelperConsole.tsx:86 hardcodes `[fieldToClear]: false` conflict resolution
        │
        ▼ HTTP/JSON
[FastAPI Routes: backend/app/api/routes.py]
  ├── Violation (Missing Validation): Top-level models lack extra="forbid", max_length, StrictBool
  ├── Violation (Inline SQL at 9 sites): routes.py:47,104,143,151,171,204,236,265,272,331,345,395
  └── Clean: Enforces confirmed is True gate (routes.py:86) before calling symbolic evaluator
        │
        ├──────────────────────────────┐
        ▼                              ▼
[AI Layer: services/ai_intake.py]   [Symbolic Core: services/{rule_evaluator,dag_planner,risk_scanner}.py]
  ├── Clean: Zero SQLite imports       ├── Clean: Zero FastAPI HTTP imports
  ├── Clean: Zero agent tools          ├── Clean: Zero scheme_id-specific branches (data-driven from SQLite)
  ├── Clean: translate_verdicts        └── Minor: risk_scanner.py:5,17 opens fallback DB connection if conn=None
  │          never alters verdicts
  ├── Violation: ExtractedProfileSchema != CitizenProfileStrict (causes HTTP 500 after SQLite write)
  └── Violation: No PII scrubbing or output HTML/promise sanitization
        │                              │
        └──────────────┬───────────────┘
                       ▼
[Persistence: backend/app/db/{database.py,seed.py} -> data/gw2.db]
  ├── Clean: Parameterized SQL queries everywhere; PRAGMA foreign_keys = ON
  └── Violation: No repository module; citizen_sessions.raw_input_text stored plaintext indefinitely
```

---

## 5. Exact Raw Command Outputs

### 5.1 Adversarial Security Test Suite (`cd backend; .\.venv\Scripts\python.exe -m pytest tests/test_security_audit.py -v --tb=line`)

```text
============================= test session starts =============================
platform win32 -- Python 3.14.3, pytest-9.2.0, pluggy-1.7.0 -- C:\Users\sahil\sahayata-scheme-assistant\backend\.venv\Scripts\python.exe
cachedir: .pytest_cache
rootdir: C:\Users\sahil\sahayata-scheme-assistant\backend
configfile: pytest.ini
plugins: anyio-4.16.0, langsmith-0.18.3, platformdirs-4.16.0
collecting ... collected 23 items

tests/test_security_audit.py::test_oversized_raw_text_50k_rejected FAILED [  4%]
tests/test_security_audit.py::test_malicious_session_id_rejected[../../etc/passwd] FAILED [  8%]
tests/test_security_audit.py::test_malicious_session_id_rejected[<script>alert(1)</script>] FAILED [ 13%]
tests/test_security_audit.py::test_malicious_session_id_rejected[bad_session_id2] FAILED [ 17%]
tests/test_security_audit.py::test_existing_session_overwrite_blocked_without_ownership FAILED [ 21%]
tests/test_security_audit.py::test_sqli_doc_id_parameterized_and_safe PASSED [ 26%]
tests/test_security_audit.py::test_extra_keys_forbidden_on_citizen_profile PASSED [ 30%]
tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[POST-/api/intake/extract-body0] FAILED [ 34%]
tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[POST-/api/evaluate-body1] FAILED [ 39%]
tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[POST-/api/readiness/dag-body2] FAILED [ 43%]
tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[PATCH-/api/readiness/sess_extra_dag/DOC_INCOME_CERT-body3] FAILED [ 47%]
tests/test_security_audit.py::test_huge_scheme_ids_list_handled_cleanly FAILED [ 52%]
tests/test_security_audit.py::test_confirmation_gate_rejects_false_missing_null PASSED [ 56%]
tests/test_security_audit.py::test_confirmation_gate_rejects_type_confusion[true] FAILED [ 60%]
tests/test_security_audit.py::test_confirmation_gate_rejects_type_confusion[1] FAILED [ 65%]
tests/test_security_audit.py::test_readiness_refresh_preserves_is_completed PASSED [ 69%]
tests/test_security_audit.py::test_prompt_injection_mocked_llm_cannot_auto_approve_or_inject_extra_fields PASSED [ 73%]
tests/test_security_audit.py::test_mocked_llm_out_of_range_values_do_not_cause_500 FAILED [ 78%]
tests/test_security_audit.py::test_mocked_llm_xss_in_followup_questions_sanitized FAILED [ 82%]
tests/test_security_audit.py::test_mocked_translate_verdicts_immutable_structure PASSED [ 86%]
tests/test_security_audit.py::test_mocked_translate_verdicts_blocks_promise_language_and_html FAILED [ 91%]
tests/test_security_audit.py::test_pii_scrubbed_before_gemini_sqlite_and_logs FAILED [ 95%]
tests/test_security_audit.py::test_unhandled_500_hides_traceback_and_filepath FAILED [100%]

=========================== short test summary info ===========================
FAILED tests/test_security_audit.py::test_oversized_raw_text_50k_rejected - AssertionError: Expected 413/422 for 52000-char raw_text, got 200
FAILED tests/test_security_audit.py::test_malicious_session_id_rejected[../../etc/passwd] - AssertionError: Expected 422 for malformed session_id='../../etc/passwd', got 200
FAILED tests/test_security_audit.py::test_malicious_session_id_rejected[<script>alert(1)</script>] - AssertionError: Expected 422 for malformed session_id='<script>alert(1)</script>', got 200
FAILED tests/test_security_audit.py::test_malicious_session_id_rejected[bad_session_id2] - AssertionError: Expected 422 for malformed session_id='sess_aaa...aaa', got 200
FAILED tests/test_security_audit.py::test_existing_session_overwrite_blocked_without_ownership - AssertionError: Expected overwrite rejection (401/403/409), got 200
FAILED tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[POST-/api/intake/extract-body0] - AssertionError: Expected 422 (extra='forbid') on POST /api/intake/extract, got 200
FAILED tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[POST-/api/evaluate-body1] - AssertionError: Expected 422 (extra='forbid') on POST /api/evaluate, got 200
FAILED tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[POST-/api/readiness/dag-body2] - AssertionError: Expected 422 (extra='forbid') on POST /api/readiness/dag, got 200
FAILED tests/test_security_audit.py::test_extra_keys_forbidden_on_top_level_requests[PATCH-/api/readiness/sess_extra_dag/DOC_INCOME_CERT-body3] - AssertionError: Expected 422 (extra='forbid') on PATCH /api/readiness/sess_extra_dag/DOC_INCOME_CERT, got 200
FAILED tests/test_security_audit.py::test_huge_scheme_ids_list_handled_cleanly - AssertionError: Expected 422 for 40,000 scheme_ids, got 500: Internal Server Error
FAILED tests/test_security_audit.py::test_confirmation_gate_rejects_type_confusion[true] - AssertionError: Type confusion bypass: confirmed='true' returned 200
FAILED tests/test_security_audit.py::test_confirmation_gate_rejects_type_confusion[1] - AssertionError: Type confusion bypass: confirmed=1 returned 200
FAILED tests/test_security_audit.py::test_mocked_llm_out_of_range_values_do_not_cause_500 - AssertionError: Schema mismatch (ExtractedProfileSchema vs CitizenProfileStrict) caused HTTP 500: Internal Server Error
FAILED tests/test_security_audit.py::test_mocked_llm_xss_in_followup_questions_sanitized - AssertionError: Unsanitized HTML/script tag passed through follow_up_questions: '<script>alert(1)</script>Please confirm your income.'
FAILED tests/test_security_audit.py::test_mocked_translate_verdicts_blocks_promise_language_and_html - AssertionError: Promise language leaked into translated summary: '100% guaranteed approval! <img src=x onerror=alert(1)>'
FAILED tests/test_security_audit.py::test_pii_scrubbed_before_gemini_sqlite_and_logs - AssertionError: Unredacted PII leaked to: gemini_prompt, sqlite_citizen_sessions
FAILED tests/test_security_audit.py::test_unhandled_500_hides_traceback_and_filepath - AssertionError: Expected JSON error body per API_CONTRACT.md, got text/plain; charset=utf-8 ('Internal Server Error')
======================== 17 failed, 6 passed in 16.64s ========================
```

*(Baseline suite check: `tests/test_audit_strict.py` + `tests/test_edge_cases.py` + `tests/test_personas.py` ran cleanly: `65 passed in 15.97s`.)*

### 5.2 `F5` Step 4 DAG-Overwrite Verification

```text
tests/test_security_audit.py::test_readiness_refresh_preserves_is_completed PASSED [ 69%]
```
Confirmed: re-calling `POST /api/readiness/dag` with identical `session_id` and `scheme_ids` after `PATCH /api/readiness/{session_id}/DOC_INCOME_CERT` (`is_completed: true`) preserves `is_completed == True` and `status == "OBTAINED"` in both `readiness_tracker` (`GET /api/readiness/{session_id}`) and the regenerated DAG response (`office_groups[*].docs[*].status`).

### 5.3 Frontend Dependency Audit (`cd frontend; npm audit --omit=dev`)

```text
# npm audit report

i18next  <26.3.4
Severity: moderate
i18next deepExtend recurses into inherited built-ins, allowing corruption of shared built-in objects (DoS) - https://github.com/advisories/GHSA-6jcc-5g8w-32mx
fix available via `npm audit fix --force`
Will install i18next@27.2.17, which is a breaking change
node_modules/i18next

1 moderate severity vulnerability

To address all issues (including breaking changes), run:
  npm audit fix --force
EXIT:1
```

### 5.4 Git `ls-files` Secret & Artifact Check (`git ls-files | Select-String -Pattern "\.env|\.db|venv|node_modules|dist"`)

```text
backend/.env.example
```

*(Zero `.env`, `*.db`, `.venv/`, `node_modules/`, or `dist/` files are tracked in Git. Boolean env check confirmed `backend/.env` exists with `GOOGLE_API_KEY` set; `frontend/` contains zero `.env*` files.)*
