# Sahayata Guide — Security & AI-Safety Audit Report

**Audit Date:** 2026-12-30  
**Overall Status:** **Verified & Hardened** *(Local Synthetic Prototype)*  
**Standards Referenced:** OWASP Top 10:2025 (`A01`–`A10`), OWASP Top 10 for LLM Applications 2026 (`LLM01`–`LLM10`), Neuro-Symbolic Guardrails ([docs/ENGINEERING_GUARDRAILS.md](./ENGINEERING_GUARDRAILS.md))

---

## 1. Executive Summary

All critical security, input-validation, session-integrity, and AI-safety controls have been implemented and verified by `23` dedicated adversarial tests in `backend/tests/test_security_audit.py` (within the `88/88` passing `pytest` suite) and `npm audit --omit=dev` (`0` vulnerabilities):

- **Input & Schema Hardening:** `ConfigDict(extra="forbid")` on all top-level request models and `CitizenProfileStrict`, `StrictBool` on `EvaluateRequest.confirmed`, bounded `raw_text` (`1..4000`), `scheme_ids` (`<=25`), `already_held_doc_ids` (`<=50`), and regex-validated `session_id`/`doc_id` (`^[A-Za-z0-9_-]{2,64}$`).
- **Session Ownership & State Integrity:** `X-Session-Token` guards confirmed profiles against unauthorized overwrites (`403` on `/api/intake/extract`, `409` on `/api/evaluate`), `POST /api/readiness/dag` initializes unconfirmed sessions (`is_profile_confirmed = 0`) and preserves existing `is_completed` progress across refreshes, and `HelperConsole.tsx` handles cross-tab tokens via `localStorage` with a `409` `"Save as New Case Copy"` fallback.
- **AI Safety & PII Redaction:** `redact_pii()` scrubs 12-digit IDs, emails, and Indian mobile numbers before Gemini calls or SQLite storage; citizen text is isolated in `<citizen_input>` delimiters for zero-tool PydanticAI agents; `_sanitize_extracted_profile()` enforces `CitizenProfileStrict` bounds; `_sanitize_llm_text()` strips HTML/script tags and blocks approval-promise phrases across `en`/`hi`/`mr`; `translate_verdicts()` keeps deterministic verdicts and citations immutable.
- **Supply Chain & Runtime Error Hygiene:** `i18next` upgraded to `^27.2.17` (`0` runtime vulnerabilities); global FastAPI exception handler returns JSON `500` with `MANDATORY_DISCLAIMER` and hides tracebacks/file paths; inline SVG favicon prevents `/favicon.ico` `404` console noise.

---

## 2. Hardening Verification Matrix

