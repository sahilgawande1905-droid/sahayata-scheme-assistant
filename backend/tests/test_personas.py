import os
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.core.auth import create_operator_token
from app.core.config import MANDATORY_DISCLAIMER
from app.db.database import init_db
from app.db.seed import seed_database
from app.main import app
from app.services.benchmark_runner import SYNTHETIC_PERSONAS
from app.services.dag_planner import build_readiness_dag
from app.services.risk_scanner import scan_submission_risks
from app.services.rule_evaluator import evaluate_profile


@pytest.fixture(scope="module")
def db_conn(tmp_path_factory):
    db_file = tmp_path_factory.mktemp("data") / "test_gw2.db"
    orig_env = os.environ.get("GW2_DB_PATH")
    os.environ["GW2_DB_PATH"] = str(db_file)
    # Re-point config.DB_PATH for API tests
    import app.core.config as cfg
    import app.db.database as db_mod

    orig_cfg_path = cfg.DB_PATH
    orig_db_path = db_mod.DB_PATH
    cfg.DB_PATH = Path(db_file)
    db_mod.DB_PATH = Path(db_file)

    conn = init_db(db_file)
    seed_database(conn)
    yield conn
    conn.close()
    cfg.DB_PATH = orig_cfg_path
    db_mod.DB_PATH = orig_db_path
    if orig_env is None:
        os.environ.pop("GW2_DB_PATH", None)
    else:
        os.environ["GW2_DB_PATH"] = orig_env


@pytest.fixture(scope="module")
def client(db_conn):
    with TestClient(app) as c:
        yield c


@pytest.mark.parametrize("persona", SYNTHETIC_PERSONAS, ids=[p["persona_id"] for p in SYNTHETIC_PERSONAS])
def test_synthetic_persona_4_state_and_risks(db_conn, persona):
    evals = evaluate_profile(db_conn, persona["profile"])
    actual_map = {e["scheme_id"]: e["status"] for e in evals}

    for scheme_id, expected_status in persona["expected_statuses"].items():
        assert actual_map[scheme_id] == expected_status, (
            f"{persona['persona_id']} failed on {scheme_id}: "
            f"expected {expected_status}, got {actual_map[scheme_id]}"
        )

    # Every evaluation must include dated clause citations and discretionary boolean
    for item in evals:
        assert len(item["citations"]) >= 1
        for cite in item["citations"]:
            assert cite["clause_id"]
            assert cite["effective_date"]
            assert isinstance(cite["discretionary"], bool)

    actual_risks = {r["risk_code"] for r in scan_submission_risks(persona["profile"])}
    for expected_risk in persona["expected_risks"]:
        assert expected_risk in actual_risks


def test_missing_boolean_field_never_defaults_to_false(db_conn):
    """PMAY_G requires owns_pucca_house == False. If omitted/None, it MUST be INCOMPLETE, never ELIGIBLE."""
    profile = {
        "residence_type": "rural",
        "annual_income_inr": 80000,
        "gram_sabha_priority": True,
        # owns_pucca_house intentionally omitted
    }
    evals = evaluate_profile(db_conn, profile, scheme_ids=["PMAY_G"])
    assert len(evals) == 1
    assert evals[0]["status"] == "INCOMPLETE"
    assert "owns_pucca_house" in evals[0]["missing_fields"]


def test_hitl_gate_rejects_unconfirmed_evaluate(client):
    resp = client.post(
        "/api/evaluate",
        json={
            "session_id": "sess_unconfirmed_test",
            "confirmed": False,
            "confirmed_profile": {"age": 65, "bpl_card_holder": True},
        },
    )
    assert resp.status_code == 400
    assert "confirmed=true" in resp.json()["detail"]


def test_intake_extract_stub_and_evaluate_flow(client):
    intake_resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": "I am a 64 year old widow in rural Maharashtra.",
            "language": "en",
        },
    )
    assert intake_resp.status_code == 200
    intake_data = intake_resp.json()
    assert intake_data["requires_confirmation"] is True
    assert intake_data["disclaimer"] == MANDATORY_DISCLAIMER
    session_id = intake_data["session_id"]
    token = intake_resp.headers["X-Session-Token"]

    eval_resp = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": token},
        json={
            "session_id": session_id,
            "confirmed": True,
            "confirmed_profile": {
                "age": 64,
                "gender": "female",
                "marital_status": "widow",
                "annual_income_inr": 45000,
                "bpl_card_holder": True,
                "aadhaar_bank_seeded": False,
            },
        },
    )
    assert eval_resp.status_code == 200
    eval_data = eval_resp.json()
    assert eval_data["disclaimer"] == MANDATORY_DISCLAIMER
    statuses = {e["scheme_id"]: e["status"] for e in eval_data["evaluations"]}
    assert statuses["IGNWPS"] == "ELIGIBLE"
    assert statuses["IGNOAPS"] == "ELIGIBLE"
    assert any(r["risk_code"] == "AADHAAR_UNSEEDED" for r in eval_data["risk_warnings"])


def test_dag_planner_dedup_and_critical_path(db_conn, client):
    # IGNWPS requires: AADHAAR (0), BANK_SEED (3, prereq AADHAAR), WIDOW_CERT (10, prereq DEATH_CERT+AADHAAR), INCOME_CERT (7, prereq AADHAAR)
    # IGNOAPS requires: AADHAAR (0), BANK_SEED (3), AGE_PROOF (5, prereq AADHAAR), BPL_CARD (12, prereq AADHAAR+INCOME_CERT)
    # Critical path without AADHAAR held: AADHAAR(0) -> INCOME_CERT(7) -> BPL_CARD(12) = 19 days
    dag = build_readiness_dag(
        db_conn,
        scheme_ids=["IGNWPS", "IGNOAPS"],
        already_held_doc_ids=["DOC_AADHAAR"],
    )
    assert dag["critical_path_days"] == 19
    assert dag["critical_path_doc_ids"] == ["DOC_INCOME_CERT", "DOC_BPL_CARD"]

    # Check deduplication via API endpoint
    resp = client.post(
        "/api/readiness/dag",
        json={
            "session_id": "sess_dag_test",
            "scheme_ids": ["IGNWPS", "IGNOAPS"],
            "already_held_doc_ids": ["DOC_AADHAAR"],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["disclaimer"] == MANDATORY_DISCLAIMER
    assert data["critical_path_days"] == 19
    offices = {g["issuing_office"] for g in data["office_groups"]}
    assert "Tehsildar / Revenue Office" in offices
    assert "Food & Civil Supplies Office" in offices


def test_eval_benchmark_endpoint(client):
    op_headers = {"Authorization": f"Bearer {create_operator_token('CSC-MH-01')}"}
    resp = client.get("/api/eval/benchmark?run=true", headers=op_headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["total_personas"] == len(SYNTHETIC_PERSONAS)
    assert data["passed_personas"] == len(SYNTHETIC_PERSONAS)
    assert data["failed_personas"] == 0
    assert data["accuracy_pct"] == 100.0
    assert data["disclaimer"] == MANDATORY_DISCLAIMER
