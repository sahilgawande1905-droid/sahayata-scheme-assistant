# API Contract

- **Base URL:** `http://127.0.0.1:8000` (Vite dev server proxies `/api` from `http://localhost:5173`)
- **Content-Type:** `application/json`
- **Mandatory Disclaimer:** Every response includes `"disclaimer": "Guidance only - not a guarantee of official approval."`
- **Strict Validation Rules (`422 Unprocessable Entity` on violation):**
  - All top-level request models (`IntakeExtractRequest`, `EvaluateRequest`, `ReadinessDagRequest`, `ReadinessUpdateRequest`) and `CitizenProfileStrict` enforce `ConfigDict(extra="forbid")` — unknown or typo keys (e.g. `annual_income`) are rejected.
  - `confirmed`: `StrictBool` (must be JSON boolean `true`; string `"true"` or `1` is rejected with `422`; `false` is rejected with `400`).
  - `raw_text`: `min_length=1`, `max_length=4000`.
  - `language`: `"en" | "hi" | "mr"`.
  - `session_id`: `^[A-Za-z0-9_-]{2,64}$` (`min_length=2`, `max_length=64`).
  - `doc_id`: `^[A-Za-z0-9_-]{2,64}$` on `PATCH /api/readiness/{session_id}/{doc_id}` (returns `404` if invalid or missing).
  - `scheme_ids`: `max_length=25` on `EvaluateRequest`; `min_length=1`, `max_length=25` on `ReadinessDagRequest`.
  - `already_held_doc_ids`: `max_length=50` on `ReadinessDagRequest`.
  - `CitizenProfileStrict` numeric bounds: `age` (`0..120`), `annual_income_inr` (`>= 0`), `attendance_pct` (`0..100`), `income_cert_days_old` (`>= 0`). String numbers (e.g. `"45000"`) are rejected.
- **Session Ownership Header (`X-Session-Token`):**
  - `POST /api/intake/extract` and `POST /api/evaluate` mint/return an `X-Session-Token` response header.
  - Callers must pass `X-Session-Token` when modifying an already-confirmed session (`is_profile_confirmed == 1`):
    - `POST /api/intake/extract` returns **`403 Forbidden`** if the session is already confirmed and `X-Session-Token` is missing/mismatched.
    - `POST /api/evaluate` returns **`409 Conflict`** if the session is already confirmed, `confirmed_profile` differs from the stored `confirmed_profile_json`, and `X-Session-Token` is missing/mismatched.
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

### Request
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

### Response (`200 OK`, includes `X-Session-Token` header)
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
      "reason": "Field 'annual_income_inr' changed from '45000' to '250000'."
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

### Request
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
    "aadhaar_bank_seeded": false
  },
  "scheme_ids": null,
  "language": "en"
}
```

### Response (`200 OK`, includes `X-Session-Token` header)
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
Computes a deduplicated, office-grouped document readiness plan and **critical-path wait time** using `NetworkX`.
- Request: `{"session_id": "...", "scheme_ids": ["IGNWPS", ...], "already_held_doc_ids": []}`.
- Rejects empty or unknown `scheme_ids` with `422 Unprocessable Entity`.
- Creates the session row with `is_profile_confirmed = 0` if it does not exist yet (`INSERT OR IGNORE`), and preserves any existing `status` / `is_completed` flags in `readiness_tracker`.

---

## 4. Session & Checklist Persistence Endpoints
- `GET /api/sessions?limit=25` (`limit` `1..100`): Lists recent synthetic sessions (`session_id`, `mode`, `language`, `is_profile_confirmed`, `created_at`, `updated_at`).
- `GET /api/sessions/{session_id}`: Returns saved `raw_input_text`, `extracted_profile`, `confirmed_profile`, `is_profile_confirmed`, `mode`, `evaluation_results`, and timestamps (`404` if missing).
- `GET /api/readiness/{session_id}`: Returns persisted checklist rows from `readiness_tracker` (`total_docs`, `completed_docs`, `completion_pct`, `documents`, `risk_warnings`; `404` if session or checklist missing).
- `PATCH /api/readiness/{session_id}/{doc_id}`: Body `{"is_completed": true, "status": "OBTAINED"}` (optional `status`: `"PENDING" | "IN_PROGRESS" | "OBTAINED" | "BLOCKED"`). Updates persistence in `readiness_tracker` (`404` if missing or invalid `doc_id`).

---

## 5. `GET /api/eval/benchmark` & `POST /api/eval/benchmark/run`
- `GET /api/eval/benchmark?run=false` (default `run=false`): Returns the latest persisted row from `eval_runs` (auto-runs once if `eval_runs` is empty). Pass `?run=true` or call `POST /api/eval/benchmark/run` to execute and persist a new run across the 12 synthetic personas (84 scheme-level checks).
- Returns `run_id`, `created_at`, `total_personas`, `passed_personas`, `failed_personas`, `accuracy_pct`, `eligibility_accuracy_pct`, `checklist_completeness_pct`, `uncertain_handling_rate_pct`, `persona_results`, and `disclaimer`.
