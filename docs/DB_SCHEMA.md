# SQLite Database Schema (`data/gw2.db`)

All persistence uses a single local SQLite file at `data/gw2.db`.
Every connection opened via `get_connection()` enables Write-Ahead Logging (`PRAGMA journal_mode = WAL;`), lock wait tolerance (`PRAGMA busy_timeout = 5000;`), and foreign key enforcement (`PRAGMA foreign_keys = ON;`).
JSON columns are stored as `TEXT` containing valid JSON strings.

---

## 1. `schemes`
Stores dated synthetic welfare schemes (modeled on `myScheme` guidelines) and their deterministic rule clauses.

```sql
CREATE TABLE IF NOT EXISTS schemes (
    scheme_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    category TEXT NOT NULL,
    jurisdiction TEXT NOT NULL DEFAULT 'central',
    source_label TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    rules_json TEXT NOT NULL,              -- JSON array of rule clauses: [{clause_id, field, operator, value, effective_date, discretionary, rule_text}]
    required_doc_ids_json TEXT NOT NULL,   -- JSON array of doc_id strings referencing documents_dag
    effective_date TEXT NOT NULL,          -- ISO-8601 date (YYYY-MM-DD)
    is_active INTEGER NOT NULL DEFAULT 1,  -- 1 = active, 0 = inactive
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

---

## 2. `documents_dag`
Stores the 13 document nodes, issuing offices, synthetic wait times, fees, and prerequisite edges for `NetworkX` DAG computation.

```sql
CREATE TABLE IF NOT EXISTS documents_dag (
    doc_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    issuing_office TEXT NOT NULL,
    avg_wait_days INTEGER NOT NULL DEFAULT 0,
    prerequisites_json TEXT NOT NULL,      -- JSON array of prerequisite doc_id strings (directed edges: prereq -> doc_id)
    fees_inr INTEGER NOT NULL DEFAULT 0,
    validity_days INTEGER,                 -- NULL if non-expiring
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

---

## 3. `citizen_sessions`
Stores synthetic/prototype intake sessions, draft vs. confirmed profiles, ownership tokens, and evaluation outputs. **Zero real citizen PII** (`raw_input_text` is scrubbed via `redact_pii()` before storage).

```sql
CREATE TABLE IF NOT EXISTS citizen_sessions (
    session_id TEXT PRIMARY KEY,
    persona_label TEXT,                    -- Optional synthetic label (e.g., 'SYNTH_PERSONA_01')
    mode TEXT NOT NULL DEFAULT 'citizen',  -- 'citizen' | 'csc_operator'
    language TEXT NOT NULL DEFAULT 'en',   -- 'en' | 'hi' | 'mr'
    raw_input_text TEXT,
    extracted_profile_json TEXT,           -- Draft JSON from AI extraction / fallback
    confirmed_profile_json TEXT,           -- Human-confirmed JSON after Review Gate
    is_profile_confirmed INTEGER NOT NULL DEFAULT 0, -- 1 = confirmed by user/operator, 0 = draft
    evaluation_results_json TEXT,          -- Deterministic 4-state evaluation output JSON
    session_token TEXT,                    -- Per-session ownership token (added via _ensure_column migration)
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

---

## 4. `readiness_tracker`
Tracks per-session 4-state document acquisition status (`PENDING`, `IN_PROGRESS`, `OBTAINED`, `BLOCKED`) across selected schemes.
- Calling `POST /api/readiness/dag` verifies `X-Session-Token` (`403` on mismatch) if `citizen_sessions.session_token` is already set, or inserts/updates `citizen_sessions` with `is_profile_confirmed = 0` and a newly minted `session_token` returned in the `X-Session-Token` response header. Existing `status` and `is_completed` values in `readiness_tracker` are preserved across checklist refreshes and `already_held_doc_ids` recalculations (`ON CONFLICT(session_id, doc_id) DO UPDATE SET selected_scheme_ids_json = ...`).
- Calling `PATCH /api/readiness/{session_id}/{doc_id}` persists `status` (`PENDING`, `IN_PROGRESS`, `OBTAINED`, or `BLOCKED`) and sets `is_completed = 1` when `status == 'OBTAINED'` (`0` otherwise); `GET /api/readiness/{session_id}` restores all 4 statuses topologically.

```sql
CREATE TABLE IF NOT EXISTS readiness_tracker (
    tracker_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'IN_PROGRESS', 'OBTAINED', 'BLOCKED')),
    is_completed INTEGER NOT NULL DEFAULT 0, -- 1 when OBTAINED, 0 otherwise
    selected_scheme_ids_json TEXT NOT NULL, -- JSON array of scheme_ids requiring this doc
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (session_id, doc_id),
    FOREIGN KEY (session_id) REFERENCES citizen_sessions(session_id) ON DELETE CASCADE,
    FOREIGN KEY (doc_id) REFERENCES documents_dag(doc_id) ON DELETE CASCADE
);
```

---

## 5. `synthetic_application_records`
Stores the 3 separate synthetic pre-submission application risk records (`APP_REC_CLEAN`, `APP_REC_08`, `APP_REC_09`) modeling clean records, unseeded Aadhaar, dormant bank accounts, expired certificates, and demographic mismatches independently of citizen profiles, selectable via Step 2's optional mock validation dropdown.

```sql
CREATE TABLE IF NOT EXISTS synthetic_application_records (
    record_id TEXT PRIMARY KEY,
    persona_id TEXT NOT NULL,
    aadhaar_bank_seeded INTEGER,
    bank_account_status TEXT,
    expired_certificates_json TEXT NOT NULL DEFAULT '[]',
    income_cert_days_old INTEGER,
    name_dob_mismatch INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

---

## 6. `eval_runs`
Stores results from synthetic persona benchmark runs (`12` personas, `84` scheme-level checks).

```sql
CREATE TABLE IF NOT EXISTS eval_runs (
    run_id TEXT PRIMARY KEY,
    total_personas INTEGER NOT NULL,
    passed_personas INTEGER NOT NULL,
    failed_personas INTEGER NOT NULL,
    accuracy_pct REAL NOT NULL,
    results_json TEXT NOT NULL,            -- JSON object with KPIs and per-persona expected vs. actual 4-state results
    triggered_by TEXT NOT NULL DEFAULT 'api', -- 'api' | 'cli' | 'ci'
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```
