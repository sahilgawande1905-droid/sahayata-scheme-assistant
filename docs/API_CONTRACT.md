# API Contract

- **Base URL:** `http://127.0.0.1:8000` (Vite dev server proxies `/api` from `http://localhost:5173`; frontend `client.ts` enforces a 20-second `AbortController` timeout per request)
- **Content-Type:** `application/json`
- **Mandatory Disclaimer:** Every response includes `"disclaimer": "Guidance only - not a guarantee of official approval."`
- **Strict Validation Rules (`422 Unprocessable Entity` on violation):**
  - All top-level request models (`IntakeExtractRequest`, `EvaluateRequest`, `ReadinessDagRequest`, `ReadinessUpdateRequest`, `DraftSessionUpdateRequest`, `OperatorLoginRequest`) and `CitizenProfileStrict` enforce `ConfigDict(extra="forbid")` — unknown or typo keys (e.g. `annual_income`) are rejected.
  - `confirmed` and `operator_override`: `StrictBool` (`confirmed` must be JSON boolean `true`; string `"true"` or `1` is rejected with `422`; `confirmed: false` is rejected with `400`).
  - `override_reason_code`: `Literal["VERIFIED_PHYSICAL_DOC", "CORRECTED_TYPO", "RESOLVED_CONFLICT_WITH_CITIZEN", "UPDATED_COUNTER_DETAIL"] | None` (`override_reason_note` `max_length=240`).
  - `raw_text`: `min_length=1`, `max_length=4000`.
  - `language`: `"en" | "hi" | "mr"`.
  - `session_id` and `doc_id` path parameters: `^[A-Za-z0-9_-]{2,64}$` (`min_length=2`, `max_length=64`; invalid `doc_id` on `PATCH` returns `404`).
  - `IdentifierStr` items (`scheme_ids`, `already_held_doc_ids`, `expired_certificates`, `application_record_id`): `^[A-Za-z0-9_-]{1,64}$` (`min_length=1`, `max_length=64`).
  - List caps: `scheme_ids` (`max_length=25` on `EvaluateRequest`; `min_length=1`, `max_length=25` on `ReadinessDagRequest`), `already_held_doc_ids` (`max_length=50`), `expired_certificates` (`max_length=25`).
  - `CitizenProfileStrict` field bounds: `age` (`0..120`, `StrictInt`), `annual_income_inr` (`>= 0`), `attendance_pct` (`0..100`), `income_cert_days_old` (`>= 0`), `state` (`max_length=64`), `bank_account_status` (`max_length=32`). String numbers (e.g. `"45000"`) are rejected.
