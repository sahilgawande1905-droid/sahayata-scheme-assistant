# Engineering & AI-Safety Guardrails

This specification defines the architectural boundaries, deterministic evaluation guarantees, and AI-safety controls for **Sahayata Guide** (`sahayata-scheme-assistant`).

---

## 1. Core Tech Stack

| Layer | Locked Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React + TypeScript + Vite + Tailwind CSS + `i18next` (`^27.2.17`) + CSS `@media print` | Guided Wizard (`Step1`–`Step4`), Helper Console, Quality Scorecard, `en`/`hi`/`mr` toggle, offline printable checklist |
| **Backend** | Python + FastAPI + `NetworkX` | REST API, deterministic 4-state rule engine, document dependency DAG, deduplication, office grouping, critical-path wait times |
| **AI Language Layer** | Gemini 3.5 Flash-Lite (`GEMINI_MODEL`) + LangGraph + PydanticAI | Plain-language Q&A, structured profile extraction, plain/local-language translation of cited results |
| **Database** | SQLite (`data/gw2.db`) | Single local file persistence for all 6 tables (`schemes`, `documents_dag`, `citizen_sessions`, `readiness_tracker`, `synthetic_application_records`, `eval_runs`) |
| **Testing** | `pytest` | 4 suites (`92 passed`): `test_compliance_audit.py` (33), `test_edge_cases.py` (19), `test_personas.py` (17), `test_security_audit.py` (23) |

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
- **Schema & Output Sanitization:**
  - `_sanitize_extracted_profile()` validates extracted fields against `CitizenProfileStrict` bounds before returning or storing.
  - `_sanitize_llm_text()` strips HTML/script tags and blocks approval-promise phrases across `en`, `hi`, and `mr` (`guaranteed`, `will be approved`, `will receive`, `assured`, `sanctioned`, `गारंटी`, `हमी`, `नक्की मिळेल`, `मंजूर`, `निश्चित`, `खात्री`) while preserving negated disclaimers (`_NEGATED_DISCLAIMER_RE`, e.g. `not guaranteed`, `खात्री नाही`).
  - Citizen-facing `contradictions[].reason` and localized fallback `plain_language_summary` strings humanize profile keys and omit raw `snake_case` identifiers and clause IDs; frontend `utils/labels.ts` formats gaps, currency values (`₹`), conflicts, and Python literals (`True`, `False`, `urban`, list literals) into plain `en`/`hi`/`mr` prose.
  - **Citizen-Facing Copy & i18n Parity:** All UI surfaces avoid internal jargon (`Private practice mode`, `Review Gate`), raw `DOC_*`/clause identifiers in citizen-facing display copy, and `snake_case` keys (including the 12 humanized sample profile descriptions in `benchmark_runner.py`). `frontend/src/i18n/index.ts` maintains strict key parity across `en`, `hi`, and `mr` (`217` keys per locale).
- **UI Completeness, State Resets, Conflict Clearing & Print Isolation:**
  - `Step2ConfirmDetails.tsx` displays `follow_up_questions`, highlights all `missing_fields`, syncs all 33 Indian states/UTs with `ai_intake.py`, parses `attendance_pct` as a float clamped to `0..100`, and exposes all pre-submission risk inputs and mock application records inside a collapsible optional panel defaulting to `null`/empty.
  - `App.tsx` (`handleExtract`) resets stale `evaluations`, `riskWarnings`, `dag`, `checklistSchemeIds`, `heldDocIds`, `completedMap`, and `docStatusMap` whenever re-extracting an updated Step 1 story on the same session.
  - `Step3SchemeMatches.tsx` renders pre-submission risk banners, `Central`/`State` jurisdiction badges alongside `effective_date`, `Local Officer Verification Required` callouts and citations on all 4 status cards, displays conflict reasons and guidance, and falls back to `INCOMPLETE` schemes (or disables the checklist button with a note) when zero schemes are `ELIGIBLE`—never an arbitrary `slice(0, 2)` subset.
  - `Step4VisitPlan.tsx` displays sequential office visit labels (`Visit 1`, `Visit 2`, ...), `Requires first:` prerequisite chips from `dag_edges`, `Critical wait path` badges, interactive `already_held_doc_ids` toggles, and 4-state status persistence (`PENDING`, `IN_PROGRESS`, `OBTAINED`, `BLOCKED`).
  - `HelperConsole.tsx` clears superseded conflict fields to `null` (safe for non-boolean fields), syncs `sessionDetailsMap` and `risk_warnings` on conflict resolution and `409` case copies, guards `APP_REC_08`/`APP_REC_09` indicator fallbacks with `== null` parity matching `risk_scanner.py`, and hides the outer header, sidebar, and admin controls via `.no-print` for clean citizen handouts.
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

- **Human-in-the-Loop Gate & Readiness Ownership:** Extracted profile facts from `POST /api/intake/extract` are drafts only (`is_profile_confirmed = 0`). `POST /api/evaluate` enforces `confirmed: StrictBool` (`confirmed == true`, otherwise `400 Bad Request`). All `X-Session-Token` checks use constant-time `secrets.compare_digest`: confirmed profiles return `403`/`409` on unauthorized overwrites, `POST /api/intake/extract` does not echo tokens to unauthenticated draft callers, and `POST /api/readiness/dag` and `PATCH /api/readiness/{session_id}/{doc_id}` enforce `X-Session-Token` (`403` on mismatch) when a token is stored.
- **Topological Readiness Planning:** `dag_planner.py` orders `office_groups` into prerequisite-before-dependent visit phases (`_schedule_office_phases`) and `GET /api/readiness/{session_id}` preserves that topological order (`sort_tracked_docs_topologically`).
- **Connection & Timeout Hygiene:** SQLite uses `WAL` mode + `busy_timeout = 5000`, backend routes close SQLite connections before `await`ing external LLM calls, and frontend `client.ts` enforces a 20-second `AbortController` timeout.
- **Citation & Discretionary Requirements:** Every evaluated scheme includes dated rule citations (`clause_id`, `rule_text`, `effective_date`, `outcome`) and a boolean `discretionary` flag.

---

## 6. Safety, Disclaimers & Privacy

- **Mandatory Disclaimer:** Every user-facing API response, UI screen (`en`/`hi`/`mr`), and printable checklist **must** display:
  > *"Guidance only - not a guarantee of official approval."*
- **Zero Real Citizen PII:** All seeded data, tests, and benchmark personas (`SYNTH_PERSONA_01`–`SYNTH_PERSONA_12`, `APP_REC_08`, `APP_REC_09`, `APP_REC_CLEAN`) are purely synthetic. Never store, log, or commit real names, Aadhaar numbers, phone numbers, or real citizen records.
- **Contract Adherence:** All SQLite tables must match `docs/DB_SCHEMA.md` and all API payloads must match `docs/API_CONTRACT.md`.
