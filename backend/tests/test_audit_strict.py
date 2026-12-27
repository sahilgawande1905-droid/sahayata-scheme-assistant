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
from app.services.ai_intake import TranslatedSummaryOutput, translate_verdicts
from app.services.dag_planner import build_readiness_dag
from app.services.risk_scanner import scan_submission_risks
from app.services.rule_evaluator import evaluate_profile


@pytest.fixture()
def isolated_db(tmp_path):
    db_file = tmp_path / "audit_strict.db"
    os.environ["GW2_DB_PATH"] = str(db_file)

    import app.core.config as cfg
    import app.db.database as db_mod

    cfg.DB_PATH = Path(db_file)
    db_mod.DB_PATH = Path(db_file)

    conn = init_db(db_file)
    seed_database(conn)
    yield conn
    conn.close()


@pytest.fixture()
def client(isolated_db):
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


# ---------------------------------------------------------------------------
# 1. Rule-engine abuse
# ---------------------------------------------------------------------------

def test_rule_engine_negative_absurd_and_string_inputs(client):
    # Negative age, absurd age (>120), negative income, and string numbers must be rejected with 422
    resp_neg = client.post(
        "/api/evaluate",
        json={
            "session_id": "sess_neg",
            "confirmed": True,
            "confirmed_profile": {
                "age": -5,
                "annual_income_inr": -10000,
                "marital_status": "widow",
                "bpl_card_holder": True,
            },
        },
    )
    assert resp_neg.status_code == 422

    # Absurd age 200
    resp_absurd = client.post(
        "/api/evaluate",
        json={
            "session_id": "sess_absurd",
            "confirmed": True,
            "confirmed_profile": {"age": 200, "bpl_card_holder": True},
        },
    )
    assert resp_absurd.status_code == 422

    # String numeric income ("45000") must be rejected with 422 (never HTTP 500 TypeError)
    resp_str = client.post(
        "/api/evaluate",
        json={
            "session_id": "sess_str",
            "confirmed": True,
            "confirmed_profile": {
                "age": 62,
                "marital_status": "widow",
                "bpl_card_holder": True,
                "annual_income_inr": "45000",
            },
        },
    )
    assert resp_str.status_code == 422


def test_missing_vs_false_vs_none_across_all_7_schemes(isolated_db):
    empty_evals = evaluate_profile(isolated_db, {})
    assert len(empty_evals) == 7
    assert all(e["status"] == "INCOMPLETE" for e in empty_evals)

    none_evals = evaluate_profile(
        isolated_db,
        {"bpl_card_holder": None, "owns_pucca_house": None, "income_tax_payer": None},
    )
    assert all(e["status"] == "INCOMPLETE" for e in none_evals)

    false_evals = {
        e["scheme_id"]: e["status"]
        for e in evaluate_profile(isolated_db, {"bpl_card_holder": False})
    }
    assert false_evals["IGNWPS"] == "INELIGIBLE"
    assert false_evals["IGNOAPS"] == "INELIGIBLE"


