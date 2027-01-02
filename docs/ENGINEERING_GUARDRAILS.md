# Engineering & AI-Safety Guardrails

This specification defines the architectural boundaries, deterministic evaluation guarantees, and AI-safety controls for **Sahayata Guide** (`sahayata-scheme-assistant`).

---

## 1. Core Tech Stack

| Layer | Locked Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React + TypeScript + Vite + Tailwind CSS + `i18next` (`^27.2.17`) + CSS `@media print` | Dual-portal UI: Public Citizen Wizard (`Step1`–`Step4`), `OperatorLogin`, Case Queue, Assisted Intake, Rule Audit, `en`/`hi`/`mr` toggle, offline printable checklist |
| **Backend** | Python + FastAPI + `NetworkX` + stdlib HMAC auth | REST API, stateless HMAC-SHA256 operator Bearer auth (`auth.py`), deterministic 4-state rule engine, document dependency DAG, deduplication, office grouping, critical-path wait times |
| **AI Language Layer** | Gemini 3.5 Flash-Lite (`GEMINI_MODEL`) + LangGraph + PydanticAI | Plain-language Q&A, structured profile extraction, plain/local-language translation of cited results |
| **Database** | SQLite (`data/gw2.db`) | Single local file persistence for all 7 tables (`schemes`, `documents_dag`, `citizen_sessions`, `readiness_tracker`, `synthetic_application_records`, `eval_runs`, `operator_audit_log`) |
| **Testing** | `pytest` | 6 suites (`117 passed`): `test_compliance_audit.py` (33), `test_edge_cases.py` (29), `test_operator_auth.py` (10), `test_personas.py` (17), `test_phase_r1.py` (5), `test_security_audit.py` (23) |

The stack intentionally avoids external databases, ORMs that obscure SQLite DDL, vector stores, or heavy multi-agent frameworks.

---

## 2. Strict Hybrid Neuro-Symbolic Split

The system enforces a hard boundary between **probabilistic language processing (AI)** and **deterministic decision logic (Symbolic Core)**:

- **AI Layer MAY ONLY:**
  1. Conduct plain-language intake Q&A to gather citizen facts.
  2. Extract structured profile fields from unstructured citizen text (`POST /api/intake/extract`) using zero-tool PydanticAI agents with `<citizen_input>` delimiters.
  3. Translate deterministic, cited evaluation summaries into `en`, `hi`, or `mr` via `translate_verdicts()`.
