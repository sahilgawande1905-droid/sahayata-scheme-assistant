# API Contract

- **Base URL:** `http://localhost:8000`
- **Content-Type:** `application/json`
- **Mandatory Disclaimer:** Every response below includes `"disclaimer": "Guidance only - not a guarantee of official approval."`
- **Strict Profile Schema (`CitizenProfileStrict`, `extra="forbid"`):** Unknown/typo keys (e.g. `annual_income`), negative age/income, age `> 120`, and string numbers (e.g. `"45000"`) are rejected with `422 Unprocessable Entity`.
- **Standard Error Shape:**
  ```json
  {
    "detail": "Human-readable error explanation"
  }
  ```

---

## 1. `POST /api/intake/extract`
Extracts structured citizen profile attributes from plain-language input using `GEMINI_MODEL` (default `google:gemini-3.5-flash-lite`) + LangGraph + PydanticAI, with deterministic regex fallback (`ai_mode: "fallback"`). Does **not** evaluate eligibility.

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
- `session_id` (`string | null`, optional): If omitted, backend generates a new `session_id`.
- `raw_text` (`string`, required): Unstructured plain-language input.
- `language` (`string`, default `"en"`): ISO language code (`"en"`, `"hi"`, `"mr"`).
- `mode` (`"citizen" | "csc_operator"`, default `"citizen"`): Assisted-mode workflow flag persisted on the session.
- `existing_profile` (`CitizenProfileStrict`, optional): Previously collected facts to merge/update.

### Response (`200 OK`)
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
    "aadhaar_bank_seeded": null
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
Runs the **deterministic 4-state rule engine** and pre-submission risk scanner against a **human-confirmed** profile. Rejects unconfirmed profiles with `400 Bad Request`.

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

### Response (`200 OK`)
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
- `status` enum: `"ELIGIBLE" | "INELIGIBLE" | "INCOMPLETE" | "CONFLICT"`
- `near_miss_gaps`: populated on `"INELIGIBLE"` schemes with `{field, actual_value, required_condition, gap_summary, clause_id}`.

---

## 3. `POST /api/readiness/dag`
Computes a deduplicated, office-grouped document readiness plan and **critical-path wait time** using `NetworkX`. Rejects empty or unknown `scheme_ids` with `422 Unprocessable Entity`.

---

## 4. Session & Checklist Persistence Endpoints
- `GET /api/sessions?limit=25`: Lists recent synthetic sessions (`session_id`, `mode`, `language`, `is_profile_confirmed`, `created_at`, `updated_at`).
- `GET /api/sessions/{session_id}`: Returns saved `extracted_profile`, `confirmed_profile`, `mode`, `evaluation_results`, and timestamps (`404` if missing).
- `GET /api/readiness/{session_id}`: Returns persisted checklist rows from `readiness_tracker` (`total_docs`, `completed_docs`, `completion_pct`, `documents`, `risk_warnings`; `404` if missing).
- `PATCH /api/readiness/{session_id}/{doc_id}`: Body `{"is_completed": true, "status": "OBTAINED"}` (optional `status`). Updates persistence in `readiness_tracker` (`404` if missing).

---

## 5. `GET /api/eval/benchmark` & `POST /api/eval/benchmark/run`
- `GET /api/eval/benchmark?run=false` (default `run=false`): Returns the latest persisted row from `eval_runs` (auto-runs once if `eval_runs` is empty). Pass `?run=true` or call `POST /api/eval/benchmark/run` to execute and persist a new run.
- Returns `total_personas`, `passed_personas`, `failed_personas`, `accuracy_pct`, `eligibility_accuracy_pct`, `checklist_completeness_pct`, `uncertain_handling_rate_pct`, and `persona_results`.
