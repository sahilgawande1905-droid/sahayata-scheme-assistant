# Sahayata Guide — Security & AI-Safety Audit Report

**Audit Date:** 2027-01-02  
**Overall Status:** **Verified & Hardened** *(Dual-Portal Local Application with Operator Auth & Closed Session IDOR)*  
**Standards Referenced:** OWASP Top 10:2025 (`A01`–`A10`), OWASP Top 10 for LLM Applications 2026 (`LLM01`–`LLM10`), Neuro-Symbolic Guardrails ([docs/ENGINEERING_GUARDRAILS.md](./ENGINEERING_GUARDRAILS.md))

---

## 1. Executive Summary

All critical security, input-validation, role-boundary, session-ownership, and AI-safety controls have been implemented and verified by `112/112` passing `pytest` tests across `5` test suites (`17` persona, `29` edge, `33` compliance, `23` security, `10` operator auth tests), `0` approval-promise violations across `backend/app/` and `frontend/src/`, `0` tracked `.env` or `*.db*` files, `0` dev operator credential strings in production `frontend/dist/assets/*.js`, and `npm audit --omit=dev` (`0` vulnerabilities):

- **Input & Schema Hardening:** `ConfigDict(extra="forbid")` on all top-level request models (`IntakeExtractRequest`, `EvaluateRequest`, `ReadinessDagRequest`, `ReadinessUpdateRequest`, `DraftSessionUpdateRequest`, `OperatorLoginRequest`) and `CitizenProfileStrict`, `StrictBool` on `EvaluateRequest.confirmed` and `operator_override`, bounded `raw_text` (`1..4000`), `scheme_ids` (`<=25`), `already_held_doc_ids` (`<=50`), regex-validated `session_id`/`doc_id` (`^[A-Za-z0-9_-]{2,64}$`), and a 20-second `AbortController` timeout on frontend `requestJson` (`client.ts`).
- **CSC Operator Auth & Closed IDOR (`backend/app/core/auth.py`, `routes.py`):** Stateless HMAC-SHA256 Bearer tokens (`8`-hour `TOKEN_TTL_SECONDS = 28800`) authenticate CSC operators using constant-time `secrets.compare_digest` verification against `SAHAYATA_OPERATOR_ID`, `SAHAYATA_OPERATOR_PASSCODE`, and `SAHAYATA_OPERATOR_SECRET` (overridable via environment; local dev hints strictly scoped to `import.meta.env.DEV` in `OperatorLogin.tsx` so Vite tree-shakes `CSC-MH-01`/`CSC-2026` out of `frontend/dist/`).
  - Operator-only endpoints (`GET /api/operator/me`, `GET /api/sessions`, `GET /api/eval/benchmark`, `POST /api/eval/benchmark/run`) reject unauthenticated callers with `401`.
  - Session read endpoints (`GET /api/sessions/{session_id}`, `GET /api/readiness/{session_id}`) require valid `csc_operator` Bearer auth OR matching citizen `X-Session-Token` (`401` missing, `403` wrong token).
  - Expired or invalid `Authorization: Bearer ...` headers fail fast with `401` via `_ensure_valid_operator_header` across all endpoints.
  - Only an authenticated `csc_operator` setting `operator_override: true` on `POST /api/evaluate` can modify a confirmed profile in place (`raw_input_text`, `session_token`, and `already_held_doc_ids` preserved); citizen callers attempting `operator_override: true` still receive `409 Conflict`.
  - Server-side `mode` (`"csc_operator"` vs `"citizen"`) is derived from verified Bearer auth, never trusted from client JSON.