- **Role & Session Ownership Boundaries (`Authorization: Bearer` + `X-Session-Token`):**
  - **CSC Operator Auth (`backend/app/core/auth.py`):** Stateless HMAC-SHA256 Bearer tokens (`8`-hour TTL, `TOKEN_TTL_SECONDS = 28800`) issued by `POST /api/operator/login` using constant-time `secrets.compare_digest` verification against `SAHAYATA_OPERATOR_ID` / `SAHAYATA_OPERATOR_PASSCODE` and signed with `SAHAYATA_OPERATOR_SECRET`. Any endpoint receiving an expired or invalid `Authorization: Bearer ...` header fails fast with **`401 Unauthorized`** via `_ensure_valid_operator_header`.
  - **Operator-Only Endpoints (`require_operator`, `401` when unauthenticated):** `GET /api/operator/me`, `GET /api/operator/audit-log`, `GET /api/operator/insights`, `GET /api/operator/rulebook`, `GET /api/sessions`, `GET /api/eval/benchmark`, `POST /api/eval/benchmark/run`.
  - **Dual-Authorized Session Read Endpoints (`_authorize_session_access(..., missing_status=401)`):** `GET /api/sessions/{session_id}` and `GET /api/readiness/{session_id}` require either a valid `csc_operator` Bearer token OR the matching citizen `X-Session-Token` (`401` if neither credential is sent, `403 Forbidden` if a wrong/mismatched token is supplied, `404` if missing).
  - **Citizen Ownership Token (`X-Session-Token`):** `POST /api/intake/extract`, `POST /api/evaluate`, and `POST /api/readiness/dag` mint and return an `X-Session-Token` header on creation (or when creating a tokenless session). All token comparisons use constant-time `secrets.compare_digest`:
    - `POST /api/intake/extract` targeting an existing tokenized session returns **`403 Forbidden`** before invoking the intake pipeline if neither operator Bearer nor matching `X-Session-Token` is sent; returns **`409 Conflict`** if `is_profile_confirmed == 1` even when called by an authorized owner or operator.
    - `PATCH /api/sessions/{session_id}/draft` requires valid `csc_operator` Bearer OR matching `X-Session-Token` (`403` otherwise) and returns **`409 Conflict`** if already confirmed (`is_profile_confirmed == 1`).
    - `POST /api/evaluate` requires matching `X-Session-Token` or valid `csc_operator` Bearer (`403` on draft/confirmed mismatch). On first confirmation (`0 -> 1`), `confirmed_profile_json` is snapshotted into immutable `original_confirmed_profile_json`. When a confirmed profile differs from `confirmed_profile_json`, returns **`409 Conflict`** unless called by an authenticated `csc_operator` with `operator_override: true`, and returns **`422 Unprocessable Entity`** (`"Operator profile amendments require a reason code."`) if `override_reason_code` is missing on an operator edit with field changes; valid overrides preserve `original_confirmed_profile_json`, `raw_input_text`, `session_token`, and `already_held_doc_ids`, set `mode = "csc_operator"`, and insert exact field diffs into `operator_audit_log`. Citizen callers sending `operator_override: true` still receive `409 Conflict`.
    - `POST /api/readiness/dag` and `PATCH /api/readiness/{session_id}/{doc_id}` require either valid `csc_operator` Bearer OR matching `X-Session-Token` (`403 Forbidden` if session has a stored `session_token` and credentials are missing/mismatched).
  - **CORS Headers (`backend/app/main.py`):** Allows `"Content-Type"`, `"Authorization"`, `"X-Session-Token"`, and `"Accept"`, and exposes `"X-Session-Token"`.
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

## 0. CSC Operator Authentication Endpoints

### `POST /api/operator/login`
Verifies operator credentials (`SAHAYATA_OPERATOR_ID`, `SAHAYATA_OPERATOR_PASSCODE`) and issues a stateless HMAC-SHA256 Bearer token.
- **Request (`OperatorLoginRequest`):**
  ```json
  {
    "operator_id": "CSC-MH-01",
    "passcode": "CSC-2026"
  }
  ```
- **Response (`200 OK`, `OperatorLoginResponse`):**
  ```json
  {
    "access_token": "<base64url_payload>.<base64url_hmac>",
    "token_type": "bearer",
    "operator_id": "CSC-MH-01",
    "role": "csc_operator",
    "expires_in": 28800,
    "disclaimer": "Guidance only - not a guarantee of official approval."
  }
  ```
- **Error (`401 Unauthorized`):** `{"detail": "Invalid operator credentials"}`.

### `GET /api/operator/me`
Requires `Authorization: Bearer <token>` (`Depends(require_operator)`). Returns `OperatorMeResponse`: `{"operator_id": "CSC-MH-01", "role": "csc_operator", "disclaimer": "..."}` (`401` on missing/invalid/expired token).

---

## 1. `POST /api/intake/extract`
Scrubs PII via `redact_pii()`, then extracts structured citizen profile attributes from plain-language input using `GEMINI_MODEL` (default `google:gemini-3.5-flash-lite`) + LangGraph + PydanticAI, with deterministic regex fallback (`ai_mode: "fallback"`). Enforces strict tri-state defaults (unmentioned booleans remain `null`, never `false`), extracts explicit held vs. negated document mentions across `en`, `hi`, and `mr` via `extract_mentioned_held_docs()` (for all 13 seeded `DOC_*` IDs), and merges `detected_held_doc_ids` (minus explicitly negated documents) with existing/user-selected `already_held_doc_ids` into `citizen_sessions.already_held_doc_ids_json`. Extracted values are sanitized via `_sanitize_extracted_profile()` and `_sanitize_llm_text()`. Does **not** evaluate eligibility. Effective `mode` in the persisted session and response is derived server-side (`"csc_operator"` when authenticated with a valid operator Bearer token; `"citizen"` otherwise).
- Targeting an existing tokenized draft session without valid ownership fails fast with `403` before running `run_intake_pipeline`. Targeting an already-confirmed session returns `409 Conflict` for valid owners/operators (`403` otherwise).