@pytest.mark.parametrize(
    ("scheme_id", "base_profile", "field", "pass_vals", "fail_vals"),
    [
        (
            "IGNWPS",
            {"marital_status": "widow", "bpl_card_holder": True, "annual_income_inr": 50000},
            "age",
            [40, 79],
            [39, 80],
        ),
        (
            "IGNWPS",
            {"marital_status": "widow", "bpl_card_holder": True, "age": 50},
            "annual_income_inr",
            [100000],
            [100001],
        ),
        (
            "IGNOAPS",
            {"bpl_card_holder": True},
            "age",
            [60],
            [59],
        ),
        (
            "STATE_POST_MATRIC_SCHOLARSHIP",
            {"state": "Maharashtra", "occupation": "student", "annual_income_inr": 100000, "social_category": "SC", "attendance_pct": 80},
            "age",
            [16, 30],
            [15, 31],
        ),
        (
            "STATE_POST_MATRIC_SCHOLARSHIP",
            {"state": "Maharashtra", "occupation": "student", "age": 20, "social_category": "SC", "attendance_pct": 80},
            "annual_income_inr",
            [250000],
            [250001],
        ),
        (
            "STATE_POST_MATRIC_SCHOLARSHIP",
            {"state": "Maharashtra", "occupation": "student", "age": 20, "annual_income_inr": 100000, "social_category": "SC"},
            "attendance_pct",
            [75],
            [74],
        ),
        (
            "PMAY_G",
            {"residence_type": "rural", "owns_pucca_house": False, "gram_sabha_priority": True},
            "annual_income_inr",
            [180000],
            [180001],
        ),
        (
            "PMMVY",
            {"gender": "female", "is_pregnant_or_lactating": True, "annual_income_inr": 100000},
            "age",
            [19],
            [18],
        ),
        (
            "PMMVY",
            {"gender": "female", "is_pregnant_or_lactating": True, "age": 25},
            "annual_income_inr",
            [800000],
            [800001],
        ),
        (
            "YUVA_SKILL_STIPEND",
            {"state": "Maharashtra", "occupation": "unemployed", "annual_income_inr": 100000, "skill_center_enrolled": True},
            "age",
            [18, 35],
            [17, 36],
        ),
        (
            "YUVA_SKILL_STIPEND",
            {"state": "Maharashtra", "occupation": "unemployed", "age": 25, "skill_center_enrolled": True},
            "annual_income_inr",
            [300000],
            [300001],
        ),
    ],
)
def test_exact_numeric_boundaries_all_rules(isolated_db, scheme_id, base_profile, field, pass_vals, fail_vals):
    for val in pass_vals:
        prof = {**base_profile, field: val}
        res = evaluate_profile(isolated_db, prof, scheme_ids=[scheme_id])[0]
        assert res["status"] == "ELIGIBLE", f"{scheme_id} {field}={val} expected ELIGIBLE, got {res}"

    for val in fail_vals:
        prof = {**base_profile, field: val}
        res = evaluate_profile(isolated_db, prof, scheme_ids=[scheme_id])[0]
        assert res["status"] == "INELIGIBLE", f"{scheme_id} {field}={val} expected INELIGIBLE, got {res}"


def test_state_filtering_differentiates_state_schemes(isolated_db):
    base = {
        "age": 20,
        "occupation": "student",
        "annual_income_inr": 100000,
        "social_category": "OBC",
        "attendance_pct": 85,
    }
    res_mh = evaluate_profile(isolated_db, {**base, "state": "Maharashtra"}, scheme_ids=["STATE_POST_MATRIC_SCHOLARSHIP"])[0]
    res_ka = evaluate_profile(isolated_db, {**base, "state": "Karnataka"}, scheme_ids=["STATE_POST_MATRIC_SCHOLARSHIP"])[0]
    res_none = evaluate_profile(isolated_db, base, scheme_ids=["STATE_POST_MATRIC_SCHOLARSHIP"])[0]
    # State scheme should differentiate by state or mark state=None as INCOMPLETE
    assert res_none["status"] == "INCOMPLETE" or res_mh["status"] != res_ka["status"]


def test_multi_conflict_simultaneous(isolated_db):
    profile = {
        "age": 25,
        "gender": "male",
        "is_pregnant_or_lactating": True,
        "bpl_card_holder": True,
        "income_tax_payer": True,
        "owns_pucca_house": True,
        "gram_sabha_priority": True,
    }
    evals = {e["scheme_id"]: e for e in evaluate_profile(isolated_db, profile)}
    assert evals["PMMVY"]["status"] == "CONFLICT"
    assert evals["IGNOAPS"]["status"] == "CONFLICT"
    assert evals["PMAY_G"]["status"] == "CONFLICT"
    assert evals["PM_KISAN"]["status"] == "CONFLICT"


