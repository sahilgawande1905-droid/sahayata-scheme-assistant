import base64
import json
import os
import time
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.core.auth import (
    TOKEN_TTL_SECONDS,
    create_operator_token,
    decode_operator_token,
    verify_operator_credentials,
)
from app.core.config import MANDATORY_DISCLAIMER
from app.db.database import init_db
from app.db.seed import seed_database
from app.main import app


@pytest.fixture()
def isolated_db(tmp_path):
    db_file = tmp_path / "auth_test.db"
    orig_env = os.environ.get("GW2_DB_PATH")
    os.environ["GW2_DB_PATH"] = str(db_file)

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


@pytest.fixture()
def client(isolated_db):
    with TestClient(app) as c:
        yield c


def test_operator_login_and_me_success(client, monkeypatch):
    monkeypatch.delenv("SAHAYATA_OPERATOR_ID", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_PASSCODE", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_SECRET", raising=False)

    login_resp = client.post(
        "/api/operator/login",
        json={"operator_id": " CSC-MH-01 ", "passcode": " CSC-2026 "},
    )
    assert login_resp.status_code == 200
    data = login_resp.json()
    assert data["token_type"] == "bearer"
    assert data["operator_id"] == "CSC-MH-01"
    assert data["role"] == "csc_operator"
    assert data["expires_in"] == TOKEN_TTL_SECONDS
    assert data["access_token"]
    assert data["disclaimer"] == MANDATORY_DISCLAIMER

    me_resp = client.get(
        "/api/operator/me",
        headers={"Authorization": f"Bearer {data['access_token']}"},
    )
    assert me_resp.status_code == 200
    me_data = me_resp.json()
    assert me_data["operator_id"] == "CSC-MH-01"
    assert me_data["role"] == "csc_operator"


