# API Contract

- **Base URL:** `http://127.0.0.1:8000` (Vite dev server proxies `/api` from `http://localhost:5173`; frontend `client.ts` enforces a 20-second `AbortController` timeout per request)
- **Content-Type:** `application/json`
- **Mandatory Disclaimer:** Every response includes `"disclaimer": "Guidance only - not a guarantee of official approval."`
- **Strict Validation Rules (`422 Unprocessable Entity` on violation):**
  - All top-level request models (`IntakeExtractRequest`, `EvaluateRequest`, `ReadinessDagRequest`, `ReadinessUpdateRequest`) and `CitizenProfileStrict` enforce `ConfigDict(extra="forbid")` — unknown or typo keys (e.g. `annual_income`) are rejected.
  - `confirmed`: `StrictBool` (must be JSON boolean `true`; string `"true"` or `1` is rejected with `422`; `false` is rejected with `400`).
  - `raw_text`: `min_length=1`, `max_length=4000`.
  - `language`: `"en" | "hi" | "mr"`.
  - `session_id` and `doc_id` path parameters: `^[A-Za-z0-9_-]{2,64}$` (`min_length=2`, `max_length=64`; invalid `doc_id` on `PATCH` returns `404`).
  - `IdentifierStr` items (`scheme_ids`, `already_held_doc_ids`, `expired_certificates`, `application_record_id`): `^[A-Za-z0-9_-]{1,64}$` (`min_length=1`, `max_length=64`).
  - List caps: `scheme_ids` (`max_length=25` on `EvaluateRequest`; `min_length=1`, `max_length=25` on `ReadinessDagRequest`), `already_held_doc_ids` (`max_length=50`), `expired_certificates` (`max_length=25`).
  - `CitizenProfileStrict` field bounds: `age` (`0..120`, `StrictInt`), `annual_income_inr` (`>= 0`), `attendance_pct` (`0..100`), `income_cert_days_old` (`>= 0`), `state` (`max_length=64`), `bank_account_status` (`max_length=32`). String numbers (e.g. `"45000"`) are rejected.
- **Session Ownership Header (`X-Session-Token`):**
  - `POST /api/intake/extract`, `POST /api/evaluate`, and `POST /api/readiness/dag` (when creating a new or tokenless session) mint and return an `X-Session-Token` response header.
  - `POST /api/intake/extract` does **not** echo `X-Session-Token` or overwrite stored draft data if an unauthenticated caller targets an existing draft session that already has a `session_token`.
  - All token comparisons use constant-time `secrets.compare_digest`. Callers must pass `X-Session-Token` when modifying an already-confirmed session (`is_profile_confirmed == 1`) or an existing token-protected readiness checklist:
    - `POST /api/intake/extract` returns **`403 Forbidden`** if the session is already confirmed and `X-Session-Token` is missing/mismatched.
    - `POST /api/evaluate` returns **`409 Conflict`** if the session is already confirmed, `confirmed_profile` differs from the stored `confirmed_profile_json`, and `X-Session-Token` is missing/mismatched.
    - `POST /api/readiness/dag` and `PATCH /api/readiness/{session_id}/{doc_id}` return **`403 Forbidden`** if the target session already has a `session_token` in SQLite and `X-Session-Token` is missing/mismatched.
- **Standard Error Payloads:**
  - `4xx` errors:
    ```json
    {
      "detail": "Human-readable error explanation"
    }
    ```
  - Unhandled `500 Internal Server Error` (global JSON exception handler):
    ```json
    {
      "detail": "An internal error occurred.",
      "disclaimer": "Guidance only - not a guarantee of official approval."
    }
    ```

---

## 1. `POST /api/intake/extract`
Scrubs PII via `redact_pii()`, then extracts structured citizen profile attributes from plain-language input using `GEMINI_MODEL` (default `google:gemini-3.5-flash-lite`) + LangGraph + PydanticAI, with deterministic regex fallback (`ai_mode: "fallback"`). Extracted values are sanitized via `_sanitize_extracted_profile()` and `_sanitize_llm_text()`. Does **not** evaluate eligibility.

### Intake Request
```json
{
  "session_id": "sess_01HZYX",
  "raw_text": "I am a 64 year old widow living in rural Maharashtra. My annual family income is around 45000 rupees and I do not have an income certificate yet.",
  "language": "en",
  "mode": "citizen",
  "existing_profile": {}
}
```
- `session_id` (`string | null`, optional): If omitted, backend generates `sess_<10-hex>`.
- `raw_text` (`string`, required, `1..4000` chars): Unstructured plain-language input.
- `language` (`"en" | "hi" | "mr"`, default `"en"`).
- `mode` (`"citizen" | "csc_operator"`, default `"citizen"`).
- `existing_profile` (`CitizenProfileStrict`, optional): Previously collected facts to merge/update.

