import sqlite3
from pathlib import Path
from app.core.config import DB_PATH

SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS schemes (
    scheme_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    category TEXT NOT NULL,
    jurisdiction TEXT NOT NULL DEFAULT 'central',
    source_label TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    rules_json TEXT NOT NULL,
    required_doc_ids_json TEXT NOT NULL,
    effective_date TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents_dag (
    doc_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    issuing_office TEXT NOT NULL,
    avg_wait_days INTEGER NOT NULL DEFAULT 0,
    prerequisites_json TEXT NOT NULL,
    fees_inr INTEGER NOT NULL DEFAULT 0,
    validity_days INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS citizen_sessions (
    session_id TEXT PRIMARY KEY,
    persona_label TEXT,
    mode TEXT NOT NULL DEFAULT 'citizen',
    language TEXT NOT NULL DEFAULT 'en',
    raw_input_text TEXT,
    extracted_profile_json TEXT,
    confirmed_profile_json TEXT,
    is_profile_confirmed INTEGER NOT NULL DEFAULT 0,
    evaluation_results_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS readiness_tracker (
    tracker_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'IN_PROGRESS', 'OBTAINED', 'BLOCKED')),
    is_completed INTEGER NOT NULL DEFAULT 0,
    selected_scheme_ids_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (session_id, doc_id),
    FOREIGN KEY (session_id) REFERENCES citizen_sessions(session_id) ON DELETE CASCADE,
    FOREIGN KEY (doc_id) REFERENCES documents_dag(doc_id) ON DELETE CASCADE
);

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

CREATE TABLE IF NOT EXISTS eval_runs (
    run_id TEXT PRIMARY KEY,
    total_personas INTEGER NOT NULL,
    passed_personas INTEGER NOT NULL,
    failed_personas INTEGER NOT NULL,
    accuracy_pct REAL NOT NULL,
    results_json TEXT NOT NULL,
    triggered_by TEXT NOT NULL DEFAULT 'api',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
"""


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def get_connection(db_path: Path | str | None = None) -> sqlite3.Connection:
    target = Path(db_path) if db_path is not None else DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path | str | None = None) -> sqlite3.Connection:
    conn = get_connection(db_path)
    conn.executescript(SCHEMA_DDL)
    _ensure_column(conn, "schemes", "jurisdiction", "TEXT NOT NULL DEFAULT 'central'")
    _ensure_column(conn, "schemes", "source_label", "TEXT NOT NULL DEFAULT ''")
    _ensure_column(conn, "citizen_sessions", "mode", "TEXT NOT NULL DEFAULT 'citizen'")
    _ensure_column(conn, "citizen_sessions", "session_token", "TEXT")
    _ensure_column(conn, "readiness_tracker", "is_completed", "INTEGER NOT NULL DEFAULT 0")
    conn.commit()
    return conn