def test_operator_login_invalid_credentials_returns_401(client, monkeypatch):
    monkeypatch.delenv("SAHAYATA_OPERATOR_ID", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_PASSCODE", raising=False)

    bad_pass = client.post(
        "/api/operator/login",
        json={"operator_id": "CSC-MH-01", "passcode": "wrong-passcode"},
    )
    assert bad_pass.status_code == 401
    assert bad_pass.json()["detail"] == "Invalid operator credentials"

    bad_id = client.post(
        "/api/operator/login",
        json={"operator_id": "UNKNOWN-CSC", "passcode": "CSC-2026"},
    )
    assert bad_id.status_code == 401
    assert bad_id.json()["detail"] == "Invalid operator credentials"

    empty_id = client.post(
        "/api/operator/login",
        json={"operator_id": "", "passcode": "CSC-2026"},
    )
    assert empty_id.status_code == 401


def test_operator_me_rejects_missing_malformed_tampered_and_expired_tokens(client, monkeypatch):
    monkeypatch.delenv("SAHAYATA_OPERATOR_SECRET", raising=False)

    # Missing header
    assert client.get("/api/operator/me").status_code == 401

    # Wrong scheme
    valid_token = create_operator_token("CSC-MH-01")
    assert client.get(
        "/api/operator/me",
        headers={"Authorization": f"Token {valid_token}"},
    ).status_code == 401

    # Malformed token strings
    for bad in ("not-a-jwt", "onlyonepart.", ".missingpayload", "a.b.c"):
        assert decode_operator_token(bad) is None
        assert client.get(
            "/api/operator/me",
            headers={"Authorization": f"Bearer {bad}"},
        ).status_code == 401

    # Tampered signature
    payload_part, sig_part = valid_token.split(".")
    flipped_char = "A" if sig_part[0] != "A" else "B"
    tampered_sig = f"{payload_part}.{flipped_char}{sig_part[1:]}"
    assert decode_operator_token(tampered_sig) is None
    assert client.get(
        "/api/operator/me",
        headers={"Authorization": f"Bearer {tampered_sig}"},
    ).status_code == 401

    # Tampered payload with original signature
    tampered_payload_bytes = json.dumps(
        {"sub": "ADMIN", "role": "csc_operator", "iat": int(time.time()), "exp": int(time.time()) + 3600}
    ).encode("utf-8")
    tampered_payload_b64 = base64.urlsafe_b64encode(tampered_payload_bytes).rstrip(b"=").decode("ascii")
    assert decode_operator_token(f"{tampered_payload_b64}.{sig_part}") is None
    assert client.get(
        "/api/operator/me",
        headers={"Authorization": f"Bearer {tampered_payload_b64}.{sig_part}"},
    ).status_code == 401

    # Expired token
    expired_token = create_operator_token("CSC-MH-01", ttl_seconds=-10)
    assert decode_operator_token(expired_token) is None
    assert client.get(
        "/api/operator/me",
        headers={"Authorization": f"Bearer {expired_token}"},
    ).status_code == 401


def test_operator_env_overrides_and_secret_rotation(client, monkeypatch):
    monkeypatch.setenv("SAHAYATA_OPERATOR_ID", "CSC-KA-99")
    monkeypatch.setenv("SAHAYATA_OPERATOR_PASSCODE", "KA-SECRET-99")
    monkeypatch.setenv("SAHAYATA_OPERATOR_SECRET", "custom-signing-secret-xyz")

    assert verify_operator_credentials("CSC-MH-01", "CSC-2026") is False
    assert verify_operator_credentials("CSC-KA-99", "KA-SECRET-99") is True

    # Old default credentials must fail
    old_login = client.post(
        "/api/operator/login",
        json={"operator_id": "CSC-MH-01", "passcode": "CSC-2026"},
    )
    assert old_login.status_code == 401

    # New credentials succeed
    new_login = client.post(
        "/api/operator/login",
        json={"operator_id": "CSC-KA-99", "passcode": "KA-SECRET-99"},
    )
    assert new_login.status_code == 200
    custom_token = new_login.json()["access_token"]

    me_resp = client.get(
        "/api/operator/me",
        headers={"Authorization": f"Bearer {custom_token}"},
    )
    assert me_resp.status_code == 200
    assert me_resp.json()["operator_id"] == "CSC-KA-99"
    assert me_resp.json()["role"] == "csc_operator"

    # Token issued under custom secret must fail when secret rotates
    monkeypatch.setenv("SAHAYATA_OPERATOR_SECRET", "rotated-secret-123")
    assert decode_operator_token(custom_token) is None
    assert client.get(
        "/api/operator/me",
        headers={"Authorization": f"Bearer {custom_token}"},
    ).status_code == 401


def test_unauthenticated_read_and_benchmark_endpoints_return_401(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    sid = "sess_unauth_reads"
    r_in = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": "I am a 62 year old widow in Maharashtra."},
    )
    assert r_in.status_code == 200
    tok = r_in.headers["X-Session-Token"]

    r_dag = client.post(
        "/api/readiness/dag",
        headers={"X-Session-Token": tok},
        json={"session_id": sid, "scheme_ids": ["IGNWPS"]},
    )
    assert r_dag.status_code == 200

    assert client.get("/api/sessions").status_code == 401
    assert client.get(f"/api/sessions/{sid}").status_code == 401
    assert client.get(f"/api/readiness/{sid}").status_code == 401
    assert client.get("/api/eval/benchmark").status_code == 401
    assert client.post("/api/eval/benchmark/run").status_code == 401


def test_wrong_session_token_returns_403_and_blocks_draft_overwrite(client, isolated_db, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    sid = "sess_idor_guard"
    r_in = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": "I am a 64 year old widow earning 45000."},
    )
    assert r_in.status_code == 200
    tok = r_in.headers["X-Session-Token"]

    r_dag = client.post(
        "/api/readiness/dag",
        headers={"X-Session-Token": tok},
        json={"session_id": sid, "scheme_ids": ["IGNWPS"]},
    )
    assert r_dag.status_code == 200

    wrong_headers = {"X-Session-Token": "wrong-citizen-token"}
    assert client.get(f"/api/sessions/{sid}", headers=wrong_headers).status_code == 403
    assert client.get(f"/api/readiness/{sid}", headers=wrong_headers).status_code == 403

    # Verify intake_extract fails fast with 403 BEFORE running pipeline and does not overwrite
    from app.services import ai_intake

    pipeline_called = False

    async def spy_pipeline(*_args, **_kwargs):
        nonlocal pipeline_called
        pipeline_called = True
        raise AssertionError("run_intake_pipeline should not be invoked for unauthorized draft access")

    monkeypatch.setattr("app.api.routes.run_intake_pipeline", spy_pipeline)
    r_overwrite = client.post(
        "/api/intake/extract",
        headers=wrong_headers,
        json={"session_id": sid, "raw_text": "I am a 20 year old student."},
    )
    assert r_overwrite.status_code == 403
    assert pipeline_called is False

    # Original citizen draft remains intact
    detail = client.get(f"/api/sessions/{sid}", headers={"X-Session-Token": tok}).json()
    assert detail["extracted_profile"]["age"] == 64


def test_operator_can_list_read_override_in_place_and_update_readiness(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_ID", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_PASSCODE", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_SECRET", raising=False)

    sid = "sess_op_override"
    raw_story = "I am a 65 year old farmer with a BPL card and I also pay income tax."
    r_in = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": raw_story},
    )
    assert r_in.status_code == 200
    citizen_tok = r_in.headers["X-Session-Token"]

    conflicting_profile = {
        "age": 65,
        "occupation": "farmer",
        "bpl_card_holder": True,
        "income_tax_payer": True,
        "owns_cultivable_land": True,
    }
    r_eval = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": citizen_tok},
        json={"session_id": sid, "confirmed": True, "confirmed_profile": conflicting_profile},
    )
    assert r_eval.status_code == 200

    r_dag = client.post(
        "/api/readiness/dag",
        headers={"X-Session-Token": citizen_tok},
        json={
            "session_id": sid,
            "scheme_ids": ["PM_KISAN"],
            "already_held_doc_ids": ["DOC_AADHAAR"],
        },
    )
    assert r_dag.status_code == 200

    # Operator logs in
    op_tok = client.post(
        "/api/operator/login",
        json={"operator_id": "CSC-MH-01", "passcode": "CSC-2026"},
    ).json()["access_token"]
    op_headers = {"Authorization": f"Bearer {op_tok}"}

    # Operator can list and read citizen session
    listed = client.get("/api/sessions", headers=op_headers)
    assert listed.status_code == 200
    assert any(s["session_id"] == sid for s in listed.json()["sessions"])

    op_detail = client.get(f"/api/sessions/{sid}", headers=op_headers)
    assert op_detail.status_code == 200
    assert op_detail.json()["raw_input_text"] == raw_story

    # Operator without operator_override=True gets 409 when changing confirmed profile
    resolved_profile = {**conflicting_profile, "income_tax_payer": False}
    r_no_override = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": resolved_profile,
        },
    )
    assert r_no_override.status_code == 409

    # Operator without override_reason_code gets 422 when changing confirmed profile
    r_missing_reason = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": resolved_profile,
            "operator_override": True,
        },
    )
    assert r_missing_reason.status_code == 422
    assert r_missing_reason.json()["detail"] == "Operator profile amendments require a reason code."

    # Operator with operator_override=True and override_reason_code updates in place
    r_override = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": resolved_profile,
            "operator_override": True,
            "override_reason_code": "RESOLVED_CONFLICT_WITH_CITIZEN",
            "override_reason_note": "Citizen clarified not a taxpayer",
        },
    )
    assert r_override.status_code == 200
    assert r_override.json()["mode"] == "csc_operator"
    pm_kisan_status = next(
        e["status"] for e in r_override.json()["evaluations"] if e["scheme_id"] == "PM_KISAN"
    )
    assert pm_kisan_status == "ELIGIBLE"

    # Verify in-place update preserved raw_input_text, already_held_doc_ids, and citizen X-Session-Token
    updated_detail = client.get(f"/api/sessions/{sid}", headers={"X-Session-Token": citizen_tok})
    assert updated_detail.status_code == 200
    ud = updated_detail.json()
    assert ud["mode"] == "csc_operator"
    assert ud["raw_input_text"] == raw_story
    assert ud["already_held_doc_ids"] == ["DOC_AADHAAR"]
    assert ud["confirmed_profile"]["income_tax_payer"] is False

    # Operator can also update readiness doc status
    r_patch = client.patch(
        f"/api/readiness/{sid}/DOC_LAND_RECORD",
        headers=op_headers,
        json={"is_completed": True, "status": "OBTAINED"},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["status"] == "OBTAINED"


def test_citizen_cannot_use_operator_override_on_confirmed_session(client):
    sid = "sess_no_spoof_override"
    r1 = client.post(
        "/api/evaluate",
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": {"age": 64, "marital_status": "widow", "bpl_card_holder": True},
        },
    )
    assert r1.status_code == 200
    citizen_tok = r1.headers["X-Session-Token"]

    # Non-owner citizen attempting to modify confirmed session with operator_override=True must still get 409
    r_spoof = client.post(
        "/api/evaluate",
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": {"age": 20, "occupation": "student"},
            "operator_override": True,
        },
    )
    assert r_spoof.status_code == 409

    # Even with citizen X-Session-Token, operator_override=True without operator Bearer token must get 409
    r_spoof_with_tok = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": citizen_tok},
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": {"age": 20, "occupation": "student"},
            "operator_override": True,
        },
    )
    assert r_spoof_with_tok.status_code == 409

    # Citizen's own legitimate re-evaluation without operator_override still succeeds
    r_legit = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": citizen_tok},
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": {"age": 65, "marital_status": "widow", "bpl_card_holder": True},
        },
    )
    assert r_legit.status_code == 200