### Intake Response (`200 OK`, includes `X-Session-Token` header)
```json
{
  "session_id": "sess_01HZYX",
  "mode": "citizen",
  "extracted_profile": {
    "age": 64,
    "gender": "female",
    "marital_status": "widow",
    "state": "Maharashtra",
    "residence_type": "rural",
    "annual_income_inr": 45000,
    "bpl_card_holder": null,
    "occupation": null,
    "social_category": null,
    "attendance_pct": null,
    "owns_pucca_house": null,
    "gram_sabha_priority": null,
    "owns_cultivable_land": null,
    "income_tax_payer": null,
    "is_pregnant_or_lactating": null,
    "skill_center_enrolled": null,
    "aadhaar_bank_seeded": null,
    "bank_account_status": null,
    "expired_certificates": null,
    "income_cert_days_old": null,
    "name_dob_mismatch": null,
    "application_record_id": null
  },
  "missing_fields": ["bpl_card_holder", "occupation"],
  "follow_up_questions": [
    "Please confirm whether you hold a BPL ration card.",
    "Please confirm your primary occupation."
  ],
  "contradictions": [
    {
      "field": "annual_income_inr",
      "previous_value": 45000,
      "new_value": 250000,
      "source_turn": "current_input",
      "reason": "Reported annual family income changed from '45000' to '250000'."
    }
  ],
  "ai_mode": "gemini",
  "requires_confirmation": true,
  "disclaimer": "Guidance only - not a guarantee of official approval."
}
```

---

## 2. `POST /api/evaluate`
Runs the **deterministic 4-state rule engine** and pre-submission risk scanner against a **human-confirmed** profile. Rejects `confirmed != true` with `400 Bad Request` and rejects unauthorized overwrites of confirmed profiles with `409 Conflict`.

### Evaluation Request
```json
{
  "session_id": "sess_01HZYX",
  "confirmed": true,
  "mode": "citizen",
  "confirmed_profile": {
    "age": 64,
    "marital_status": "widow",
    "state": "Maharashtra",
    "residence_type": "rural",
    "annual_income_inr": 45000,
    "bpl_card_holder": true,
    "occupation": "unemployed",
    "aadhaar_bank_seeded": false,
    "bank_account_status": "active",
    "name_dob_mismatch": false,
    "expired_certificates": ["DOC_INCOME_CERT"],
    "application_record_id": null
  },
  "scheme_ids": null,
  "language": "en"
}
```
- Optional pre-submission risk inputs on `confirmed_profile` (all default to `null` when untouched so they never bias evaluation):
  - `aadhaar_bank_seeded` (`boolean | null`)
  - `bank_account_status` (`"active" | "dormant"` or `null`)
  - `name_dob_mismatch` (`boolean | null`)
  - `expired_certificates` (`list[IdentifierStr] | null`, e.g. `["DOC_INCOME_CERT", "DOC_CASTE_CERT", "DOC_DOMICILE"]`)
  - `application_record_id` (`"APP_REC_CLEAN" | "APP_REC_08" | "APP_REC_09" | null`)

### Evaluation Response (`200 OK`, includes `X-Session-Token` header)
```json
{
  "session_id": "sess_01HZYX",
  "mode": "citizen",
  "evaluations": [
    {
      "scheme_id": "IGNWPS",
      "scheme_name": "Indira Gandhi National Widow Pension Scheme",
      "jurisdiction": "central",
      "source_label": "Synthetic rule snapshot modeled on myScheme guidelines - not live feed",
      "status": "ELIGIBLE",
      "discretionary": false,
      "citations": [
        {
          "clause_id": "IGNWPS-C1",
          "rule_text": "Applicant must be a widow.",
          "effective_date": "2023-04-01",
          "outcome": "PASS",
          "discretionary": false
        }
      ],
      "missing_fields": [],
      "conflicts": [],
      "near_miss_gaps": [],
      "plain_language_summary": "Meets all documented criteria for Indira Gandhi National Widow Pension Scheme."
    }
  ],
  "risk_warnings": [
    {
      "risk_code": "AADHAAR_UNSEEDED",
      "severity": "HIGH",
      "message": "Aadhaar-Bank NPCI seeding is inactive; DBT payouts will fail until seeded at bank/CSC."
    }
  ],
  "ai_mode": "fallback",
  "disclaimer": "Guidance only - not a guarantee of official approval."
}
```
- `status` enum: `"ELIGIBLE" | "INELIGIBLE" | "INCOMPLETE" | "CONFLICT"`.
- `near_miss_gaps`: populated on `"INELIGIBLE"` schemes with `{field, actual_value, required_condition, gap_summary, clause_id}`.
- When `language` is `"hi"` or `"mr"`, `translate_verdicts()` translates `plain_language_summary` while keeping `scheme_id`, `status`, `citations`, `missing_fields`, `conflicts`, and `near_miss_gaps` immutable.

