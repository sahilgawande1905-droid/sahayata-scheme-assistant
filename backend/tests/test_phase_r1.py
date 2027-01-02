import os
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.core.auth import create_operator_token
from app.core.config import MANDATORY_DISCLAIMER
from app.db.database import init_db
from app.db.seed import DOCUMENTS_SEED, SCHEMES_SEED, seed_database
from app.main import app
from app.services import ai_intake
from app.services.ai_intake import ExtractedProfileSchema, FollowUpOutput, extract_mentioned_held_docs


@pytest.fixture()
def isolated_db(tmp_path):
    db_file = tmp_path / "phase_r1_test.db"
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


def test_intake_extract_farmer_income_cert_bank_unseeded_and_strict_tristate(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    sid = "sess_r1_farmer_tristate"
    raw_text = (
        "45-year-old farmer in Maharashtra with Rs 65,000 income "
        "who has an income certificate and bank is not linked to Aadhaar"
    )
    resp = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": raw_text, "language": "en"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["detected_held_doc_ids"] == ["DOC_INCOME_CERT"]
    assert "DOC_BANK_SEED" not in data["detected_held_doc_ids"]
    assert "DOC_AADHAAR" not in data["detected_held_doc_ids"]

    prof = data["extracted_profile"]
    assert prof["age"] == 45
    assert prof["occupation"] == "farmer"
    assert prof["state"] == "Maharashtra"
    assert prof["annual_income_inr"] == 65000
    assert prof["aadhaar_bank_seeded"] is False

    # Unmentioned booleans MUST stay None (never defaulted to False)
    for unmentioned_bool in (
        "income_tax_payer",
        "owns_pucca_house",
        "bpl_card_holder",
        "owns_cultivable_land",
        "gram_sabha_priority",
        "is_pregnant_or_lactating",
        "skill_center_enrolled",
        "name_dob_mismatch",
    ):
        assert prof[unmentioned_bool] is None, f"{unmentioned_bool} was {prof[unmentioned_bool]!r}, expected None"

    assert set(data["extracted_field_names"]) == {
        "age",
        "state",
        "annual_income_inr",
        "occupation",
        "aadhaar_bank_seeded",
    }

    tok = resp.headers["X-Session-Token"]
    detail = client.get(f"/api/sessions/{sid}", headers={"X-Session-Token": tok}).json()
    assert detail["already_held_doc_ids"] == ["DOC_INCOME_CERT"]

    # Calling /api/readiness/dag without explicit already_held_doc_ids preserves detected held docs
    dag_resp = client.post(
        "/api/readiness/dag",
        headers={"X-Session-Token": tok},
        json={"session_id": sid, "scheme_ids": ["IGNWPS"]},
    )
    assert dag_resp.status_code == 200
    dag_nodes = {n["doc_id"]: n for n in dag_resp.json()["dag_nodes"]}
    assert dag_nodes["DOC_INCOME_CERT"]["held"] is True
    assert dag_nodes["DOC_INCOME_CERT"]["status"] == "OBTAINED"


def test_negated_doc_mentions_never_held_and_remove_previously_held(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    # Helper-level checks across negations & multilingual phrases
    held_neg1, miss_neg1 = extract_mentioned_held_docs("I do not have an income certificate")
    assert held_neg1 == []
    assert miss_neg1 == ["DOC_INCOME_CERT"]

    held_neg2, miss_neg2 = extract_mentioned_held_docs("no income certificate")
    assert held_neg2 == []
    assert miss_neg2 == ["DOC_INCOME_CERT"]

    held_pos, miss_pos = extract_mentioned_held_docs("farmer has income certificate and aadhaar linked to bank")
    assert "DOC_INCOME_CERT" in held_pos
    assert "DOC_BANK_SEED" in held_pos
    assert miss_pos == []

    held_hi, miss_hi = extract_mentioned_held_docs(
        "मेरे पास आय प्रमाणपत्र और खतौनी है लेकिन बीपीएल कार्ड नहीं है।"
    )
    assert "DOC_INCOME_CERT" in held_hi
    assert "DOC_LAND_RECORD" in held_hi
    assert "DOC_BPL_CARD" not in held_hi
    assert "DOC_BPL_CARD" in miss_hi

    held_mr, miss_mr = extract_mentioned_held_docs(
        "माझ्याकडे उत्पन्न प्रमाणपत्र आणि ७/१२ उतारा आहे पण जातीचा दाखला नाही."
    )
    assert "DOC_INCOME_CERT" in held_mr
    assert "DOC_LAND_RECORD" in held_mr
    assert "DOC_CASTE_CERT" not in held_mr
    assert "DOC_CASTE_CERT" in miss_mr

    # All 13 seeded DOC_* IDs covered across en/hi/mr
    all_held, all_miss = extract_mentioned_held_docs(
        "I have Aadhaar card, domicile certificate, annual family income certificate, "
        "caste certificate, BPL ration card, spouse death certificate, widow certificate, "
        "age proof certificate, bonafide student certificate, 7/12 extract, "
        "no-pucca-house declaration, MCP card, and NPCI seeding confirmation."
    )
    assert set(all_held) == {d["doc_id"] for d in DOCUMENTS_SEED}
    assert all_miss == []

    # Draft update removes previously held DOC_INCOME_CERT when explicitly negated
    sid = "sess_r1_negate_draft"
    r1 = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": "farmer has income certificate and Aadhaar card."},
    )
    assert r1.status_code == 200
    tok = r1.headers["X-Session-Token"]
    assert set(r1.json()["detected_held_doc_ids"]) == {"DOC_INCOME_CERT", "DOC_AADHAAR"}

    r2 = client.post(
        "/api/intake/extract",
        headers={"X-Session-Token": tok},
        json={
            "session_id": sid,
            "raw_text": "I do not have an income certificate.",
            "existing_profile": r1.json()["extracted_profile"],
        },
    )
    assert r2.status_code == 200
    assert "DOC_INCOME_CERT" not in r2.json()["detected_held_doc_ids"]

    detail = client.get(f"/api/sessions/{sid}", headers={"X-Session-Token": tok}).json()
    assert detail["already_held_doc_ids"] == ["DOC_AADHAAR"]


def test_llm_mode_respects_tristate_and_doc_extraction(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "mock-r1-key")

    async def fake_extract(*_args, **_kwargs):
        return SimpleNamespace(
            output=ExtractedProfileSchema(
                age=45,
                occupation="farmer",
                state="Maharashtra",
                annual_income_inr=65000,
                aadhaar_bank_seeded=False,
                contradictions=[],
            )
        )

    async def fake_followup(*_args, **_kwargs):
        return SimpleNamespace(output=FollowUpOutput(questions=[]))

    monkeypatch.setattr(ai_intake, "_get_extract_agent", lambda: SimpleNamespace(run=fake_extract))
    monkeypatch.setattr(ai_intake, "_get_followup_agent", lambda: SimpleNamespace(run=fake_followup))

    resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": "45-year-old farmer in Maharashtra with Rs 65,000 income who has an income certificate and bank is not linked to Aadhaar",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ai_mode"] == "gemini"
    assert data["detected_held_doc_ids"] == ["DOC_INCOME_CERT"]
    assert data["extracted_profile"]["income_tax_payer"] is None
    assert data["extracted_profile"]["owns_pucca_house"] is None
    assert data["extracted_profile"]["aadhaar_bank_seeded"] is False