### Intake Request
```json
{
  "session_id": "sess_01HZYX",
  "raw_text": "I am a 64 year old widow living in rural Maharashtra. My annual family income is around 45000 rupees and I have an income certificate.",
  "language": "en",
  "mode": "citizen",
  "existing_profile": {},
  "already_held_doc_ids": ["DOC_AADHAAR"]
}
```
- `session_id` (`string | null`, optional): If omitted, backend generates `sess_<10-hex>`.
- `raw_text` (`string`, required, `1..4000` chars): Unstructured plain-language input.
- `language` (`"en" | "hi" | "mr"`, default `"en"`).
- `mode` (`"citizen" | "csc_operator"`, default `"citizen"`).
- `existing_profile` (`CitizenProfileStrict`, optional): Previously collected facts to merge/update.
- `already_held_doc_ids` (`list[IdentifierStr] | null`, optional): User/operator pre-selected document IDs merged safely with story-detected documents (respecting explicit negations in `raw_text`).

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
  "extracted_field_names": [
    "age",
    "gender",
    "marital_status",
    "state",
    "residence_type",
    "annual_income_inr"
  ],
  "detected_held_doc_ids": ["DOC_INCOME_CERT"],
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
Runs the **deterministic 4-state rule engine** and pre-submission risk scanner against a **human-confirmed** profile. Rejects `confirmed != true` with `400 Bad Request`. On first confirmation (`is_profile_confirmed` `0 -> 1`), snapshots `confirmed_profile_json` into immutable `original_confirmed_profile_json`. Rejects unauthorized draft/confirmed modifications with `403` or `409 Conflict` unless called by an authenticated `csc_operator` passing `operator_override: true` (preserving `raw_input_text`, `session_token`, `already_held_doc_ids`, and `original_confirmed_profile_json`). When an authenticated operator amends at least one profile field on an already-confirmed session, a non-empty `override_reason_code` is mandatory (`422` `"Operator profile amendments require a reason code."` if missing), and exact field diffs are inserted into `operator_audit_log`. Derives `mode` server-side (`"csc_operator"` for authenticated operator, `"citizen"` otherwise).