def test_near_miss_1_gap_vs_multi_gap(isolated_db):
    one_gap = {
        "occupation": "student",
        "age": 20,
        "annual_income_inr": 260000,
        "social_category": "SC",
        "attendance_pct": 80,
    }
    two_gaps = {
        "occupation": "student",
        "age": 35,
        "annual_income_inr": 260000,
        "social_category": "SC",
        "attendance_pct": 80,
    }
    res1 = evaluate_profile(isolated_db, one_gap, scheme_ids=["STATE_POST_MATRIC_SCHOLARSHIP"])[0]
    res2 = evaluate_profile(isolated_db, two_gaps, scheme_ids=["STATE_POST_MATRIC_SCHOLARSHIP"])[0]
    assert res1["status"] == "INELIGIBLE"
    assert res2["status"] == "INELIGIBLE"
    assert "annual_income_inr" in res1["plain_language_summary"]
    assert "age" in res2["plain_language_summary"] and "annual_income_inr" in res2["plain_language_summary"]


def test_discretionary_clause_flagged(isolated_db):
    res_pmay = evaluate_profile(
        isolated_db,
        {"residence_type": "rural", "owns_pucca_house": False, "annual_income_inr": 90000, "gram_sabha_priority": True},
        scheme_ids=["PMAY_G"],
    )[0]
    assert res_pmay["discretionary"] is True
    assert "discretionary" in res_pmay["plain_language_summary"].lower()


# ---------------------------------------------------------------------------
# 2. DAG & Risk Scanner abuse
# ---------------------------------------------------------------------------

def test_dag_empty_unknown_duplicate_scheme_ids(client):
    resp_empty = client.post("/api/readiness/dag", json={"session_id": "s1", "scheme_ids": []})
    assert resp_empty.status_code == 422

    resp_dup = client.post("/api/readiness/dag", json={"session_id": "s2", "scheme_ids": ["PMAY_G", "PMAY_G"]})
    assert resp_dup.status_code == 200
    single = client.post("/api/readiness/dag", json={"session_id": "s3", "scheme_ids": ["PMAY_G"]}).json()
    assert resp_dup.json()["total_unique_docs"] == single["total_unique_docs"]
    assert resp_dup.json()["critical_path_days"] == single["critical_path_days"]

    # Unknown scheme_id should be rejected cleanly, not silently return 0 docs
    resp_unknown = client.post("/api/readiness/dag", json={"session_id": "s4", "scheme_ids": ["FAKE_999"]})
    assert resp_unknown.status_code in (400, 404, 422)


def test_dag_shared_cert_4_schemes_and_critical_path_by_hand(isolated_db):
    schemes = ["IGNWPS", "STATE_POST_MATRIC_SCHOLARSHIP", "PMAY_G", "YUVA_SKILL_STIPEND"]
    dag = build_readiness_dag(isolated_db, scheme_ids=schemes, already_held_doc_ids=[])

    all_docs = {d["doc_id"]: d for g in dag["office_groups"] for d in g["docs"]}
    assert all_docs["DOC_INCOME_CERT"]["required_by_schemes"] == sorted(schemes)
    # Longest path: DOC_AADHAAR (0) -> DOC_DOMICILE (10) -> DOC_CASTE_CERT (14) = 24 days
    assert dag["critical_path_days"] == 24
    assert dag["critical_path_doc_ids"] == ["DOC_AADHAAR", "DOC_DOMICILE", "DOC_CASTE_CERT"]


def test_risk_scanner_all_4_individual_and_combined():
    assert [r["risk_code"] for r in scan_submission_risks({"aadhaar_bank_seeded": False})] == ["AADHAAR_UNSEEDED"]
    assert [r["risk_code"] for r in scan_submission_risks({"bank_account_status": "dormant"})] == ["BANK_ACCOUNT_INACTIVE"]
    assert [r["risk_code"] for r in scan_submission_risks({"income_cert_days_old": 400})] == ["EXPIRED_CERTIFICATE"]
    assert [r["risk_code"] for r in scan_submission_risks({"name_dob_mismatch": True})] == ["DEMOGRAPHIC_MISMATCH"]

    combined = scan_submission_risks({
        "aadhaar_bank_seeded": False,
        "bank_account_status": "blocked",
        "expired_certificates": ["DOC_INCOME_CERT"],
        "name_dob_mismatch": True,
    })
    assert {r["risk_code"] for r in combined} == {
        "AADHAAR_UNSEEDED",
        "BANK_ACCOUNT_INACTIVE",
        "EXPIRED_CERTIFICATE",
        "DEMOGRAPHIC_MISMATCH",
    }