---

## 3. `POST /api/readiness/dag`
Computes a deduplicated, prerequisite-ordered multi-phase document readiness plan and **critical-path wait time** using `NetworkX`.
- **Request:** `{"session_id": "...", "scheme_ids": ["IGNWPS", ...], "already_held_doc_ids": ["DOC_AADHAAR"]}` (`already_held_doc_ids` triggers dynamic recalculation of `office_groups`, `critical_path_days`, and `critical_path_doc_ids` while keeping held nodes visible in `dag_nodes` with `held: true`).
- **Validation & Persistence:** Rejects empty or unknown `scheme_ids` with `422 Unprocessable Entity`. Enforces `X-Session-Token` (`403 Forbidden` on mismatch if the session already has a stored `session_token`), or inserts/updates `citizen_sessions` (`is_profile_confirmed = 0`) with a newly minted `session_token` returned in the `X-Session-Token` response header. Preserves existing `status` and `is_completed` flags in `readiness_tracker`.
- **Response (`200 OK`, `ReadinessDagResponse`, includes `X-Session-Token` header):**
  - `session_id` (`string`)
  - `total_unique_docs` (`int`)
  - `critical_path_days` (`int`)
  - `critical_path_doc_ids` (`list[string]`, highlighted in the UI as critical wait-path steps)
  - `office_groups`: `[{issuing_office, docs: [{doc_id, name, avg_wait_days, fees_inr, prerequisites, status, required_by_schemes}]}]` (ordered into sequential office visit phases so prerequisites strictly precede dependents across and within offices; rendered sequentially as `Visit 1`, `Visit 2`, ...)
  - `dag_nodes`: `[{doc_id, name, avg_wait_days, held}]`
  - `dag_edges`: `[{"from": "<prereq_doc_id>", "to": "<doc_id>"}]` (resolved to human-readable `Requires first:` prerequisite chips)
  - `disclaimer` (`string`)

---

## 4. Session & Checklist Persistence Endpoints
- `GET /api/sessions?limit=25` (`limit` `1..100`): Lists recent sessions (`{sessions: [{session_id, mode, language, is_profile_confirmed, created_at, updated_at}], disclaimer}`).
- `GET /api/sessions/{session_id}`: Returns `{session_id, mode, language, raw_input_text, extracted_profile, confirmed_profile, is_profile_confirmed, evaluation_results, created_at, updated_at, disclaimer}` (`404` if missing).
- `GET /api/readiness/{session_id}`: Returns `{session_id, total_docs, completed_docs, completion_pct, documents: [{doc_id, name, issuing_office, avg_wait_days, status, is_completed, selected_scheme_ids, updated_at}], risk_warnings, disclaimer}` with `documents` ordered topologically (`sort_tracked_docs_topologically`) so prerequisites precede dependents, restoring all 4 statuses (`PENDING`, `IN_PROGRESS`, `OBTAINED`, `BLOCKED`) across page reloads (`404` if session or checklist missing).
- `PATCH /api/readiness/{session_id}/{doc_id}`: Request `{"is_completed": false, "status": "IN_PROGRESS"}` (or `"PENDING" | "IN_PROGRESS" | "OBTAINED" | "BLOCKED"`, setting `is_completed: true` when `"OBTAINED"`). Requires `X-Session-Token` (`403` on mismatch when the session has a stored token). Returns `{session_id, doc_id, status, is_completed, updated_at, disclaimer}` (`404` if missing or invalid `doc_id`).

---

## 5. `GET /api/eval/benchmark` & `POST /api/eval/benchmark/run`
- `GET /api/eval/benchmark?run=false` (default `run=false`): Returns the latest persisted row from `eval_runs` (auto-runs once if `eval_runs` is empty). Pass `?run=true` or call `POST /api/eval/benchmark/run` to execute and persist a new run across the 12 synthetic personas (84 scheme-level checks).
- Returns `run_id`, `created_at`, `total_personas`, `passed_personas`, `failed_personas`, `accuracy_pct`, `eligibility_accuracy_pct`, `checklist_completeness_pct`, `uncertain_handling_rate_pct`, `persona_results`, and `disclaimer`.
