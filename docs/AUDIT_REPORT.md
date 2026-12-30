# Sahayata Guide — System Quality & Compliance Audit

**Audit Date:** 2026-12-30  
**Scope:** End-to-end verification of `backend/`, `frontend/`, SQLite persistence (`data/gw2.db`), AI language integration, and documentation.  
**Overall Status:** **VERIFIED (`92/92` pytest passed, `10/10` live browser flows passed, `0` npm runtime vulnerabilities)**

---

## 1. Executive Summary

Sahayata Guide enforces strict neuro-symbolic separation across its entire stack:
- **Deterministic Symbolic Core:** Evaluates 7 dated central and state welfare schemes into `ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, or `CONFLICT`, flags pre-submission DBT/certificate risks (`AADHAAR_UNSEEDED`, `BANK_ACCOUNT_INACTIVE`, `EXPIRED_CERTIFICATE`, `DEMOGRAPHIC_MISMATCH`), and plans deduplicated, office-grouped document checklists with `NetworkX` critical-path wait times.
- **Multilingual AI Layer (`en` / `hi` / `mr`):** Powered by `google:gemini-3.5-flash-lite` + `LangGraph` + `PydanticAI` with deterministic offline regex fallback, pre-LLM/pre-DB PII redaction, and strict schema/output sanitization.
- **Full-Stack Web UI:** React 19 + TypeScript + Vite + Tailwind CSS + `i18next` (`^27.2.17`) featuring the 4-step Citizen Guided Wizard, `HelperConsole` (with `localStorage` `X-Session-Token` persistence and `409` case-copy fallback), `QualityScorecard`, `@media print` offline checklists, and `?session=` URL guard.

---

## 2. Automated Verification Matrix

| Verification Area | Scope & Coverage | Status |
| :--- | :--- | :---: |
| **Synthetic Persona Benchmark (`tests/test_personas.py`)** | `17` tests covering all `12` synthetic personas (`84` scheme-level checks across all `7` schemes): `100.0%` eligibility accuracy, `100.0%` checklist completeness, `100.0%` uncertain/conflict handling | **PASS** |
| **Strict Compliance & Boundary Audit (`tests/test_compliance_audit.py`)** | `33` tests covering numeric boundaries, missing vs. `false` vs. `null`, state domicile filtering, multi-conflict detection, near-miss gaps, discretionary flags, DAG critical path & cross-office topological ordering, word-boundary regexes, `<citizen_input>` stripping, promise-phrase filtering with negated-disclaimer preservation, `X-Session-Token` readiness enforcement, and disclaimer checks | **PASS** |
| **Edge Cases & Regression (`tests/test_edge_cases.py`)** | `19` tests covering exact boundaries, DAG cycle detection, hyphenated ages, income formats, Devanagari state extraction, housing/Gram Sabha negations, and offline/mocked LLM modes | **PASS** |
| **Security, SoC & AI Safety (`tests/test_security_audit.py`)** | `23` adversarial tests covering `extra="forbid"`, `StrictBool` gate, `session_id`/`doc_id` regex bounds, `X-Session-Token` ownership guards, SQLi parameterization, `redact_pii()`, `<citizen_input>` prompt isolation, XSS/promise-word sanitization, and JSON `500` handling | **PASS** |
| **Frontend Build & Dependency Audit** | `npx tsc --noEmit` (`exit 0`), `npm run build` (`59` modules bundled, `exit 0`), `npm audit --omit=dev` (`0` vulnerabilities) | **PASS** |

---

## 3. Live End-to-End Browser Verification (`10/10` Flows Passed)

Executed against live FastAPI (`127.0.0.1:8000`) and Vite (`127.0.0.1:5173`) using headless Microsoft Edge (`playwright`):

1. **Preset #1 → 3 Eligible Schemes:** Step 2 populated `age: 62`, `Maharashtra`, `45000`, BPL `Yes`, pucca house `No`, Gram Sabha `Yes`, Aadhaar-bank linked `No`; Step 3 rendered `3` eligible cards (`IGNOAPS`, `IGNWPS`, `PMAY_G`), discretionary badge, and expandable rule dates.
2. **Visit Plan & Shared-Cert Checklist:** Step 4 rendered `9` unique documents, `~19` days critical-path wait, `Income Certificate` shared across `3` schemes, office-grouped sections, and Aadhaar-bank warning.
3. **Checkbox `PATCH` + Full `F5` Reload:** Ticking `Income Certificate` persisted via `PATCH /api/readiness/...` (`200`) and remained checked after full page reload with `?session=` intact.
4. **Print Mode (`@media print`):** Verified `<header>`, `<nav>`, and `.no-print` action controls compute `display: none` while the office checklist and guidance-only footer remain visible.
5. **Incomplete & Conflict Flows:** Verified `"Not answered yet"` badges, `"Need More Info"` cards, and plain-language conflict comparisons (`Below Poverty Line (BPL) card` vs. `Income-tax payer`, zero raw schema keys).
6. **State Filtering (`Karnataka`):** Confirmed Maharashtra-specific state schemes did not qualify (`May Qualify (0)`).
7. **Multilingual Toggle (`EN` / `हिंदी` / `मराठी`):** Verified Devanagari UI copy and guidance-only disclaimer across languages with zero approval-promise phrases.
8. **Helper Console Cross-Tab & `409` Case-Copy Fallback:** Verified second-tab conflict resolution (`200`) using `localStorage` `X-Session-Token`, and verified graceful `409` handling creating `csc_copy_<timestamp>` (`200`) when no token is present.
9. **Quality Scorecard:** Confirmed `12` sample profiles (`100% (12/12 profiles)` across all 3 KPIs), `Run Check Again` (`200`), and `0` leaked internal `DOC_` identifiers.
10. **URL Guard (`?session=../../bad`):** Confirmed invalid `?session=` query parameter is stripped cleanly with `0` uncaught `pageerror` exceptions.

---

## 4. Data, Persistence & Hygiene Verification

- **Single SQLite Database (`data/gw2.db`):** Path resolves independently of working directory via `backend/app/core/config.py`; `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;`, and `PRAGMA foreign_keys = ON;` enforced on every connection across all `6` tables (`schemes`, `documents_dag`, `citizen_sessions`, `readiness_tracker`, `synthetic_application_records`, `eval_runs`). SQLite connections close before `await`ing external LLM calls, and `POST /api/readiness/dag` / `PATCH /api/readiness/{session_id}/{doc_id}` enforce per-session `X-Session-Token` ownership (`403` on mismatch).
- **Verified Hardening Controls:** Non-boolean conflict clearing in `HelperConsole.tsx` uses `null` (avoiding `422` errors); `Step2ConfirmDetails.tsx` surfaces `follow_up_questions`, highlights all `missing_fields`, syncs all 33 Indian states/UTs, and accepts decimal `attendance_pct`; `Step3SchemeMatches.tsx` renders `effective_date` and citations on all 4 card types and falls back to `INCOMPLETE` schemes rather than an arbitrary `slice(0, 2)` subset; `Step4VisitPlan.tsx` and `HelperConsole.tsx` enforce high-contrast `@media print` layouts; and `0` local filesystem paths appear in tracked files.
- **Idempotent Benchmark Endpoint:** `GET /api/eval/benchmark?run=false` reads the latest `eval_runs` row without inserting duplicate rows.
- **Model Migration:** Upgraded from retired `google:gemini-2.5-flash` (`404 NOT_FOUND` as of `2026-12-01`) to `google:gemini-3.5-flash-lite` via `GEMINI_MODEL`.
- **Git & Secret Hygiene:** `.gitignore` excludes `.env`, `*.db`, `.venv/`, `node_modules/`, and `dist/`; `backend/.env.example` and `frontend/.env.example` hold safe placeholders only.
- **Scope Caveats:** Seeded scheme titles/rules remain synthetic snapshots, `hi`/`mr` rule-level explanations depend on `translate_verdicts()` (template fallback adds localized status headers while preserving English rule text when offline), and multi-user production controls (DB repository extraction, auth/RBAC, rate limiting) are tracked as deferred in `docs/SECURITY_SOC_AUDIT.md`.