def test_operator_override_audit_log_preserves_original_and_diffs(client, isolated_db, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_ID", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_PASSCODE", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_SECRET", raising=False)

    sid = "sess_r1_audit_trail"
    r_in = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": "I am a 65 year old farmer with BPL card and pay income tax."},
    )
    assert r_in.status_code == 200
    citizen_tok = r_in.headers["X-Session-Token"]

    original_profile = {
        "age": 65,
        "occupation": "farmer",
        "bpl_card_holder": True,
        "income_tax_payer": True,
        "owns_cultivable_land": True,
        "aadhaar_bank_seeded": False,
    }
    r_confirm = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": citizen_tok},
        json={"session_id": sid, "confirmed": True, "confirmed_profile": original_profile},
    )
    assert r_confirm.status_code == 200

    op_tok = create_operator_token("CSC-MH-01")
    op_headers = {"Authorization": f"Bearer {op_tok}"}

    # Missing override_reason_code returns 422
    amended_1 = {**original_profile, "income_tax_payer": False}
    r_no_reason = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": amended_1,
            "operator_override": True,
        },
    )
    assert r_no_reason.status_code == 422
    assert r_no_reason.json()["detail"] == "Operator profile amendments require a reason code."

    # With override_reason_code succeeds, writes diff, preserves original_confirmed_profile
    r_amend_1 = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": amended_1,
            "operator_override": True,
            "override_reason_code": "RESOLVED_CONFLICT_WITH_CITIZEN",
            "override_reason_note": "Citizen clarified not a tax filer",
        },
    )
    assert r_amend_1.status_code == 200

    # Second amendment to verify ordering and immutability of original_confirmed_profile
    amended_2 = {**amended_1, "aadhaar_bank_seeded": True}
    r_amend_2 = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": sid,
            "confirmed": True,
            "confirmed_profile": amended_2,
            "operator_override": True,
            "override_reason_code": "VERIFIED_PHYSICAL_DOC",
            "override_reason_note": "Checked NPCI seeding slip",
        },
    )
    assert r_amend_2.status_code == 200

    # Verify DB table directly
    db_rows = isolated_db.execute(
        "SELECT * FROM operator_audit_log WHERE session_id = ? ORDER BY id ASC",
        (sid,),
    ).fetchall()
    assert len(db_rows) == 2
    assert db_rows[0]["operator_id"] == "CSC-MH-01"
    assert db_rows[0]["action_type"] == "PROFILE_AMENDMENT"
    assert db_rows[0]["reason_code"] == "RESOLVED_CONFLICT_WITH_CITIZEN"

    # Verify GET /api/sessions/{id}
    detail = client.get(f"/api/sessions/{sid}", headers=op_headers).json()
    assert detail["original_confirmed_profile"]["income_tax_payer"] is True
    assert detail["original_confirmed_profile"]["aadhaar_bank_seeded"] is False
    assert detail["confirmed_profile"]["income_tax_payer"] is False
    assert detail["confirmed_profile"]["aadhaar_bank_seeded"] is True
    assert len(detail["audit_trail"]) == 2
    # Newest-first
    assert detail["audit_trail"][0]["reason_code"] == "VERIFIED_PHYSICAL_DOC"
    assert detail["audit_trail"][0]["field_diffs"] == [
        {"field": "aadhaar_bank_seeded", "old_value": False, "new_value": True}
    ]
    assert detail["audit_trail"][1]["reason_code"] == "RESOLVED_CONFLICT_WITH_CITIZEN"
    assert detail["audit_trail"][1]["field_diffs"] == [
        {"field": "income_tax_payer", "old_value": True, "new_value": False}
    ]

    # Verify GET /api/operator/audit-log
    audit_log_resp = client.get("/api/operator/audit-log?limit=50", headers=op_headers)
    assert audit_log_resp.status_code == 200
    entries = audit_log_resp.json()["entries"]
    assert len(entries) == 2
    assert entries[0]["session_id"] == sid
    assert entries[0]["reason_code"] == "VERIFIED_PHYSICAL_DOC"
    assert entries[0]["field_diffs"] == [
        {"field": "aadhaar_bank_seeded", "old_value": False, "new_value": True}
    ]


