import json
import os
from pathlib import Path
from types import SimpleNamespace
import pytest
from fastapi.testclient import TestClient

from app.core.auth import create_operator_token
from app.core.config import MANDATORY_DISCLAIMER
from app.db.database import init_db
from app.db.seed import seed_database
from app.main import app
from app.services import ai_intake
from app.services.ai_intake import ExtractedProfileSchema, FollowUpOutput
from app.services.dag_planner import build_readiness_dag
from app.services.rule_evaluator import evaluate_profile


@pytest.fixture()
def isolated_db(tmp_path):
    db_file = tmp_path / "edge_test.db"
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


def test_exact_boundary_values(isolated_db):
    # IGNWPS: age between [40, 79], annual_income_inr <= 100000
    at_min_age_and_max_income = {
        "marital_status": "widow",
        "age": 40,
        "bpl_card_holder": True,
        "annual_income_inr": 100000,
    }
    res_pass = evaluate_profile(isolated_db, at_min_age_and_max_income, scheme_ids=["IGNWPS"])
    assert res_pass[0]["status"] == "ELIGIBLE"

    below_min_age = {
        "marital_status": "widow",
        "age": 39,
        "bpl_card_holder": True,
        "annual_income_inr": 100000,
    }
    res_fail_age = evaluate_profile(isolated_db, below_min_age, scheme_ids=["IGNWPS"])
    assert res_fail_age[0]["status"] == "INELIGIBLE"

    above_max_income = {
        "marital_status": "widow",
        "age": 40,
        "bpl_card_holder": True,
        "annual_income_inr": 100001,
    }
    res_fail_inc = evaluate_profile(isolated_db, above_max_income, scheme_ids=["IGNWPS"])
    assert res_fail_inc[0]["status"] == "INELIGIBLE"


def test_multi_field_conflict_in_one_profile(isolated_db):
    profile = {
        "age": 30,
        "gender": "male",
        "is_pregnant_or_lactating": True,
        "bpl_card_holder": True,
        "income_tax_payer": True,
        "occupation": "farmer",
        "owns_cultivable_land": True,
        "annual_income_inr": 150000,
    }
    evals = {e["scheme_id"]: e for e in evaluate_profile(isolated_db, profile)}
    assert evals["PMMVY"]["status"] == "CONFLICT"
    assert len(evals["PMMVY"]["conflicts"]) >= 1
    assert evals["PM_KISAN"]["status"] == "CONFLICT"
    assert len(evals["PM_KISAN"]["conflicts"]) >= 1


def test_mixed_state_citizen_all_four_states_simultaneously(isolated_db):
    # Single profile producing ELIGIBLE, INELIGIBLE, INCOMPLETE, and CONFLICT at once
    mixed_profile = {
        "age": 24,
        "gender": "female",
        "is_pregnant_or_lactating": True,
        "bpl_card_holder": True,
        "annual_income_inr": 45000,
        "occupation": "farmer",
        "owns_cultivable_land": True,
        "income_tax_payer": True,  # conflicts with bpl_card_holder on PM_KISAN & IGNOAPS
        # residence_type & owns_pucca_house omitted -> PMAY_G is INCOMPLETE
    }
    evals = {e["scheme_id"]: e["status"] for e in evaluate_profile(isolated_db, mixed_profile)}
    assert evals["PMMVY"] == "ELIGIBLE"
    assert evals["STATE_POST_MATRIC_SCHOLARSHIP"] == "INELIGIBLE"
    assert evals["PMAY_G"] == "INCOMPLETE"
    assert evals["PM_KISAN"] == "CONFLICT"


def test_dag_cycle_detection(isolated_db, client):
    # Introduce a cycle: DOC_AADHAAR -> DOC_INCOME_CERT -> DOC_AADHAAR
    isolated_db.execute(
        "UPDATE documents_dag SET prerequisites_json = ? WHERE doc_id = 'DOC_AADHAAR'",
        (json.dumps(["DOC_INCOME_CERT"]),),
    )
    isolated_db.commit()

    with pytest.raises(ValueError, match="cycle"):
        build_readiness_dag(isolated_db, scheme_ids=["IGNWPS"])

    resp = client.post(
        "/api/readiness/dag",
        json={"session_id": "sess_cycle", "scheme_ids": ["IGNWPS"]},
    )
    assert resp.status_code == 422
    assert "cycle" in resp.json()["detail"].lower()