| Control Area | OWASP / Safety Ref | Implementation (`file:line` / Module) | Verification Status |
| :--- | :--- | :--- | :---: |
| **Mass Assignment & Schema Strictness** | `A05:2025`, `A06:2025` | `ConfigDict(extra="forbid")` on all 4 request models + `CitizenProfileStrict` (`contracts.py`) | **VERIFIED** (`test_extra_keys_forbidden_*`) |
| **Confirmation Gate Type Safety** | `A06:2025` | `confirmed: StrictBool` (`contracts.py`), `confirmed is True` (`routes.py`) | **VERIFIED** (`test_confirmation_gate_rejects_type_confusion`) |
| **Payload & List Bounds (DoS Prevention)** | `A06:2025`, `LLM06:2026` | `raw_text` (`1..4000`), `scheme_ids` (`<=25`), `already_held_doc_ids` (`<=50`), `AI_TIMEOUT_SECONDS = 15.0` | **VERIFIED** (`test_oversized_raw_text_50k_rejected`, `test_huge_scheme_ids_list_handled_cleanly`) |
| **Session ID Validation & Ownership** | `A01:2025` | Regex `^[A-Za-z0-9_-]{2,64}$` + `X-Session-Token` (`403`/`409`) (`routes.py`), frontend `?session=` guard (`App.tsx`) | **VERIFIED** (`test_malicious_session_id_rejected`, `test_existing_session_overwrite_blocked_without_ownership`) |
| **SQL Injection Protection** | `A05:2025` | Parameterized `?` bindings across all SQL queries + `PRAGMA foreign_keys = ON;` | **VERIFIED** (`test_sqli_doc_id_parameterized_and_safe`) |
| **Checklist Refresh Idempotency** | `A01:2025` | `ON CONFLICT(session_id, doc_id) DO UPDATE` preserves `status` & `is_completed` (`routes.py`) | **VERIFIED** (`test_readiness_refresh_preserves_is_completed`) |
| **Pre-LLM & Pre-DB PII Scrubbing** | `LLM02:2026`, `A04:2025` | `redact_pii()` masks 12-digit IDs, emails, and 10-digit mobile numbers before LLM & SQLite (`ai_intake.py`, `routes.py`) | **VERIFIED** (`test_pii_scrubbed_before_gemini_sqlite_and_logs`) |
| **Prompt Isolation & Zero Agency** | `LLM01:2026`, `LLM03:2026` | `<citizen_input>` delimiters + zero-tool PydanticAI agents (`ai_intake.py`) | **VERIFIED** (`test_prompt_injection_mocked_llm_cannot_auto_approve_or_inject_extra_fields`) |
| **LLM Output & Verdict Immutability** | `LLM07:2026`, `LLM10:2026` | `_sanitize_extracted_profile()`, `_sanitize_llm_text()` (strips HTML/tags like `<script>alert(1)</script>` & `<img src=x onerror=alert(1)>`, blocks promise words), immutable `translate_verdicts()` | **VERIFIED** (`test_mocked_llm_*`, `test_mocked_translate_verdicts_*`) |
| **Global Error & Build Hygiene** | `A02:2025`, `A10:2025` | Global JSON `500` handler (`main.py`), CORS restricted to `localhost:5173`/`3000`, `0` XSS DOM sinks (`frontend/src/`), `0` secrets in `frontend/dist/` | **VERIFIED** (`test_unhandled_500_hides_traceback_and_filepath`) |
| **Frontend Dependency CVEs** | `A03:2025` | `i18next` upgraded to `^27.2.17` (`frontend/package.json`) | **VERIFIED** (`npm audit --omit=dev` -> `0` vulnerabilities) |

---

## 3. Architecture & Separation-of-Concerns Summary

- **Presentation (`frontend/src/`):** All HTTP calls go through `frontend/src/api/client.ts`; zero hardcoded scheme rules or `DOC_` identifiers exist in UI components; `frontend/src/utils/labels.ts` maps every schema field, value, and near-miss gap into plain `en`/`hi`/`mr` labels.
- **Neuro-Symbolic Boundary (`backend/app/services/`):** `ai_intake.py` never accesses SQLite and cannot assign eligibility verdicts; `rule_evaluator.py`, `dag_planner.py`, and `risk_scanner.py` are purely deterministic and data-driven from SQLite (`data/gw2.db`).
- **Minor Structural Notes:** `frontend/src/App.tsx`, `Step2ConfirmDetails.tsx`, and `Step3SchemeMatches.tsx` handle multi-step state cleanly within single components; `backend/app/api/routes.py` executes parameterized SQL inline rather than through a separate repository module.

---

## 4. Deferred Production Hardening (Multi-User Deployment)

The current repository is scoped for single-instance local synthetic operation. Before deploying to a public multi-user environment, add:

1. **Authentication & RBAC:** Protect `GET /api/sessions` and `GET /api/sessions/{session_id}` behind authenticated operator/citizen roles rather than unauthenticated local case inspection.
2. **Database Repository Layer & TTL Cleanup:** Extract SQL queries out of `backend/app/api/routes.py` into a dedicated DB repository layer and enforce retention TTL cleanup on `citizen_sessions`.
3. **Rate Limiting & Edge Hardening:** Add per-IP/session rate limiting on `/api/intake/extract` and `/api/eval/benchmark/run`, terminate HTTPS/TLS, configure strict `Content-Security-Policy` headers, disable `/docs` & `--reload`, and pin immutable Gemini model snapshots.
4. **Python Supply-Chain Scanning:** Run `pip-audit` in CI alongside `npm audit --omit=dev`.