def test_operator_governance_and_rulebook_endpoints_auth_and_live_counts(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    monkeypatch.delenv("SAHAYATA_OPERATOR_SECRET", raising=False)

    # Unauthenticated requests must receive 401
    for path in ("/api/operator/audit-log", "/api/operator/insights", "/api/operator/rulebook"):
        assert client.get(path).status_code == 401
        expired = create_operator_token("CSC-MH-01", ttl_seconds=-5)
        assert client.get(path, headers={"Authorization": f"Bearer {expired}"}).status_code == 401

    op_headers = {"Authorization": f"Bearer {create_operator_token('CSC-MH-01')}"}

    # Seed live session activity:
    # 1) Citizen session with CONFLICT and AADHAAR_UNSEEDED risk
    r_c1 = client.post(
        "/api/evaluate",
        json={
            "session_id": "sess_gov_c1",
            "confirmed": True,
            "confirmed_profile": {
                "age": 65,
                "occupation": "farmer",
                "bpl_card_holder": True,
                "income_tax_payer": True,
                "owns_cultivable_land": True,
                "aadhaar_bank_seeded": False,
            },
        },
    )
    assert r_c1.status_code == 200

    # 2) Operator-assisted confirmed session eligible for PM_KISAN + EXPIRED_CERTIFICATE risk
    r_op2 = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": "sess_gov_op2",
            "confirmed": True,
            "confirmed_profile": {
                "age": 45,
                "occupation": "farmer",
                "owns_cultivable_land": True,
                "income_tax_payer": False,
                "income_cert_days_old": 400,
            },
        },
    )
    assert r_op2.status_code == 200

    # 3) Unconfirmed citizen draft session
    r_draft = client.post(
        "/api/intake/extract",
        json={"session_id": "sess_gov_draft3", "raw_text": "I am a 20 year old student."},
    )
    assert r_draft.status_code == 200

    pre_ins = client.get("/api/operator/insights", headers=op_headers).json()
    assert pre_ins["open_conflict_sessions"] == 1
    assert pre_ins["total_amendments"] == 0

    # 4) Operator amends sess_gov_c1 to resolve conflict
    r_amend = client.post(
        "/api/evaluate",
        headers=op_headers,
        json={
            "session_id": "sess_gov_c1",
            "confirmed": True,
            "confirmed_profile": {
                "age": 65,
                "occupation": "farmer",
                "bpl_card_holder": True,
                "income_tax_payer": False,
                "owns_cultivable_land": True,
                "aadhaar_bank_seeded": False,
            },
            "operator_override": True,
            "override_reason_code": "RESOLVED_CONFLICT_WITH_CITIZEN",
        },
    )
    assert r_amend.status_code == 200

    # Check live insights
    ins_resp = client.get("/api/operator/insights", headers=op_headers)
    assert ins_resp.status_code == 200
    ins = ins_resp.json()
    assert ins["disclaimer"] == MANDATORY_DISCLAIMER
    assert ins["total_sessions"] == 3
    assert ins["citizen_sessions_count"] == 1  # sess_gov_draft3 (sess_gov_c1 was updated to csc_operator on amend)
    assert ins["operator_assisted_count"] == 2
    assert ins["confirmed_sessions_count"] == 2
    assert ins["open_conflict_sessions"] == 0
    assert ins["total_amendments"] == 1

    risk_map = {w["code"]: w["count"] for w in ins["top_risk_warnings"]}
    assert risk_map["AADHAAR_UNSEEDED"] == 1
    assert risk_map["EXPIRED_CERTIFICATE"] == 1

    scheme_map = {s["scheme_id"]: s for s in ins["scheme_match_counts"]}
    assert len(scheme_map) == len(SCHEMES_SEED)
    assert scheme_map["PM_KISAN"]["eligible_count"] == 2
    assert scheme_map["PM_KISAN"]["conflict_count"] == 0

    # Check rulebook endpoint
    rb_resp = client.get("/api/operator/rulebook", headers=op_headers)
    assert rb_resp.status_code == 200
    rb = rb_resp.json()
    assert rb["disclaimer"] == MANDATORY_DISCLAIMER
    assert rb["total_schemes"] == len(SCHEMES_SEED)
    rb_schemes = {s["scheme_id"]: s for s in rb["schemes"]}
    pm_kisan = rb_schemes["PM_KISAN"]
    assert pm_kisan["jurisdiction"] == "central"
    assert pm_kisan["effective_from"] == "2023-11-01"
    assert pm_kisan["version"]
    assert pm_kisan["source_label"]
    assert pm_kisan["has_discretionary"] is False
    assert len(pm_kisan["clauses"]) == 3
    doc_names = {d["doc_id"]: d for d in pm_kisan["required_docs"]}
    assert doc_names["DOC_LAND_RECORD"]["name"] == "7/12 Extract / Land Ownership Record"
    assert doc_names["DOC_LAND_RECORD"]["issuing_office"] == "Talathi / Revenue Office"
    assert doc_names["DOC_LAND_RECORD"]["avg_wait_days"] == 7
    assert rb_schemes["PMAY_G"]["has_discretionary"] is True