def test_intake_extract_offline_fallback_mode(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": "I am a 64 year old widow living in a rural village with annual income 45000 and BPL card.",
            "language": "hi",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ai_mode"] == "fallback"
    assert data["requires_confirmation"] is True
    assert data["disclaimer"] == MANDATORY_DISCLAIMER
    assert data["extracted_profile"]["age"] == 64
    assert data["extracted_profile"]["marital_status"] == "widow"
    assert data["extracted_profile"]["residence_type"] == "rural"
    assert data["extracted_profile"]["bpl_card_holder"] is True
    assert data["extracted_profile"]["annual_income_inr"] == 45000


def test_intake_extract_mocked_pydanticai_mode(client, monkeypatch):
    async def fake_extract_run(*_args, **_kwargs):
        return SimpleNamespace(
            output=ExtractedProfileSchema(
                age=21,
                gender="female",
                occupation="student",
                annual_income_inr=120000,
                social_category="OBC",
                contradictions=[],
            )
        )

    async def fake_followup_run(*_args, **_kwargs):
        return SimpleNamespace(
            output=FollowUpOutput(questions=["Please confirm your marital status."])
        )

    monkeypatch.setenv("GOOGLE_API_KEY", "mock-test-key")
    monkeypatch.setattr(
        ai_intake,
        "_get_extract_agent",
        lambda: SimpleNamespace(run=fake_extract_run),
    )
    monkeypatch.setattr(
        ai_intake,
        "_get_followup_agent",
        lambda: SimpleNamespace(run=fake_followup_run),
    )

    resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": "I am a 21 year old OBC female student with 1.2 lakh family income.",
            "language": "en",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ai_mode"] == "gemini"
    assert data["extracted_profile"]["age"] == 21
    assert data["extracted_profile"]["occupation"] == "student"
    assert data["extracted_profile"]["social_category"] == "OBC"
    assert data["follow_up_questions"] == ["Please confirm your marital status."]
    assert data["disclaimer"] == MANDATORY_DISCLAIMER


def test_intake_extract_smoke_regression_maharashtra_widow_aadhaar(client, monkeypatch, caplog):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    with caplog.at_level("WARNING"):
        resp = client.post(
            "/api/intake/extract",
            json={
                "raw_text": (
                    "I am a 62 year old widow from Maharashtra earning 45000 a year, "
                    "and my Aadhaar is not linked to my bank account."
                ),
                "language": "en",
            },
        )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ai_mode"] == "fallback"
    assert data["disclaimer"] == MANDATORY_DISCLAIMER
    assert "fallback" in caplog.text.lower()

    profile = data["extracted_profile"]
    assert profile["age"] == 62
    assert profile["marital_status"] == "widow"
    assert profile["gender"] == "female"
    assert profile["state"] == "Maharashtra"
    assert profile["annual_income_inr"] == 45000
    assert profile["aadhaar_bank_seeded"] is False

    # Unmentioned fields must remain None (never defaulted to False or 0)
    for unmentioned in (
        "residence_type",
        "bpl_card_holder",
        "occupation",
        "social_category",
        "attendance_pct",
        "owns_pucca_house",
        "gram_sabha_priority",
        "owns_cultivable_land",
        "income_tax_payer",
        "is_pregnant_or_lactating",
        "skill_center_enrolled",
    ):
        assert profile[unmentioned] is None


@pytest.mark.parametrize(
    ("raw_text", "expected_income"),
    [
        ("earning 45000 a year", 45000),
        ("income is 1.2 lakh", 120000),
        ("Rs 60,000/year", 60000),
        ("45k annual", 45000),
    ],
)
def test_fallback_income_patterns(raw_text, expected_income):
    extracted, _ = ai_intake._deterministic_rule_extract(raw_text, {})
    assert extracted["annual_income_inr"] == expected_income
    assert extracted["aadhaar_bank_seeded"] is None
    assert extracted["state"] is None


def test_intake_extract_preset_1_full_string_fallback(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": (
                "I am a 62-year-old widow living in a village in Maharashtra. "
                "My family earns about ₹45,000 a year, I hold a BPL card, "
                "I do not own a pucca house and I am on the Gram Sabha priority list, "
                "and my Aadhaar is not linked to my bank account."
            ),
            "language": "en",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ai_mode"] == "fallback"
    assert data["disclaimer"] == MANDATORY_DISCLAIMER

    profile = data["extracted_profile"]
    assert profile["age"] == 62
    assert profile["marital_status"] == "widow"
    assert profile["gender"] == "female"
    assert profile["residence_type"] == "rural"
    assert profile["state"] == "Maharashtra"
    assert profile["annual_income_inr"] == 45000
    assert profile["bpl_card_holder"] is True
    assert profile["owns_pucca_house"] is False
    assert profile["gram_sabha_priority"] is True
    assert profile["aadhaar_bank_seeded"] is False

    for unmentioned in (
        "occupation",
        "social_category",
        "attendance_pct",
        "owns_cultivable_land",
        "income_tax_payer",
        "is_pregnant_or_lactating",
        "skill_center_enrolled",
    ):
        assert profile[unmentioned] is None


def test_fallback_pucca_house_and_gram_sabha_negation(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": "I own a pucca house and am not on the Gram Sabha priority list",
            "language": "en",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ai_mode"] == "fallback"
    profile = data["extracted_profile"]
    assert profile["owns_pucca_house"] is True
    assert profile["gram_sabha_priority"] is False


@pytest.mark.parametrize(
    ("raw_text", "expected_age"),
    [
        ("I am a 62-year-old widow.", 62),
        ("She is a 62-yr-old farmer.", 62),
        ("Applicant is 62 yrs old.", 62),
        ("Widow aged 62 in rural village.", 62),
    ],
)
def test_fallback_hyphenated_and_variant_age_expressions(raw_text, expected_age):
    extracted, _ = ai_intake._deterministic_rule_extract(raw_text, {})
    assert extracted["age"] == expected_age


def test_fallback_housing_and_gram_sabha_extraction_and_negations(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": (
                "I am a 62-year-old rural widow with no pucca house "
                "and I am on the Gram Sabha priority list."
            ),
            "language": "en",
        },
    )
    assert resp.status_code == 200
    profile = resp.json()["extracted_profile"]
    assert profile["age"] == 62
    assert profile["owns_pucca_house"] is False
    assert profile["gram_sabha_priority"] is True

    kutcha_ext, _ = ai_intake._deterministic_rule_extract(
        "We live in a kutcha house and are on the Gram Sabha list.", {}
    )
    assert kutcha_ext["owns_pucca_house"] is False
    assert kutcha_ext["gram_sabha_priority"] is True

    dont_own_ext, _ = ai_intake._deterministic_rule_extract(
        "I do not own a pucca house and have Gram Sabha priority.", {}
    )
    assert dont_own_ext["owns_pucca_house"] is False
    assert dont_own_ext["gram_sabha_priority"] is True

    own_pucca_ext, _ = ai_intake._deterministic_rule_extract(
        "I own a pucca house and am not on the Gram Sabha.", {}
    )
    assert own_pucca_ext["owns_pucca_house"] is True
    assert own_pucca_ext["gram_sabha_priority"] is False

    unmentioned_ext, _ = ai_intake._deterministic_rule_extract(
        "I am a 62-year-old farmer.", {}
    )
    assert unmentioned_ext["owns_pucca_house"] is None
    assert unmentioned_ext["gram_sabha_priority"] is None


