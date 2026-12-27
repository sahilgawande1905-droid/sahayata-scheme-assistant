# GW-2: Plain-Language Scheme Discovery & Application Readiness Assistant

**Team:** Hacksters | **Track:** Incursion 2027 - Glass Wall (`GW-2`)  
**Safeguard:** *Guidance only - not a guarantee of official approval.*

---

## 1. Overview & Hybrid Neuro-Symbolic Architecture

GW-2 helps citizens and Common Service Centre (CSC) operators discover eligible welfare schemes, resolve missing or conflicting facts, flag pre-submission rejection risks (unseeded Aadhaar-bank accounts, dormant bank accounts, expired certificates, demographic mismatches), and generate a deduplicated, office-grouped document checklist with critical-path wait times.

```text
Plain-Language Input (en / hi / mr)
  │
  ▼
[AI Language Layer: Gemini 3.5 Flash-Lite + LangGraph + PydanticAI]
  │  Extracts draft profile + structured contradictions (never decides eligibility)
  ▼
[Human-in-the-Loop Review Gate]  ──(confirmed=true)──▶ [Deterministic Symbolic Core]
                                                          ├── 4-State Rule Engine (ELIGIBLE / INELIGIBLE / INCOMPLETE / CONFLICT)
                                                          ├── Pre-Submission Risk Scanner
                                                          └── NetworkX Document Dependency DAG (Critical Path)
```

---

## 2. Setup, Test & Run Commands

### Windows PowerShell 5.1
```powershell
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env   # Add your GOOGLE_API_KEY
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### Linux / macOS Bash
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # Add your GOOGLE_API_KEY
python -m pytest -v
uvicorn app.main:app --reload --port 8000
```

---

## 3. Data Sources, Assumptions, Limitations & Baseline Comparison (Guideline 03)

- **Data Sources:** All 7 schemes (`IGNWPS`, `IGNOAPS`, `STATE_POST_MATRIC_SCHOLARSHIP`, `PMAY_G`, `PM_KISAN`, `PMMVY`, `YUVA_SKILL_STIPEND`), 13 documents, 11 synthetic citizen personas, and `synthetic_application_records` are **synthetic rule snapshots modeled on public `myScheme` guidelines** — not a live government feed.
- **Assumptions:**
  - Document wait times (`avg_wait_days`) and fees (`fees_inr`) are representative synthetic estimates for critical-path demonstration.
  - State-level schemes (`STATE_POST_MATRIC_SCHOLARSHIP`, `YUVA_SKILL_STIPEND`) model Maharashtra domicile rules (`state == "Maharashtra"`).
- **Limitations:**
  - **LLM intake is probabilistic:** Even with structured Pydantic schemas, an LLM can misinterpret colloquial phrasing; the mandatory `confirmed=true` Review Gate mitigates this by requiring human verification before evaluation. (This system does **not** claim to eliminate hallucination risk.)
  - **Fallback regex limitations:** When offline or rate-limited, `_deterministic_rule_extract` covers common English, Hindi, Hinglish, and Marathi patterns but has narrower phrasing coverage than Gemini.
  - **Frontend UI:** Currently `NOT_BUILT`; this repository provides the verified FastAPI + SQLite + NetworkX backend API.
- **Baseline Comparison:**
  - *Manual / static portal baseline:* Citizens read multi-page circulars per scheme, receive no cross-scheme document deduplication, no dependency ordering, and no pre-submission DBT risk check.
  - *GW-2 Symbolic Core:* Evaluates all 7 schemes deterministically with dated `clause_id` citations, isolates `INCOMPLETE`/`CONFLICT` cases without guessing (`100%` uncertain handling rate across synthetic personas), and computes the shortest critical-path document plan via `NetworkX`.

---

## 4. External Tools, Libraries, References & Model Migration (Guideline 05)

- **Libraries & Licenses:**
  - `fastapi`, `pydantic`, `pydantic-ai-slim`, `google-genai`, `langgraph`, `httpx`, `pytest`, `uvicorn` (MIT / Apache-2.0 / BSD-3-Clause)
  - `networkx` (BSD-3-Clause), `python-dotenv` (BSD-3-Clause)
- **Model Migration Note (`2026-12-01`):** `google:gemini-2.5-flash` was retired by Google for new API users (`404 NOT_FOUND`). The backend defaults `GEMINI_MODEL` to `google:gemini-3.5-flash-lite` via `backend/.env` (`backend/.env.example`).
- **Cited Research References:**
  - Gupta, S. (2017), *"Perils of the Paperwork"* (J-PAL)
  - Scroll.in / Artha India Research Advisors on India's fragmented welfare & Aadhaar-seeding exclusion
  - Additional deck context references: Indus Action (2026), ACM FAccT (2026), JEP (2025)
- **Repository License:** [MIT](LICENSE)