- **AI Layer MUST NEVER:**
  1. Decide, infer, or override scheme eligibility verdicts (`ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, `CONFLICT`).
  2. Invent, guess, or assume default values (e.g., `False` or `0`) for missing citizen profile fields.
  3. Fabricate rule citations, clause IDs, or effective dates, or mutate `status`, `clause_id`, `missing_fields`, `conflicts`, or `near_miss_gaps` during translation.
  4. Compute document dependency ordering or critical-path wait times (reserved strictly for `NetworkX`).

---

## 3. Implemented AI, UX & Input Sanitization Guardrails

- **Pre-LLM & Pre-SQLite PII Scrubbing:** `redact_pii()` deterministically masks 12-digit ID patterns (`[REDACTED_ID]`), email addresses (`[REDACTED_EMAIL]`), and 10-digit Indian mobile numbers (`[REDACTED_PHONE]`) before any text is sent to Gemini or saved to SQLite.
- **Prompt Injection Boundaries:** `_strip_prompt_delimiter_tags()` iteratively strips `<citizen_input>` and `</citizen_input>` tags from untrusted user text before wrapping it in `<citizen_input>...</citizen_input>` delimiters for zero-tool structured-output agents.
- **Word-Boundary Fallback Regexes:** `_deterministic_rule_extract()` uses `\b`-bounded regexes for `"man"`/`"male"` and `"gram"`/`"gramin"` so substrings in words such as `"permanent"`, `"many"`, `"management"`, `"program"`, and `"kilogram"` never trigger false `gender` or `residence_type` values.
- **Strict Tri-State Booleans & Document Extraction:** Both `_deterministic_rule_extract()` and `_get_extract_agent()` enforce that unmentioned boolean fields (`bpl_card_holder`, `owns_pucca_house`, `gram_sabha_priority`, `owns_cultivable_land`, `income_tax_payer`, `is_pregnant_or_lactating`, `skill_center_enrolled`, `aadhaar_bank_seeded`) remain `None` unless explicitly affirmed or negated; `extract_mentioned_held_docs()` deterministically extracts held vs. negated `DOC_*` IDs across `en`, `hi`, and `mr` for all 13 seeded documents and merges them into `already_held_doc_ids_json`.
- **Schema & Output Sanitization:**
  - `_sanitize_extracted_profile()` validates extracted fields against `CitizenProfileStrict` bounds before returning or storing.
  - `_sanitize_llm_text()` strips HTML/script tags and blocks approval-promise phrases across `en`, `hi`, and `mr` (`guaranteed`, `will be approved`, `will receive`, `assured`, `sanctioned`, `गारंटी`, `हमी`, `नक्की मिळेल`, `मंजूर`, `निश्चित`, `खात्री`) while preserving negated disclaimers (`_NEGATED_DISCLAIMER_RE`, e.g. `not guaranteed`, `खात्री नाही`).
  - Citizen-facing `contradictions[].reason` and localized fallback `plain_language_summary` strings humanize profile keys and omit raw `snake_case` identifiers and clause IDs; frontend `utils/labels.ts` formats gaps, currency values (`₹`), conflicts, and Python literals (`True`, `False`, `urban`, list literals) into plain `en`/`hi`/`mr` prose.
  - **Citizen-Facing Copy & i18n Parity:** All UI surfaces avoid internal jargon (`Private practice mode`, `Review Gate`, `& Family Helper`), Step 1/2 AI-mode debug tags, raw `DOC_*`/clause identifiers in citizen-facing display copy, and `snake_case` keys (including the 12 humanized sample profile descriptions in `benchmark_runner.py`). `frontend/src/i18n/index.ts` maintains strict key parity across `en`, `hi`, and `mr` (`288` keys per locale), and Step 1 `STARTER_STORIES` provide localized `en`/`hi`/`mr` stories.
- **UI Completeness, Portal Isolation, State Sync & Print Isolation:**
  - `Step1TellUs.tsx` displays the walk-in counter banner (`CSC Walk-In Counter Intake • Operator <id>`) and **"Documents Citizen Brought to Desk Today"** multi-select chips when running inside Operator Assisted Intake.
  - `Step2ConfirmDetails.tsx` displays `follow_up_questions`, highlights reported `missing_fields`, renders `"From your story"` transparency badges for extracted fields, keeps unmentioned booleans strictly on `"Not sure"` (`null`), renders removable `"Documents already held (detected from your story)"` pills synced via `PATCH /api/sessions/{session_id}/draft`, syncs all 33 Indian states/UTs with `ai_intake.py`, parses `attendance_pct` as a float clamped to `0..100`, hides and clears `is_pregnant_or_lactating` when `gender === 'male'`, persists contradiction dismissals, exposes pre-submission risk toggles inside its collapsible optional panel (auto-expanding on extracted risk fields), and requires `OverrideReasonCode` when an operator amends an already-confirmed profile.
  - `App.tsx` (`handleExtract`) starts a clean draft when revising Step 1 on an already-confirmed session (and clears stale evaluation/DAG state on draft re-extraction); isolates Operator Assisted Intake state and `X-Session-Token` entries in `sessionStorage`, resets wizard state across portal sign-in/sign-out transitions, and returns cleanly to `OperatorLogin` on any `401`.
  - `Step3SchemeMatches.tsx` renders pre-submission risk banners, `Central`/`State` jurisdiction badges alongside `effective_date`, suppresses `Local Officer Verification Required` on `INELIGIBLE` (`discretionary = false`), formats plain-language decimal currency & `"; "`-joined summaries without `.;` punctuation, displays conflict guidance, adds per-scheme checklist checkboxes, falls back to `INCOMPLETE` schemes when zero schemes are `ELIGIBLE`, and exposes **"Open Printable Citizen Handout"** in Operator mode.
  - `Step4VisitPlan.tsx` displays sequential office visit labels (`Visit 1`, `Visit 2`, ...), filters already-obtained dependencies out of `Requires first:` chips, displays `Critical wait path` badges, syncs `already_held_doc_ids` <-> `readiness_tracker` (`OBTAINED`/`PENDING`), updates `remaining_docs` & `critical_path_days` live on `PATCH /api/readiness/{session_id}/{doc_id}`, and exposes **"Open Printable Citizen Handout"** in Operator mode.
  - `HelperConsole.tsx` (Case Queue) surfaces server `conflict_count` and `eligible_count` triage pills, requires a localized `OverrideReasonCode` and optional note in **Detail Mismatch Resolver** before enabling `"Save Audited Correction"` (`operator_override=true`), renders complete Citizen Handout applicant profiles alongside an embedded interactive Office Visit Checklist (with a `"Generate Document Checklist"` CTA) and **Operator Amendments & Accountability Log** (visible on screen and in `@media print`), and hides outer chrome plus collapsible `INELIGIBLE` schemes in `@media print`.
  - `QualityScorecard.tsx` (Rule Audit) provides 3 internal sub-tabs: **Accountability Log** (`GET /api/operator/audit-log`), **Counter Insights & Rulebook** (`GET /api/operator/insights`, `GET /api/operator/rulebook`), and **Engine Integrity Check** (`GET /api/eval/benchmark`, `POST /api/eval/benchmark/run`) with separated `Expected Outcome` and `Audit Result` (`Pass` / `Fail`) columns and diagnostic `row.notes`.
  - `Step4VisitPlan.tsx` and `index.css` enforce `print:bg-white print:text-black` contrast, hide interactive `<select>` controls and `"Already have"` toggles via `.no-print`, and render print-only static status badges (`hidden print:inline-flex`) in `@media print`.

---

## 4. Hard Exclusions

The following are **strictly prohibited** in this codebase:
- **NO** live government portal scraping or automated browser/HTTP scraping of external portals.
- **NO** Vector Databases, embeddings, or RAG pipelines. Scheme rules and document graphs are small, structured, and stored directly in SQLite.
- **NO** MongoDB, PostgreSQL, MySQL, Redis, or cloud-hosted databases.
- **NO** heavy multi-agent swarms or autonomous agent loops.

---

## 5. Mandatory 4-State Deterministic Evaluation & Human Gate

Every scheme evaluation in `POST /api/evaluate` must be **100% deterministic** and return **exactly one** of four states:

1. `ELIGIBLE`: All required rule clauses are satisfied by confirmed profile facts, with no contradictions.
2. `INELIGIBLE`: At least one hard disqualifying rule clause fails based on confirmed profile facts.
3. `INCOMPLETE`: One or more required profile fields needed to evaluate a rule clause are missing (`null` / omitted). **Never guess past missing fields or default them to `False`.**
4. `CONFLICT`: Confirmed profile facts or overlapping rule clauses produce a logical contradiction requiring human/CSC operator resolution.

- **Human-in-the-Loop Gate, Role Auth & Ownership Guards:** Extracted profile facts from `POST /api/intake/extract` are drafts only (`is_profile_confirmed = 0`). `POST /api/evaluate` enforces `confirmed: StrictBool` (`confirmed == true`, otherwise `400 Bad Request`).
  - **Operator Auth & Audit Accountability (`backend/app/core/auth.py`):** Stateless HMAC-SHA256 Bearer tokens protect `GET /api/operator/me`, `GET /api/operator/audit-log`, `GET /api/operator/insights`, `GET /api/operator/rulebook`, `GET /api/sessions`, `GET /api/eval/benchmark`, `POST /api/eval/benchmark/run`, and cross-session in-place `operator_override=true` edits. First profile confirmation (`0 -> 1`) snapshots `original_confirmed_profile_json` immutably; operator profile amendments changing at least one field require `override_reason_code` (`422` if omitted) and append exact field diffs bound to Bearer `sub` into `operator_audit_log`. Expired or malformed `Authorization: Bearer ...` headers fail fast with `401` across all endpoints (`_ensure_valid_operator_header`).
  - **Session Access (`_authorize_session_access`):** `GET /api/sessions/{session_id}` and `GET /api/readiness/{session_id}` require valid `csc_operator` Bearer auth OR constant-time (`secrets.compare_digest`) `X-Session-Token` ownership (`401` unauthenticated, `403` wrong token); `POST /api/intake/extract` fails fast (`403`) on unauthorized drafts before invoking AI and returns `409` for owners targeting already-confirmed sessions; `PATCH /api/sessions/{session_id}/draft`, `POST /api/readiness/dag`, and `PATCH /api/readiness/{session_id}/{doc_id}` require operator Bearer OR `X-Session-Token` (`403` on mismatch).
- **Topological Readiness Planning:** `dag_planner.py` orders `office_groups` into prerequisite-before-dependent visit phases (`_schedule_office_phases`) and `GET /api/readiness/{session_id}` preserves that topological order (`sort_tracked_docs_topologically`).
- **Connection & Timeout Hygiene:** SQLite uses `WAL` mode + `busy_timeout = 5000`, backend routes close SQLite connections before `await`ing external LLM calls, and frontend `client.ts` enforces a 20-second `AbortController` timeout.
- **Citation, Failure Metadata & Discretionary Requirements:** Every evaluated scheme includes dated rule citations (`clause_id`, `rule_text`, `effective_date`, `outcome`), `failed_clauses` (`field`, `operator`, `actual`, `expected`, `is_mutable`), and a boolean `discretionary` flag (always `false` when `status == 'INELIGIBLE'`).

---

## 6. Safety, Disclaimers & Privacy

- **Mandatory Disclaimer:** Every user-facing API response, UI screen (`en`/`hi`/`mr`), and printable checklist **must** display:
  > *"Guidance only - not a guarantee of official approval."*
- **Zero Real Citizen PII:** All seeded data, tests, and benchmark personas (`SYNTH_PERSONA_01`–`SYNTH_PERSONA_12`, `APP_REC_08`, `APP_REC_09`, `APP_REC_CLEAN`) are purely synthetic. Never store, log, or commit real names, Aadhaar numbers, phone numbers, or real citizen records.
- **Contract Adherence:** All SQLite tables must match `docs/DB_SCHEMA.md` and all API payloads must match `docs/API_CONTRACT.md`.