def test_fallback_marathi_maharashtra_state_extraction(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    resp = client.post(
        "/api/intake/extract",
        json={
            "raw_text": "मी महाराष्ट्र राज्यातील ग्रामीण भागातील 62 वर्षांची विधवा आहे.",
            "language": "mr",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ai_mode"] == "fallback"
    assert data["extracted_profile"]["state"] == "Maharashtra"
    assert data["extracted_profile"]["age"] == 62
    assert data["extracted_profile"]["marital_status"] == "widow"
    assert data["extracted_profile"]["residence_type"] == "rural"

    inflected_ext, _ = ai_intake._deterministic_rule_extract(
        "मी महाराष्ट्रात राहते.", {}
    )
    assert inflected_ext["state"] == "Maharashtra"


def test_readiness_stale_row_cleanup_and_all_held_returns_200(client):
    sid = "sess_dag_cleanup_held"
    r1 = client.post(
        "/api/readiness/dag",
        json={"session_id": sid, "scheme_ids": ["IGNWPS"]},
    )
    assert r1.status_code == 200
    tok = r1.headers["X-Session-Token"]
    ignwps_docs = {n["doc_id"] for n in r1.json()["dag_nodes"]}
    assert "DOC_WIDOW_CERT" in ignwps_docs

    # Switch schemes on same session to PM_KISAN and mark all PM_KISAN docs held
    pm_kisan_docs = ["DOC_AADHAAR", "DOC_BANK_SEED", "DOC_LAND_RECORD"]
    r2 = client.post(
        "/api/readiness/dag",
        headers={"X-Session-Token": tok},
        json={
            "session_id": sid,
            "scheme_ids": ["PM_KISAN"],
            "already_held_doc_ids": pm_kisan_docs,
        },
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["remaining_docs"] == 0
    assert d2["critical_path_days"] == 0
    assert d2["critical_path_doc_ids"] == []

    # GET /api/readiness must return 200 (not 404) and zero stale IGNWPS docs
    g = client.get(f"/api/readiness/{sid}", headers={"X-Session-Token": tok})
    assert g.status_code == 200
    tracked_ids = {d["doc_id"] for d in g.json()["documents"]}
    assert tracked_ids == set(pm_kisan_docs)
    assert "DOC_WIDOW_CERT" not in tracked_ids


def test_fallback_preset3_tax_payer_and_devanagari_pii_income(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    r = client.post(
        "/api/intake/extract",
        json={
            "raw_text": "I am a 65 year old farmer with a BPL card and I also pay income tax.",
            "language": "en",
        },
    )
    assert r.status_code == 200
    prof = r.json()["extracted_profile"]
    assert prof["age"] == 65
    assert prof["occupation"] == "farmer"
    assert prof["bpl_card_holder"] is True
    assert prof["income_tax_payer"] is True

    # Devanagari phone redaction + Devanagari income units + Marathi occupation
    mr_raw = "मी शेतात काम करणारा शेतकरी आहे, माझे वार्षिक उत्पन्न १.५ लाख रुपये आणि फोन ९८७६५४३२१० आहे."
    scrubbed = ai_intake.redact_pii(mr_raw)
    assert "९८७६५४३२१०" not in scrubbed
    assert "[REDACTED_PHONE]" in scrubbed

    mr_ext, _ = ai_intake._deterministic_rule_extract(scrubbed, {})
    assert mr_ext["occupation"] == "farmer"
    assert mr_ext["annual_income_inr"] == 150000

    hi_ext, _ = ai_intake._deterministic_rule_extract(
        "मैं एक बेरोज़गार युवा हूँ और मेरी आय 45 हजार रुपये है।", {}
    )
    assert hi_ext["occupation"] == "unemployed"
    assert hi_ext["annual_income_inr"] == 45000


def test_evaluate_requires_token_on_draft_and_extract_cannot_unconfirm(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    r_in = client.post(
        "/api/intake/extract",
        json={"session_id": "sess_lock_guard", "raw_text": "I am 64 years old widow."},
    )
    assert r_in.status_code == 200
    tok = r_in.headers["X-Session-Token"]

    # Token-bearing draft must reject /api/evaluate without matching X-Session-Token
    r_eval_no_tok = client.post(
        "/api/evaluate",
        json={
            "session_id": "sess_lock_guard",
            "confirmed": True,
            "confirmed_profile": {"age": 64, "marital_status": "widow"},
        },
    )
    assert r_eval_no_tok.status_code == 403

    r_eval_ok = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": tok},
        json={
            "session_id": "sess_lock_guard",
            "confirmed": True,
            "confirmed_profile": {"age": 64, "marital_status": "widow"},
        },
    )
    assert r_eval_ok.status_code == 200

    # Unauthenticated /api/intake/extract cannot overwrite or un-confirm locked session
    r_in_unauth = client.post(
        "/api/intake/extract",
        json={"session_id": "sess_lock_guard", "raw_text": "I am 20 years old student."},
    )
    assert r_in_unauth.status_code == 403

    detail = client.get(
        "/api/sessions/sess_lock_guard",
        headers={"X-Session-Token": tok},
    ).json()
    assert detail["is_profile_confirmed"] is True


def test_eval_benchmark_auto_invalidates_on_version_mismatch(client, isolated_db):
    op_headers = {"Authorization": f"Bearer {create_operator_token('CSC-MH-01')}"}
    r1 = client.get("/api/eval/benchmark?run=false", headers=op_headers)
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["benchmark_version"]
    assert d1["matched_checks"] == 84
    assert d1["total_checks"] == 84
    assert all(p["outcome_category"] for p in d1["persona_results"])

    # Corrupt cached row with an outdated benchmark_version to simulate code/persona change
    isolated_db.execute(
        "UPDATE eval_runs SET benchmark_version = 'stale_old_ver' WHERE run_id = ?",
        (d1["run_id"],),
    )
    isolated_db.commit()

    r2 = client.get("/api/eval/benchmark?run=false", headers=op_headers)
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["run_id"] != d1["run_id"]
    assert d2["benchmark_version"] == d1["benchmark_version"]


def test_sessions_summary_and_persisted_metadata(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    r_in = client.post(
        "/api/intake/extract",
        json={
            "session_id": "sess_meta_persist",
            "raw_text": "I am a 62 year old widow in Maharashtra earning 45000.",
        },
    )
    assert r_in.status_code == 200
    tok = r_in.headers["X-Session-Token"]

    r_eval = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": tok},
        json={
            "session_id": "sess_meta_persist",
            "confirmed": True,
            "confirmed_profile": {
                "age": 62,
                "gender": "female",
                "marital_status": "widow",
                "state": "Maharashtra",
                "annual_income_inr": 45000,
                "bpl_card_holder": True,
                "aadhaar_bank_seeded": False,
            },
        },
    )
    assert r_eval.status_code == 200

    op_headers = {"Authorization": f"Bearer {create_operator_token('CSC-MH-01')}"}
    listed = client.get("/api/sessions?limit=10", headers=op_headers).json()["sessions"]
    item = next(s for s in listed if s["session_id"] == "sess_meta_persist")
    assert item["profile_summary"]["age"] == 62
    assert item["profile_summary"]["state"] == "Maharashtra"
    assert item["eligible_count"] >= 2
    assert item["conflict_count"] == 0

    detail = client.get(
        "/api/sessions/sess_meta_persist",
        headers={"X-Session-Token": tok},
    ).json()
    assert detail["intake_meta"] is not None
    assert "missing_fields" in detail["intake_meta"]
    assert len(detail["risk_warnings"]) == 1
    assert detail["risk_warnings"][0]["risk_code"] == "AADHAAR_UNSEEDED"


def test_float_gap_rounding_and_dynamic_expired_cert_message(isolated_db):
    evals = evaluate_profile(
        isolated_db,
        {
            "age": 20,
            "state": "Maharashtra",
            "occupation": "student",
            "annual_income_inr": 100000,
            "social_category": "OBC",
            "attendance_pct": 74.4,
        },
        scheme_ids=["STATE_POST_MATRIC_SCHOLARSHIP"],
    )
    gap = evals[0]["near_miss_gaps"][0]["gap_summary"]
    assert "0.6000000" not in gap
    assert "0.6." in gap

    from app.services.risk_scanner import scan_submission_risks

    risks = scan_submission_risks(
        {"expired_certificates": ["DOC_CASTE_CERT", "DOC_DOMICILE"]},
        conn=isolated_db,
    )
    assert len(risks) == 1
    assert "Caste / Category Certificate" in risks[0]["message"]
    assert "Domicile / Residence Certificate" in risks[0]["message"]
    assert "Income Certificate > 365 days" not in risks[0]["message"]


def test_ineligible_suppresses_discretionary_clean_copy_and_failed_clauses(isolated_db):
    # 62-year-old male farmer: ineligible for STATE_POST_MATRIC_SCHOLARSHIP (discretionary rule in DB),
    # YUVA_SKILL_STIPEND (discretionary rule in DB), and PMMVY (gender=male)
    profile = {
        "age": 62,
        "gender": "male",
        "state": "Karnataka",
        "occupation": "farmer",
        "annual_income_inr": 350000,
        "social_category": "GENERAL",
        "attendance_pct": 60,
        "skill_center_enrolled": False,
        "is_pregnant_or_lactating": False,
    }
    evals = {e["scheme_id"]: e for e in evaluate_profile(isolated_db, profile)}

    spms = evals["STATE_POST_MATRIC_SCHOLARSHIP"]
    assert spms["status"] == "INELIGIBLE"
    assert spms["discretionary"] is False
    assert ".;" not in spms["plain_language_summary"]
    assert "'" not in spms["plain_language_summary"]
    spms_failed = {fc["field"]: fc for fc in spms["failed_clauses"]}
    assert spms_failed["age"]["is_mutable"] is False
    assert spms_failed["age"]["operator"] == "between"
    assert spms_failed["age"]["actual"] == 62
    assert spms_failed["age"]["expected"] == [16, 30]
    assert spms_failed["state"]["is_mutable"] is True
    assert spms_failed["annual_income_inr"]["is_mutable"] is True

    pmmvy = evals["PMMVY"]
    assert pmmvy["status"] == "INELIGIBLE"
    assert pmmvy["discretionary"] is False
    assert "gender is male, expected female" in pmmvy["plain_language_summary"]
    assert ".;" not in pmmvy["plain_language_summary"]
    pmmvy_failed = {fc["field"]: fc for fc in pmmvy["failed_clauses"]}
    assert pmmvy_failed["gender"]["is_mutable"] is False

    # Confirm discretionary remains True when scheme is ELIGIBLE
    pmay_elig = evaluate_profile(
        isolated_db,
        {
            "residence_type": "rural",
            "owns_pucca_house": False,
            "annual_income_inr": 90000,
            "gram_sabha_priority": True,
        },
        scheme_ids=["PMAY_G"],
    )[0]
    assert pmay_elig["status"] == "ELIGIBLE"
    assert pmay_elig["discretionary"] is True
    assert pmay_elig["failed_clauses"] == []


def test_readiness_dag_syncs_already_held_and_resets_removed_docs(client):
    sid = "sess_held_sync"
    r1 = client.post(
        "/api/readiness/dag",
        json={
            "session_id": sid,
            "scheme_ids": ["IGNWPS"],
            "already_held_doc_ids": ["DOC_AADHAAR", "DOC_INCOME_CERT"],
        },
    )
    assert r1.status_code == 200
    tok = r1.headers["X-Session-Token"]

    g1 = client.get(f"/api/readiness/{sid}", headers={"X-Session-Token": tok})
    assert g1.status_code == 200
    d1 = g1.json()
    docs1 = {d["doc_id"]: d for d in d1["documents"]}
    assert docs1["DOC_AADHAAR"]["status"] == "OBTAINED"
    assert docs1["DOC_AADHAAR"]["is_completed"] is True
    assert docs1["DOC_INCOME_CERT"]["status"] == "OBTAINED"
    assert docs1["DOC_INCOME_CERT"]["is_completed"] is True
    assert docs1["DOC_WIDOW_CERT"]["status"] == "PENDING"
    assert d1["completed_docs"] == 2
    assert d1["completion_pct"] > 0

    # Mark DOC_BANK_SEED as IN_PROGRESS so we verify non-held statuses are preserved
    r_prog = client.patch(
        f"/api/readiness/{sid}/DOC_BANK_SEED",
        headers={"X-Session-Token": tok},
        json={"is_completed": False, "status": "IN_PROGRESS"},
    )
    assert r_prog.status_code == 200

    # Remove DOC_INCOME_CERT from already_held_doc_ids -> must reset to PENDING, keeping DOC_AADHAAR OBTAINED & DOC_BANK_SEED IN_PROGRESS
    r2 = client.post(
        "/api/readiness/dag",
        headers={"X-Session-Token": tok},
        json={
            "session_id": sid,
            "scheme_ids": ["IGNWPS"],
            "already_held_doc_ids": ["DOC_AADHAAR"],
        },
    )
    assert r2.status_code == 200

    g2 = client.get(f"/api/readiness/{sid}", headers={"X-Session-Token": tok})
    assert g2.status_code == 200
    docs2 = {d["doc_id"]: d for d in g2.json()["documents"]}
    assert docs2["DOC_AADHAAR"]["status"] == "OBTAINED"
    assert docs2["DOC_AADHAAR"]["is_completed"] is True
    assert docs2["DOC_INCOME_CERT"]["status"] == "PENDING"
    assert docs2["DOC_INCOME_CERT"]["is_completed"] is False
    assert docs2["DOC_BANK_SEED"]["status"] == "IN_PROGRESS"


def test_patch_readiness_syncs_held_ids_and_recalculates_dag_metrics(client):
    sid = "sess_patch_recalc"
    # IGNWPS + IGNOAPS critical path without docs held: DOC_AADHAAR(0) -> DOC_INCOME_CERT(7) -> DOC_BPL_CARD(12) = 19 days
    r_dag = client.post(
        "/api/readiness/dag",
        json={"session_id": sid, "scheme_ids": ["IGNWPS", "IGNOAPS"], "already_held_doc_ids": []},
    )
    assert r_dag.status_code == 200
    tok = r_dag.headers["X-Session-Token"]
    init_data = r_dag.json()
    init_total = init_data["total_unique_docs"]
    assert init_data["critical_path_days"] == 19
    assert init_data["remaining_docs"] == init_total

    # Mark DOC_BPL_CARD (12 days on critical path) as OBTAINED
    r_patch = client.patch(
        f"/api/readiness/{sid}/DOC_BPL_CARD",
        headers={"X-Session-Token": tok},
        json={"is_completed": True, "status": "OBTAINED"},
    )
    assert r_patch.status_code == 200
    p1 = r_patch.json()
    assert p1["status"] == "OBTAINED"
    assert p1["is_completed"] is True
    assert p1["completed_docs"] == 1
    assert p1["total_docs"] == init_total
    assert p1["remaining_docs"] == init_total - 1
    assert p1["critical_path_days"] < 19
    assert "DOC_BPL_CARD" in p1["already_held_doc_ids"]

    detail1 = client.get(f"/api/sessions/{sid}", headers={"X-Session-Token": tok}).json()
    assert "DOC_BPL_CARD" in detail1["already_held_doc_ids"]

    # Revert DOC_BPL_CARD back to BLOCKED -> removes from already_held_doc_ids and restores critical path
    r_patch2 = client.patch(
        f"/api/readiness/{sid}/DOC_BPL_CARD",
        headers={"X-Session-Token": tok},
        json={"is_completed": False, "status": "BLOCKED"},
    )
    assert r_patch2.status_code == 200
    p2 = r_patch2.json()
    assert p2["status"] == "BLOCKED"
    assert p2["is_completed"] is False
    assert p2["completed_docs"] == 0
    assert p2["remaining_docs"] == init_total
    assert p2["critical_path_days"] == 19
    assert "DOC_BPL_CARD" not in p2["already_held_doc_ids"]


def test_patch_session_draft_persists_contradiction_dismissal(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    sid = "sess_draft_contra_persist"

    r1 = client.post(
        "/api/intake/extract",
        json={"session_id": sid, "raw_text": "I am 62 years old earning 45000 a year."},
    )
    assert r1.status_code == 200
    tok = r1.headers["X-Session-Token"]

    r2 = client.post(
        "/api/intake/extract",
        headers={"X-Session-Token": tok},
        json={
            "session_id": sid,
            "raw_text": "I am 62 years old earning 250000 a year.",
            "existing_profile": r1.json()["extracted_profile"],
        },
    )
    assert r2.status_code == 200
    assert len(r2.json()["contradictions"]) == 1

    # Unauthorized draft patch must be rejected
    r_unauth = client.patch(
        f"/api/sessions/{sid}/draft",
        json={"extracted_profile": {"annual_income_inr": 45000}, "contradictions": []},
    )
    assert r_unauth.status_code == 403

    # Dismiss contradiction with valid token
    updated_prof = dict(r2.json()["extracted_profile"])
    updated_prof["annual_income_inr"] = 45000
    r_patch = client.patch(
        f"/api/sessions/{sid}/draft",
        headers={"X-Session-Token": tok},
        json={"extracted_profile": updated_prof, "contradictions": []},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["extracted_profile"]["annual_income_inr"] == 45000
    assert r_patch.json()["intake_meta"]["contradictions"] == []

    # Simulate F5 refresh: GET /api/sessions/{sid} must reflect dismissed contradiction
    detail = client.get(f"/api/sessions/{sid}", headers={"X-Session-Token": tok}).json()
    assert detail["extracted_profile"]["annual_income_inr"] == 45000
    assert detail["intake_meta"]["contradictions"] == []

    # Once confirmed via /api/evaluate, draft patching must return 409
    r_eval = client.post(
        "/api/evaluate",
        headers={"X-Session-Token": tok},
        json={"session_id": sid, "confirmed": True, "confirmed_profile": updated_prof},
    )
    assert r_eval.status_code == 200

    r_after_confirm = client.patch(
        f"/api/sessions/{sid}/draft",
        headers={"X-Session-Token": tok},
        json={"contradictions": []},
    )
    assert r_after_confirm.status_code == 409