def test_expired_bearer_token_returns_401_across_session_endpoints(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_SECRET", raising=False)

    sid = "sess_expired_bearer_guard"
    r_in = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": "I am a 62 year old widow in Maharashtra."},
    )
    assert r_in.status_code == 200
    citizen_tok = r_in.headers["X-Session-Token"]

    r_dag = client.post(
        "/api/readiness/dag",
        headers={"X-Session-Token": citizen_tok},
        json={"session_id": sid, "scheme_ids": ["IGNWPS"]},
    )
    assert r_dag.status_code == 200

    expired_headers = {"Authorization": f"Bearer {create_operator_token('CSC-MH-01', ttl_seconds=-10)}"}

    assert client.get(f"/api/sessions/{sid}", headers=expired_headers).status_code == 401
    assert (
        client.post(
            "/api/evaluate",
            headers=expired_headers,
            json={
                "session_id": sid,
                "confirmed": True,
                "confirmed_profile": {"age": 62, "marital_status": "widow", "bpl_card_holder": True},
            },
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/readiness/dag",
            headers=expired_headers,
            json={"session_id": sid, "scheme_ids": ["IGNWPS"]},
        ).status_code
        == 401
    )
    assert (
        client.patch(
            f"/api/readiness/{sid}/DOC_AADHAAR",
            headers=expired_headers,
            json={"is_completed": True, "status": "OBTAINED"},
        ).status_code
        == 401
    )
    assert client.get(f"/api/readiness/{sid}", headers=expired_headers).status_code == 401