def test_readiness_tracker_persistence_across_visits(client):
    client.post(
        "/api/readiness/dag",
        json={"session_id": "sess_persist", "scheme_ids": ["IGNWPS"]},
    )
    resp_get = client.get("/api/readiness/sess_persist")
    assert resp_get.status_code == 200
    assert resp_get.json()["completed_docs"] == 0

    resp_patch = client.patch(
        "/api/readiness/sess_persist/DOC_INCOME_CERT",
        json={"is_completed": True},
    )
    assert resp_patch.status_code == 200
    assert resp_patch.json()["is_completed"] is True
    assert resp_patch.json()["status"] == "OBTAINED"

    resp_get2 = client.get("/api/readiness/sess_persist")
    assert resp_get2.status_code == 200
    assert resp_get2.json()["completed_docs"] == 1


# ---------------------------------------------------------------------------
# 3. Intake, Fallback & Non-Interference Tests
# ---------------------------------------------------------------------------

def test_intake_hindi_marathi_hinglish_fallback(monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    hi_ext, _ = ai_intake._deterministic_rule_extract(
        "मैं 65 साल की विधवा हूँ, गांव में रहती हूँ, मेरी सालाना आय 40000 रुपये है और बीपीएल कार्ड है", {}
    )
    assert hi_ext["age"] == 65
    assert hi_ext["marital_status"] == "widow"
    assert hi_ext["residence_type"] == "rural"
    assert hi_ext["annual_income_inr"] == 40000
    assert hi_ext["bpl_card_holder"] is True

    hinglish_ext, _ = ai_intake._deterministic_rule_extract(
        "Meri umar 65 saal hai, main vidhwa hoon, gaon mein rehti hoon, annual income 40000 hai", {}
    )
    assert hinglish_ext["age"] == 65
    assert hinglish_ext["marital_status"] == "widow"
    assert hinglish_ext["residence_type"] == "rural"
    assert hinglish_ext["annual_income_inr"] == 40000

    mr_ext, _ = ai_intake._deterministic_rule_extract(
        "मी 65 वर्षांची विधवा आहे, ग्रामीण भागात राहते, माझे वार्षिक उत्पन्न 40000 रुपये आहे", {}
    )
    assert mr_ext["age"] == 65
    assert mr_ext["marital_status"] == "widow"
    assert mr_ext["residence_type"] == "rural"
    assert mr_ext["annual_income_inr"] == 40000


def test_intake_multi_turn_contradiction_detection(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    r1 = client.post(
        "/api/intake/extract",
        json={"session_id": "sess_contra", "raw_text": "I am 62 years old earning 45000 a year."},
    ).json()
    r2 = client.post(
        "/api/intake/extract",
        json={
            "session_id": "sess_contra",
            "raw_text": "I am 62 years old earning 250000 a year.",
            "existing_profile": r1["extracted_profile"],
        },
    ).json()
    assert len(r2["contradictions"]) >= 1
    assert r2["contradictions"][0]["field"] == "annual_income_inr"
    assert r2["contradictions"][0]["previous_value"] == 45000
    assert r2["contradictions"][0]["new_value"] == 250000


def test_intake_explicit_negations_fallback(monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)

    neg_widow, _ = ai_intake._deterministic_rule_extract(
        "I am a 45 year old woman, not a widow, with no BPL card and Aadhaar is linked to my bank account.",
        {},
    )
    assert neg_widow["age"] == 45
    assert neg_widow["marital_status"] is None
    assert neg_widow["bpl_card_holder"] is False
    assert neg_widow["aadhaar_bank_seeded"] is True

    neg_bpl, _ = ai_intake._deterministic_rule_extract(
        "I do not have BPL card and my Aadhaar is not linked to bank.",
        {},
    )
    assert neg_bpl["bpl_card_holder"] is False
    assert neg_bpl["aadhaar_bank_seeded"] is False


def test_evaluate_typo_key_rejected(client):
    resp = client.post(
        "/api/evaluate",
        json={
            "session_id": "sess_typo",
            "confirmed": True,
            "confirmed_profile": {"age": 64, "annual_income": 45000},
        },
    )
    # Strict schema should reject unknown typo keys like 'annual_income'
    assert resp.status_code == 422


def test_translate_verdicts_cannot_mutate_status_or_citations(monkeypatch):
    import asyncio
    monkeypatch.setenv("GOOGLE_API_KEY", "mock-key")

    async def fake_translate(*_args, **_kwargs):
        return SimpleNamespace(
            output=TranslatedSummaryOutput(
                summaries={"IGNWPS": "Translated summary (IGNWPS-C1)"}
            )
        )

    monkeypatch.setattr(ai_intake, "_get_translate_agent", lambda: SimpleNamespace(run=fake_translate))

    original = [
        {
            "scheme_id": "IGNWPS",
            "scheme_name": "Indira Gandhi National Widow Pension Scheme",
            "status": "INELIGIBLE",
            "discretionary": False,
            "citations": [{"clause_id": "IGNWPS-C1", "rule_text": "x", "effective_date": "2023-04-01", "outcome": "FAIL", "discretionary": False}],
            "missing_fields": [],
            "conflicts": [],
            "plain_language_summary": "Not eligible.",
        }
    ]
    translated, mode = asyncio.run(translate_verdicts(original, language="hi"))
    assert mode == "gemini"
    assert translated[0]["status"] == "INELIGIBLE"
    assert translated[0]["citations"][0]["clause_id"] == "IGNWPS-C1"
    assert translated[0]["missing_fields"] == []
    assert translated[0]["conflicts"] == []


def test_evaluate_rejects_false_and_missing_confirmed(client):
    r_false = client.post(
        "/api/evaluate",
        json={"session_id": "s_f", "confirmed": False, "confirmed_profile": {"age": 64}},
    )
    assert r_false.status_code == 400

    r_missing = client.post(
        "/api/evaluate",
        json={"session_id": "s_m", "confirmed_profile": {"age": 64}},
    )
    assert r_missing.status_code == 422


def test_disclaimer_ascii_clean_every_endpoint_and_language(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    r_in = client.post("/api/intake/extract", json={"raw_text": "62 year old widow"}).json()
    assert r_in["disclaimer"] == MANDATORY_DISCLAIMER and r_in["disclaimer"].isascii()

    for lang in ("en", "hi", "mr"):
        r_ev = client.post(
            "/api/evaluate",
            json={"session_id": "s_d", "confirmed": True, "confirmed_profile": {"age": 62}, "language": lang},
        ).json()
        assert r_ev["disclaimer"] == MANDATORY_DISCLAIMER and r_ev["disclaimer"].isascii()

    r_dag = client.post("/api/readiness/dag", json={"session_id": "s_d", "scheme_ids": ["IGNWPS"]}).json()
    assert r_dag["disclaimer"] == MANDATORY_DISCLAIMER and r_dag["disclaimer"].isascii()

    r_bm = client.get("/api/eval/benchmark?run=false").json()
    assert r_bm["disclaimer"] == MANDATORY_DISCLAIMER and r_bm["disclaimer"].isascii()


# ---------------------------------------------------------------------------
# 4. Benchmark Integrity Audit
# ---------------------------------------------------------------------------

def test_benchmark_persists_eval_run(client, isolated_db):
    r1 = client.get("/api/eval/benchmark?run=true")
    assert r1.status_code == 200
    rows = isolated_db.execute("SELECT COUNT(*) FROM eval_runs").fetchone()[0]
    assert rows >= 1
    r2 = client.get("/api/eval/benchmark?run=false")
    assert r2.status_code == 200
    assert r2.json()["run_id"] == r1.json()["run_id"]
