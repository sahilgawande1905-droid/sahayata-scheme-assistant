import json
import os
from pathlib import Path
from types import SimpleNamespace
import pytest
from fastapi.testclient import TestClient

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
