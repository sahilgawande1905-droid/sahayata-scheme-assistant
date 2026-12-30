# Rules for AI & Engineering Guardrails

This document is the **strict source of truth** for all development on the GW-2 Hackathon Prototype: **Sahayata Guide — Plain-Language Scheme Discovery & Application Readiness Assistant**. All human developers and AI coding assistants must follow these rules without exception.

---

## 1. Locked Tech Stack (Do Not Substitute)

| Layer | Locked Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React + TypeScript + Vite + Tailwind CSS + `i18next` (`^27.2.17`) + CSS `@media print` | Guided Wizard (`Step1`–`Step4`), Helper Console, Quality Scorecard, `en`/`hi`/`mr` toggle, offline printable checklist |
| **Backend** | Python + FastAPI + `NetworkX` | REST API, deterministic 4-state rule engine, document dependency DAG, deduplication, office grouping, critical-path wait times |
| **AI Language Layer** | Gemini 3.5 Flash-Lite (`GEMINI_MODEL`) + LangGraph + PydanticAI | Plain-language Q&A, structured profile extraction, plain/local-language translation of cited results |
| **Database** | SQLite (`data/gw2.db`) | Single local file persistence for all 6 tables (`schemes`, `documents_dag`, `citizen_sessions`, `readiness_tracker`, `synthetic_application_records`, `eval_runs`) |
| **Testing** | `pytest` | 4 suites (`88 passed`): `test_personas.py`, `test_edge_cases.py`, `test_compliance_audit.py`, `test_security_audit.py` |

Do **not** introduce alternative frameworks, ORMs that obscure DDL, or external databases.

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

## 3. Implemented AI & Input Sanitization Guardrails (`ai_intake.py`)

- **Pre-LLM & Pre-SQLite PII Scrubbing:** `redact_pii()` deterministically masks 12-digit ID patterns (`[REDACTED_ID]`), email addresses (`[REDACTED_EMAIL]`), and 10-digit Indian mobile numbers (`[REDACTED_PHONE]`) before any text is sent to Gemini or saved to SQLite.
- **Prompt Injection Boundaries:** Citizen text is wrapped in `<citizen_input>...</citizen_input>` delimiters and processed by zero-tool structured-output agents.
- **Schema & Output Sanitization:**
  - `_sanitize_extracted_profile()` validates extracted fields against `CitizenProfileStrict` bounds before returning or storing.
  - `_sanitize_llm_text()` strips HTML/script tags and blocks approval-promise phrases across `en`, `hi`, and `mr` (`guaranteed`, `will be approved`, `गारंटी`, `हमी`, `नक्की मिळेल`).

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

- **Human-in-the-Loop Gate:** Extracted profile facts from `POST /api/intake/extract` are drafts only (`is_profile_confirmed = 0`). `POST /api/evaluate` enforces `confirmed: StrictBool` (`confirmed == true`, otherwise `400 Bad Request`) and protects confirmed profiles with `X-Session-Token` (`409 Conflict` on unauthorized overwrite).
- **Citation & Discretionary Requirements:** Every evaluated scheme includes dated rule citations (`clause_id`, `rule_text`, `effective_date`, `outcome`) and a boolean `discretionary` flag.

---

## 6. Safety, Disclaimers & Privacy

- **Mandatory Disclaimer:** Every user-facing API response, UI screen (`en`/`hi`/`mr`), and printable checklist **must** display:
  > *"Guidance only - not a guarantee of official approval."*
- **Zero Real Citizen PII:** All seeded data, tests, and benchmark personas (`SYNTH_PERSONA_01`–`SYNTH_PERSONA_12`, `APP_REC_08`, `APP_REC_09`, `APP_REC_CLEAN`) are purely synthetic. Never store, log, or commit real names, Aadhaar numbers, phone numbers, or real citizen records.
- **Contract Adherence:** All SQLite tables must match `docs/DB_SCHEMA.md` and all API payloads must match `docs/API_CONTRACT.md`.
