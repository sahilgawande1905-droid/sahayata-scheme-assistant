# Sahayata Guide — System Quality & Compliance Audit

**Audit Date:** 2026-12-31  
**Scope:** End-to-end verification of `backend/`, `frontend/`, SQLite persistence (`data/gw2.db`), AI language integration, and documentation.  
**Overall Status:** **VERIFIED (`92/92` pytest passed, `217/217/217` i18n key parity, `0` approval-promise violations, `0` npm runtime vulnerabilities)**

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
| **Frontend Build, i18n & Dependency Audit** | `npx tsc --noEmit` (`exit 0`), `npm run build` (`59` modules bundled, `exit 0`), `npm audit --omit=dev` (`0` vulnerabilities), `en`/`hi`/`mr` `i18next` parity (`217/217/217` keys, `0` missing), `0` approval-promise violations | **PASS** |

---

## 3. Live End-to-End Browser Verification (`10/10` Flows Passed)

Executed against live FastAPI (`127.0.0.1:8000`) and Vite (`127.0.0.1:5173`) using headless Microsoft Edge (`playwright`):

1. **Preset #1 → 3 Eligible Schemes:** Step 2 (`Step 2 of 4`) populated `age: 62`, `Maharashtra`, `45000`, BPL `Yes`, pucca house `No`, Gram Sabha `Yes`, plus collapsible **Pre-Submission Bank & Document Check** (`aadhaar_bank_seeded: false`, `bank_account_status`, `name_dob_mismatch`, `expired_certificates`, `application_record_id`); Step 3 (`Step 3 of 4`) rendered the amber pre-submission risk banner, `3` eligible cards (`IGNOAPS`, `IGNWPS`, `PMAY_G`), `Central`/`State` jurisdiction badges with `effective_date`, `Local Officer Verification Required` callout, and expandable rule dates.
2. **Visit Plan & Shared-Cert Checklist:** Step 4 (`Step 4 of 4`) rendered `9` unique documents, `~19` days critical-path wait, `Visit 1`..`Visit N` sequential office headers, `Requires first:` prerequisite chips from `dag_edges`, `Critical wait path` badges, interactive **Already have some of these documents?** (`already_held_doc_ids`) recalculation, `Income Certificate` shared across `3` schemes, and Aadhaar-bank warning.
3. **4-State Status `PATCH` + Full `F5` Reload:** Updating documents via checkbox or status `<select>` (`PENDING`, `IN_PROGRESS`, `OBTAINED`, `BLOCKED`) persisted via `PATCH /api/readiness/...` (`200`) and restored accurately after full page reload with `?session=` intact.
4. **Print Mode (`@media print`):** Verified `<header>`, `<nav>`, interactive `<select>` status dropdowns, `"Already have"` toggles, Helper Console outer header/sidebar/admin buttons, and `.no-print` action controls hide cleanly while the office checklist, static print-only status pills (`hidden print:inline-flex`), Citizen Handout, and guidance-only footer remain crisp and visible.
5. **Incomplete & Conflict Flows:** Verified `"Not answered yet"` badges, `"Need More Info"` cards, and plain-language conflict comparisons (`Below Poverty Line (BPL) card` vs. `Income-tax payer`, zero raw schema keys, currency-formatted near-miss gaps).
6. **State Filtering (`Karnataka`):** Confirmed Maharashtra-specific state schemes did not qualify (`May Qualify (0)`).
7. **Multilingual Toggle (`EN` / `हिंदी` / `मराठी`):** Verified `217/217/217` locale key parity across `en`, `hi`, and `mr` with Devanagari UI copy and guidance-only disclaimer and `0` approval-promise violations.
8. **Helper Console Cross-Tab, Handout & `409` Case-Copy Fallback:** Verified human-readable case headlines in `Saved Citizen Cases`, populated Citizen Handout (profile summary, matched/incomplete/conflicting schemes, risk warnings), second-tab conflict resolution (`200`) using `localStorage` `X-Session-Token`, and graceful `409` handling creating `csc_copy_<timestamp>` (`200`) with `sessionDetailsMap` and `risk_warnings` synced.
9. **Quality Scorecard:** Confirmed `12` humanized sample profiles (`100%` / `84/84 scheme checks across 12 sample profiles`, `100%` checklist completeness, `100%` missing & conflict handling), `Verified` + outcome pills, `Run Check Again` (`200`), and `0` leaked internal `DOC_` identifiers or `snake_case` keys.
10. **URL Guard (`?session=../../bad`):** Confirmed invalid `?session=` query parameter is stripped cleanly with `0` uncaught `pageerror` exceptions.

---

## 4. Data, Persistence & Hygiene Verification

- **Single SQLite Database (`data/gw2.db`):** Path resolves independently of working directory via `backend/app/core/config.py`; `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;`, and `PRAGMA foreign_keys = ON;` enforced on every connection across all `6` tables (`schemes`, `documents_dag`, `citizen_sessions`, `readiness_tracker`, `synthetic_application_records`, `eval_runs`). SQLite connections close before `await`ing external LLM calls, and `POST /api/readiness/dag` / `PATCH /api/readiness/{session_id}/{doc_id}` enforce per-session `X-Session-Token` ownership (`403` on mismatch).
- **Verified Hardening Controls:** Non-boolean conflict clearing in `HelperConsole.tsx` uses `null` (avoiding `422` errors); `Step2ConfirmDetails.tsx` surfaces `follow_up_questions`, highlights all `missing_fields`, syncs all 33 Indian states/UTs, accepts decimal `attendance_pct`, and defaults optional risk inputs to `null`/empty; `App.tsx` resets stale evaluation/DAG/held-doc state on Step 1 re-extraction (`handleExtract`); `Step3SchemeMatches.tsx` renders pre-submission risk warnings, jurisdiction/date badges, `Local Officer Verification Required` callouts, and citations on all 4 card types and falls back to `INCOMPLETE` schemes rather than an arbitrary `slice(0, 2)` subset; `Step4VisitPlan.tsx` and `HelperConsole.tsx` enforce high-contrast `@media print` layouts (`no-print` on interactive `<select>` controls and admin chrome, static print-only status pills); and `0` local filesystem paths appear in tracked files.
- **Idempotent Benchmark Endpoint:** `GET /api/eval/benchmark?run=false` reads the latest `eval_runs` row without inserting duplicate rows.
- **Model Migration:** Upgraded from retired `google:gemini-2.5-flash` (`404 NOT_FOUND` as of `2026-12-01`) to `google:gemini-3.5-flash-lite` via `GEMINI_MODEL`.
- **Git & Secret Hygiene:** `.gitignore` excludes `.env`, `*.db`, `.venv/`, `node_modules/`, and `dist/`; `backend/.env.example` and `frontend/.env.example` hold safe placeholders only.
- **Scope Caveats:** Seeded scheme titles/rules remain synthetic snapshots, `hi`/`mr` rule-level explanations depend on `translate_verdicts()` (template fallback adds localized status headers while preserving English rule text when offline), and multi-user production controls (DB repository extraction, auth/RBAC, rate limiting) are tracked as deferred in `docs/SECURITY_SOC_AUDIT.md`.