### Evaluation Request
```json
{
  "session_id": "sess_01HZYX",
  "confirmed": true,
  "mode": "citizen",
  "operator_override": false,
  "override_reason_code": null,
  "override_reason_note": null,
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
  - `application_record_id` (`IdentifierStr | null`, optional backend seed record identifier resolved via `synthetic_application_records`; omitted by the Step 2 citizen UI)
- `operator_override` (`StrictBool`, default `false`): Recognized only when caller presents a valid `csc_operator` Bearer token.
- `override_reason_code` (`OverrideReasonCode | null`, default `null`): Required when an operator modifies at least one profile field on an already-confirmed session (`"VERIFIED_PHYSICAL_DOC" | "CORRECTED_TYPO" | "RESOLVED_CONFLICT_WITH_CITIZEN" | "UPDATED_COUNTER_DETAIL"`).
- `override_reason_note` (`string | null`, `max_length=240`, default `null`): Optional operator amendment note (PII-redacted before storage in `operator_audit_log`).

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
      "source_label": "Modeled on public myScheme eligibility guidelines (local rule snapshot)",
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
      "failed_clauses": [],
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
- `discretionary`: forced `false` whenever `status == "INELIGIBLE"` so `"Local Officer Verification Required"` never fires on disqualified schemes.
- `near_miss_gaps`: populated on `"INELIGIBLE"` schemes with `{field, actual_value, required_condition, gap_summary, clause_id}`.
- `failed_clauses`: populated on `"INELIGIBLE"` schemes with `{field, operator, actual, expected, is_mutable}` (`age` and `gender` have `is_mutable: false`; all other fields have `is_mutable: true`).
- `plain_language_summary`: joins failed/conflict clauses cleanly with `"; "` (no `.;` double punctuation or raw quoted Python literals).
- When `language` is `"hi"` or `"mr"`, `translate_verdicts()` translates `plain_language_summary` while keeping `scheme_id`, `status`, `citations`, `missing_fields`, `conflicts`, `near_miss_gaps`, and `failed_clauses` immutable.

---

## 3. `POST /api/readiness/dag`
Computes a deduplicated, prerequisite-ordered multi-phase document readiness plan and **critical-path wait time** using `NetworkX`.
- **Request:** `{"session_id": "...", "scheme_ids": ["IGNWPS", ...], "already_held_doc_ids": ["DOC_AADHAAR"]}` (`already_held_doc_ids` triggers dynamic recalculation of `office_groups`, `remaining_docs`, `critical_path_days`, and `critical_path_doc_ids` while keeping held nodes visible in `dag_nodes` with `held: true`, `status: "OBTAINED"`).
- **Validation & `readiness_tracker` Sync:** Rejects empty or unknown `scheme_ids` with `422 Unprocessable Entity`. Authorizes via `csc_operator` Bearer token OR `X-Session-Token` (`403 Forbidden` on mismatch if the session has a stored `session_token`; `401` on invalid/expired Bearer token), or inserts/updates `citizen_sessions` (`is_profile_confirmed = 0`) with a newly minted `session_token` returned in the `X-Session-Token` response header. When `already_held_doc_ids` is omitted on an initial DAG call for a draft session, persisted `already_held_doc_ids_json` (e.g. intake-detected documents) automatically seeds the checklist.
  - Every `doc_id` in `already_held_doc_ids` is upserted in `readiness_tracker` as `status = 'OBTAINED', is_completed = 1`.
  - Any `doc_id` previously present in `citizen_sessions.already_held_doc_ids_json` and omitted from the new `already_held_doc_ids` list is reset to `status = 'PENDING', is_completed = 0`; existing `PENDING`, `IN_PROGRESS`, `OBTAINED`, and `BLOCKED` states for all other documents are preserved across refreshes.
- **Response (`200 OK`, `ReadinessDagResponse`, includes `X-Session-Token` when created/owned):**
  - `session_id` (`string`)
  - `total_unique_docs` (`int`)
  - `remaining_docs` (`int`)
  - `critical_path_days` (`int`)
  - `critical_path_doc_ids` (`list[string]`, highlighted in the UI as critical wait-path steps)
  - `office_groups`: `[{issuing_office, docs: [{doc_id, name, avg_wait_days, fees_inr, prerequisites, status, required_by_schemes}]}]` (ordered into sequential office visit phases so prerequisites strictly precede dependents across and within offices; rendered sequentially as `Visit 1`, `Visit 2`, ...)
  - `dag_nodes`: `[{doc_id, name, avg_wait_days, held, status, required_by_schemes}]`
  - `dag_edges`: `[{"from": "<prereq_doc_id>", "to": "<doc_id>"}]` (resolved to human-readable `Requires first:` prerequisite chips after filtering already-satisfied dependencies)
  - `disclaimer` (`string`)

---

## 4. Session & Checklist Persistence Endpoints
- `GET /api/sessions?limit=25` (`limit` `1..100`): **Operator-only (`401` if unauthenticated).** Lists recent sessions (`{sessions: [{session_id, mode, language, is_profile_confirmed, profile_summary, conflict_count, eligible_count, created_at, updated_at}], disclaimer}`).
- `GET /api/sessions/{session_id}`: **Dual-authorized (`401` if unauthenticated, `403` on wrong token, `404` if missing).** Returns `SessionDetailResponse`: `{session_id, mode, language, raw_input_text, extracted_profile, confirmed_profile, original_confirmed_profile, is_profile_confirmed, evaluation_results, intake_meta, risk_warnings, already_held_doc_ids, audit_trail, created_at, updated_at, disclaimer}` where `audit_trail` is `list[OperatorAuditEntry]` ordered newest-first.
- `PATCH /api/sessions/{session_id}/draft`: **Requires valid `X-Session-Token` or `csc_operator` Bearer (`403` otherwise, `404` if missing, `409` if already confirmed `is_profile_confirmed == 1`, `422` if `already_held_doc_ids` contains an unknown `doc_id`).** Request `DraftSessionUpdateRequest`: `{"extracted_profile": {...} | null, "contradictions": [...] | null, "already_held_doc_ids": [...] | null}`. Persists Step 2 draft field edits, held-document removals/updates, recomputes `intake_meta.missing_fields` across core fields, and saves dismissed contradictions; returns updated `SessionDetailResponse`.
- `GET /api/readiness/{session_id}`: **Dual-authorized (`401` if unauthenticated, `403` on wrong token, `404` if missing).** Returns `{session_id, total_docs, completed_docs, completion_pct, documents: [{doc_id, name, issuing_office, avg_wait_days, status, is_completed, selected_scheme_ids, updated_at}], risk_warnings, disclaimer}` with `documents` ordered topologically (`sort_tracked_docs_topologically`) so prerequisites precede dependents, restoring all 4 statuses (`PENDING`, `IN_PROGRESS`, `OBTAINED`, `BLOCKED`) across page reloads.
- `PATCH /api/readiness/{session_id}/{doc_id}`: Request `{"is_completed": false, "status": "IN_PROGRESS"}` (or `"PENDING" | "IN_PROGRESS" | "OBTAINED" | "BLOCKED"`, setting `is_completed: true` when `"OBTAINED"`). Requires `csc_operator` Bearer OR matching `X-Session-Token` (`403` on mismatch; `401` on invalid Bearer). Synchronizes `citizen_sessions.already_held_doc_ids_json` (adds `doc_id` on `OBTAINED`, removes it otherwise) and recalculates active DAG metrics. Returns `{session_id, doc_id, status, is_completed, updated_at, completed_docs, total_docs, completion_pct, remaining_docs, critical_path_days, already_held_doc_ids, disclaimer}` (`404` if missing or invalid `doc_id`).

---

## 5. `GET /api/eval/benchmark` & `POST /api/eval/benchmark/run`
- **Operator-only (`Depends(require_operator)`, returns `401` when unauthenticated).**
- `GET /api/eval/benchmark?run=false` (default `run=false`): Returns the latest persisted row from `eval_runs` matching the current `benchmark_version` (auto-runs once if stale or empty). Pass `?run=true` or call `POST /api/eval/benchmark/run` to execute and persist a new run across the 12 practice personas (84 scheme-level checks).
- Returns `run_id`, `created_at`, `total_personas`, `passed_personas`, `failed_personas`, `accuracy_pct`, `eligibility_accuracy_pct`, `checklist_completeness_pct`, `uncertain_handling_rate_pct`, `matched_checks`, `total_checks`, `benchmark_version`, `persona_results` (each with `outcome_category` and diagnostic `notes`), and `disclaimer`.

---

## 6. Operator Governance & Rulebook APIs

All three governance endpoints require `Depends(require_operator)` (`401 Unauthorized` when missing, malformed, or expired Bearer token).

### `GET /api/operator/audit-log?limit=50`
Returns recent operator profile amendment rows from `operator_audit_log` ordered newest-first (`limit` `1..200`, default `50`).
- **Response (`200 OK`, `OperatorAuditLogResponse`):**
  ```json
  {
    "entries": [
      {
        "id": 1,
        "session_id": "sess_01HZYX",
        "operator_id": "CSC-MH-01",
        "action_type": "PROFILE_AMENDMENT",
        "reason_code": "RESOLVED_CONFLICT_WITH_CITIZEN",
        "reason_note": "Citizen clarified not a tax filer",
        "field_diffs": [
          {"field": "income_tax_payer", "old_value": true, "new_value": false}
        ],
        "created_at": "2027-01-02T17:20:00+00:00"
      }
    ],
    "total_count": 1,
    "disclaimer": "Guidance only - not a guarantee of official approval."
  }
  ```

### `GET /api/operator/insights`
Computes live aggregate session, risk, and scheme metrics directly from SQLite.
- **Response (`200 OK`, `OperatorInsightsResponse`):**
  `{total_sessions, citizen_sessions_count, operator_assisted_count, confirmed_sessions_count, open_conflict_sessions, total_amendments, top_risk_warnings: [{code, message, count}], scheme_match_counts: [{scheme_id, scheme_name, eligible_count, incomplete_count, conflict_count}], disclaimer}`.

### `GET /api/operator/rulebook`
Returns all active seeded schemes directly from SQLite with resolved document metadata.
- **Response (`200 OK`, `OperatorRulebookResponse`):**
  `{schemes: [{scheme_id, name, department, category, jurisdiction, version, effective_from, source_label, description, has_discretionary, clauses: [{clause_id, field, operator, value, effective_date, discretionary, rule_text}], required_docs: [{doc_id, name, issuing_office, avg_wait_days, fees_inr, validity_days, prerequisites}]}], total_schemes, disclaimer}`.