def test_confirmed_session_intake_extract_returns_403_unowned_and_409_owned(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_SECRET", raising=False)

    sid = "sess_confirmed_reextract"
    r_eval = client.post(
        "/api/evaluate",
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": {"age": 64, "marital_status": "widow", "bpl_card_holder": True},
        },
    )
    assert r_eval.status_code == 200
    citizen_tok = r_eval.headers["X-Session-Token"]
    op_headers = {"Authorization": f"Bearer {create_operator_token('CSC-MH-01')}"}

    # Unowned / wrong citizen token -> 403
    assert (
        client.post(
            "/api/intake/extract",
            json={"session_id": sid, "raw_text": "I am a 20 year old student."},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/intake/extract",
            headers={"X-Session-Token": "wrong-token"},
            json={"session_id": sid, "raw_text": "I am a 20 year old student."},
        ).status_code
        == 403
    )

    # Valid citizen owner -> 409 Conflict
    r_owner = client.post(
        "/api/intake/extract",
        headers={"X-Session-Token": citizen_tok},
        json={"session_id": sid, "raw_text": "I am a 20 year old student."},
    )
    assert r_owner.status_code == 409

    # Valid CSC operator -> 409 Conflict
    r_op = client.post(
        "/api/intake/extract",
        headers=op_headers,
        json={"session_id": sid, "raw_text": "I am a 20 year old student."},
    )
    assert r_op.status_code == 409