- **Session Ownership, State Integrity & Kiosk Token Isolation:** Constant-time `secrets.compare_digest` checks on `X-Session-Token` protect citizen sessions and readiness checklists (`POST /api/readiness/dag`, `PATCH /api/readiness/{session_id}/{doc_id}`, `PATCH /api/sessions/{session_id}/draft`). `POST /api/intake/extract` fails fast (`403`) before invoking `run_intake_pipeline` for unauthorized draft targets and returns `409` (`"Confirmed session cannot be re-extracted; start a new draft session."`) for authorized owners on confirmed sessions. On shared kiosks (`App.tsx`, `client.ts`), operator Assisted Intake sessions and `X-Session-Token` entries are stored exclusively in `sessionStorage` and purged alongside `sahayata_session_id` upon sign-out so zero tokens leak into citizen `localStorage`.
- **AI Safety, PII Redaction & DB Hygiene:** `redact_pii()` scrubs 12-digit IDs, emails, and Indian mobile numbers before Gemini calls or SQLite storage; `_strip_prompt_delimiter_tags()` strips `<citizen_input>` / `</citizen_input>` tags from untrusted input before wrapping in `<citizen_input>` delimiters for zero-tool PydanticAI agents; `_sanitize_extracted_profile()` enforces `CitizenProfileStrict` bounds; `_sanitize_llm_text()` strips HTML/script tags and blocks expanded approval-promise phrases (`will receive`, `assured`, `sanctioned`, `मंजूर`, `निश्चित`, `खात्री`) across `en`/`hi`/`mr` while preserving negated disclaimers; `translate_verdicts()` keeps deterministic verdicts, citations, and `failed_clauses` immutable; and SQLite connections use `WAL` mode + `busy_timeout = 5000` and close before `await`ing external LLM calls.
- **Supply Chain & Runtime Error Hygiene:** `i18next` upgraded to `^27.2.17` (`0` runtime vulnerabilities); CORS explicitly allows `Authorization` and `X-Session-Token` headers (`main.py`); global FastAPI exception handler returns JSON `500` with `MANDATORY_DISCLAIMER` and hides tracebacks/file paths; inline SVG favicon prevents `/favicon.ico` `404` console noise.

---

## 2. Hardening Verification Matrix

| Control Area | OWASP / Safety Ref | Implementation Module | Verification Status |
| :--- | :--- | :--- | :---: |
| **CSC Operator Auth & Token Signing** | `A07:2025` | Stdlib HMAC-SHA256 Bearer tokens, `secrets.compare_digest` credentials/signature check, `401` fail-fast on expiry (`auth.py`, `routes.py`), dev cred tree-shaking (`OperatorLogin.tsx`) | **VERIFIED** (`test_operator_auth.py` — 10 tests, empty grep in `frontend/dist/assets/*.js`) |
| **Role Boundaries & Closed IDOR** | `A01:2025` | `require_operator` on `/api/sessions` & `/api/eval/benchmark*`; `_authorize_session_access` on `/api/sessions/{id}` & `/api/readiness/{id}`; `operator_override` restricted to operator Bearer (`routes.py`) | **VERIFIED** (`test_unauthenticated_read_*`, `test_wrong_session_token_*`, `test_citizen_cannot_use_operator_override_*`) |
| **Mass Assignment & Schema Strictness** | `A05:2025`, `A06:2025` | `ConfigDict(extra="forbid")` on all 6 request models + `CitizenProfileStrict` (`contracts.py`) | **VERIFIED** (`test_extra_keys_forbidden_*`) |
| **Confirmation Gate Type Safety** | `A06:2025` | `confirmed: StrictBool` (`contracts.py`), `confirmed is True` (`routes.py`) | **VERIFIED** (`test_confirmation_gate_rejects_type_confusion`) |
| **Payload, Bounds & Timeout Hygiene** | `A06:2025`, `LLM06:2026` | `raw_text` (`1..4000`), `scheme_ids` (`<=25`), `already_held_doc_ids` (`<=50`), `AI_TIMEOUT_SECONDS = 15.0`, frontend 20s `AbortController` timeout (`client.ts`), SQLite `WAL` + close-before-`await` (`database.py`, `routes.py`) | **VERIFIED** (`test_oversized_raw_text_50k_rejected`, `test_huge_scheme_ids_list_handled_cleanly`) |
| **Session ID Validation & Ownership** | `A01:2025` | Regex `^[A-Za-z0-9_-]{2,64}$` + constant-time `X-Session-Token` (`403`/`409`) on intake, evaluate, draft patch, `POST /api/readiness/dag`, and `PATCH /api/readiness/{session_id}/{doc_id}` (`routes.py`), frontend token forwarding (`client.ts`), `sessionStorage` operator isolation & `?session=` guard (`App.tsx`) | **VERIFIED** (`test_malicious_session_id_rejected`, `test_existing_session_overwrite_blocked_without_ownership`, `test_session_token_enforcement_on_readiness_and_intake_draft`, `test_confirmed_session_intake_extract_*`) |
| **SQL Injection Protection** | `A05:2025` | Parameterized `?` bindings across all SQL queries + `PRAGMA foreign_keys = ON;` | **VERIFIED** (`test_sqli_doc_id_parameterized_and_safe`) |
| **Checklist Sync & Refresh Idempotency** | `A01:2025` | Bidirectional sync between `already_held_doc_ids_json` and `readiness_tracker` (`routes.py`), preserving `IN_PROGRESS`/`BLOCKED`/`OBTAINED` across refreshes | **VERIFIED** (`test_readiness_refresh_preserves_is_completed`, `test_edge_cases.py`) |
| **Pre-LLM & Pre-DB PII Scrubbing** | `LLM02:2026`, `A04:2025` | `redact_pii()` masks 12-digit IDs, emails, and 10-digit mobile numbers before LLM & SQLite (`ai_intake.py`, `routes.py`) | **VERIFIED** (`test_pii_scrubbed_before_gemini_sqlite_and_logs`) |
| **Prompt Isolation & Zero Agency** | `LLM01:2026`, `LLM03:2026` | `_strip_prompt_delimiter_tags()` + `<citizen_input>` delimiters + zero-tool PydanticAI agents (`ai_intake.py`) | **VERIFIED** (`test_prompt_injection_mocked_llm_cannot_auto_approve_or_inject_extra_fields`, `test_citizen_input_tag_stripping_and_promise_phrase_filtering`) |
| **LLM Output & Verdict Immutability** | `LLM07:2026`, `LLM10:2026` | `_sanitize_extracted_profile()`, `_sanitize_llm_text()` (strips HTML/tags like `<script>alert(1)</script>` & `<img src=x onerror=alert(1)>`, blocks promise words while preserving negated disclaimers), immutable `translate_verdicts()` | **VERIFIED** (`test_mocked_llm_*`, `test_mocked_translate_verdicts_*`, `test_citizen_input_tag_stripping_and_promise_phrase_filtering`) |
| **Global Error & Build Hygiene** | `A02:2025`, `A10:2025` | Global JSON `500` handler (`main.py`), CORS restricted to `localhost:5173`/`3000`, `0` XSS DOM sinks (`frontend/src/`), `0` secrets in `frontend/dist/` | **VERIFIED** (`test_unhandled_500_hides_traceback_and_filepath`) |
| **Frontend Dependency CVEs** | `A03:2025` | `i18next` upgraded to `^27.2.17` (`frontend/package.json`) | **VERIFIED** (`npm audit --omit=dev` -> `0` vulnerabilities) |

