# Rules for AI & Engineering Guardrails

This document is the **strict source of truth** for all development on the GW-2 Hackathon Prototype: **Plain-Language Scheme Discovery & Application Readiness Assistant**. All human developers and AI coding assistants must follow these rules without exception.

---

## 1. Locked Tech Stack (Do Not Substitute)

| Layer | Locked Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React + Tailwind CSS + `i18next` + CSS `@media print` / `jsPDF` | Guided Wizard, CSC Operator Console, Persona Benchmark Tab, local language toggle, offline printable checklist |
| **Backend** | Python + FastAPI + `NetworkX` | REST API, deterministic 4-state rule engine, document dependency DAG, deduplication, office grouping, critical-path wait times |
| **AI Language Layer** | Gemini 3.5 Flash-Lite (`GEMINI_MODEL`) + LangGraph + PydanticAI | Plain-language Q&A, structured profile extraction, plain/local-language translation of cited results |
| **Database** | SQLite (`data/gw2.db`) | Single local file persistence for schemes, document DAG, citizen sessions, readiness tracker, and benchmark runs |
| **Testing** | `pytest` | Deterministic unit tests and synthetic persona benchmark runner |

Do **not** introduce alternative frameworks, ORMs that obscure DDL, or external databases.

---

## 2. Strict Hybrid Neuro-Symbolic Split

The system enforces a hard boundary between **probabilistic language processing (AI)** and **deterministic decision logic (Symbolic Core)**:

- **AI Layer MAY ONLY:**
  1. Conduct plain-language intake Q&A to gather citizen facts.
  2. Extract structured profile fields from unstructured citizen text (`POST /api/intake/extract`).
  3. Translate deterministic, cited evaluation results and checklists into plain or local language.
- **AI Layer MUST NEVER:**
  1. Decide, infer, or override scheme eligibility verdicts (`ELIGIBLE`, `INELIGIBLE`, `INCOMPLETE`, `CONFLICT`).
  2. Invent, guess, or assume default values (e.g., `False` or `0`) for missing citizen profile fields.
  3. Fabricate rule citations, clause IDs, or effective dates.
  4. Compute document dependency ordering or critical-path wait times (reserved strictly for `NetworkX`).

---

## 3. Hard Exclusions

The following are **strictly prohibited** in this codebase:
- **NO** live government portal scraping or automated browser/HTTP scraping of external portals.
- **NO** Vector Databases, embeddings, or RAG pipelines. Scheme rules and document graphs are small, structured, and stored directly in SQLite.
- **NO** MongoDB, PostgreSQL, MySQL, Redis, or cloud-hosted databases.
- **NO** heavy multi-agent swarms or autonomous agent loops.

---

## 4. Mandatory 4-State Deterministic Evaluation

Every scheme evaluation in `POST /api/evaluate` must be **100% deterministic** and return **exactly one** of four states:

1. `ELIGIBLE`: All required rule clauses are satisfied by confirmed profile facts, with no contradictions.
2. `INELIGIBLE`: At least one hard disqualifying rule clause fails based on confirmed profile facts.
3. `INCOMPLETE`: One or more required profile fields needed to evaluate a rule clause are missing (`null` / omitted). **Never guess past missing fields or default them to `False`.**
4. `CONFLICT`: Confirmed profile facts or overlapping rule clauses produce a logical contradiction (e.g., mutually exclusive statuses or conflicting eligibility criteria) that requires human/CSC operator resolution.

### Citation & Discretionary Requirements
- Every evaluated scheme **must** include exact dated rule citations (`clause_id`, `rule_text`, `effective_date`, `outcome`).
- Every rule clause and scheme verdict **must** carry a boolean `discretionary` flag (`true` if the rule depends on officer discretion or ambiguous/subjective criteria; `false` otherwise).

---

## 5. Human-in-the-Loop Gate

- Extracted profile facts from `POST /api/intake/extract` are **drafts only**.
- The frontend **must** present a Review Gate where the citizen or CSC operator can inspect, confirm, or edit every extracted field.
- `POST /api/evaluate` **must** enforce `confirmed: true` on the submitted profile. Requests with unconfirmed profiles must be rejected (`400 Bad Request`).

---

## 6. Safety, Disclaimers & Privacy

- **Mandatory Disclaimer:** Every user-facing API response, UI screen, and printable PDF/checklist **must** display:
  > *"Guidance only - not a guarantee of official approval."*
- **Zero Real Citizen PII:** All seeded data, tests, and benchmark personas **must** use purely synthetic test personas (e.g., `SYNTH_PERSONA_01`). Never store, log, or commit real names, Aadhaar numbers, phone numbers, or real citizen records.
- **Contract Adherence:** All SQLite tables must match `docs/DB_SCHEMA.md` and all API payloads must match `docs/API_CONTRACT.md`.