---

## 3. Architecture & Separation-of-Concerns Summary

- **Presentation (`frontend/src/`):** Strictly separates the public Citizen Portal (`Step 1`–`Step 4`, `Layout.tsx`) from the authenticated CSC Operator Workspace (`OperatorLogin.tsx`, Case Queue `HelperConsole.tsx`, Assisted Intake, Rule Audit `QualityScorecard.tsx`). All HTTP calls go through `frontend/src/api/client.ts`; zero hardcoded scheme rules or raw `DOC_` identifiers leak in citizen-facing display copy (`Step2ConfirmDetails.tsx` maps `DOC_INCOME_CERT`, `DOC_CASTE_CERT`, and `DOC_DOMICILE` checkboxes behind localized document names); `frontend/src/utils/labels.ts` maps schema fields, values, decimal-safe currency, and near-miss gaps into plain `en`/`hi`/`mr` labels across `235` keys per locale.
- **Neuro-Symbolic Boundary (`backend/app/services/`):** `ai_intake.py` never accesses SQLite and cannot assign eligibility verdicts; `rule_evaluator.py`, `dag_planner.py`, and `risk_scanner.py` are purely deterministic and data-driven from SQLite (`data/gw2.db`).
- **Structural Notes:** `frontend/src/App.tsx` manages dual-portal routing, `sessionStorage` isolation for operators, and citizen reload recovery cleanly; `backend/app/api/routes.py` executes parameterized SQL inline rather than through a separate repository module.

---

## 4. Remaining Production Hardening (Hosted Multi-Tenant Deployment)

While single-tenant CSC operator authentication, role/ownership authorization, and kiosk session isolation are enforced, hosted multi-operator deployment should additionally add:

1. **Multi-Operator Identity Provider & Secret Management:** Replace the shared local operator ID/passcode (`SAHAYATA_OPERATOR_ID` / `SAHAYATA_OPERATOR_PASSCODE`) with per-operator accounts via OIDC/IdP, audit-log `operator_id` per action, and fail closed at startup if `SAHAYATA_OPERATOR_SECRET` uses the default dev key outside development.
2. **Database Repository Layer & TTL Cleanup:** Extract SQL queries out of `backend/app/api/routes.py` into a dedicated DB repository layer and enforce retention TTL cleanup on `citizen_sessions`.
3. **Rate Limiting & Edge Hardening:** Add per-IP/session rate limiting on `/api/operator/login`, `/api/intake/extract`, and `/api/eval/benchmark/run`, terminate HTTPS/TLS, configure strict `Content-Security-Policy` headers, disable `/docs` & `--reload`, and pin immutable Gemini model snapshots.
4. **Python Supply-Chain Scanning:** Run `pip-audit` in CI alongside `npm audit --omit=dev`.
