import hashlib
import json
import sqlite3
import uuid
from datetime import datetime, timezone
from typing import Any

from app.services.dag_planner import build_readiness_dag
from app.services.risk_scanner import scan_submission_risks
from app.services.rule_evaluator import evaluate_profile

SYNTHETIC_PERSONAS: list[dict[str, Any]] = [
    {
        "persona_id": "SYNTH_PERSONA_01",
        "description": "Rural BPL widow, age 64, eligible for widow and old-age pensions; does not qualify for housing, maternal, student, farmer, or skill schemes",
        "profile": {
            "age": 64,
            "gender": "female",
            "marital_status": "widow",
            "residence_type": "rural",
            "annual_income_inr": 45000,
            "bpl_card_holder": True,
            "occupation": "unemployed",
            "owns_pucca_house": True,
            "is_pregnant_or_lactating": False,
        },
        "expected_statuses": {
            "IGNWPS": "ELIGIBLE",
            "IGNOAPS": "ELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "INELIGIBLE",
            "PM_KISAN": "INELIGIBLE",
            "PMMVY": "INELIGIBLE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_02",
        "description": "Near-miss widow, age 39 (1 year below the minimum age of 40 for Widow Pension)",
        "profile": {
            "age": 39,
            "gender": "female",
            "marital_status": "widow",
            "annual_income_inr": 60000,
            "bpl_card_holder": True,
        },
        "expected_statuses": {
            "IGNWPS": "INELIGIBLE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "INCOMPLETE",
            "PM_KISAN": "INCOMPLETE",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_03",
        "description": "Incomplete student profile missing state, attendance percentage, and social category for Post-Matric Scholarship",
        "profile": {
            "age": 20,
            "occupation": "student",
            "annual_income_inr": 120000,
        },
        "expected_statuses": {
            "IGNWPS": "INELIGIBLE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INCOMPLETE",
            "PMAY_G": "INCOMPLETE",
            "PM_KISAN": "INELIGIBLE",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_04",
        "description": "Eligible Maharashtra OBC student (82% attendance) subject to institution head review",
        "profile": {
            "age": 20,
            "state": "Maharashtra",
            "occupation": "student",
            "annual_income_inr": 150000,
            "social_category": "OBC",
            "attendance_pct": 82,
        },
        "expected_statuses": {
            "IGNWPS": "INELIGIBLE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "ELIGIBLE",
            "PMAY_G": "INCOMPLETE",
            "PM_KISAN": "INELIGIBLE",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_05",
        "description": "Conflicting profile: marked as both a BPL card holder and an income-tax payer",
        "profile": {
            "age": 65,
            "occupation": "farmer",
            "bpl_card_holder": True,
            "income_tax_payer": True,
            "owns_cultivable_land": True,
        },
        "expected_statuses": {
            "IGNWPS": "CONFLICT",
            "IGNOAPS": "CONFLICT",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "INCOMPLETE",
            "PM_KISAN": "CONFLICT",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_06",
        "description": "Conflicting profile: male applicant marked as pregnant or lactating",
        "profile": {
            "age": 28,
            "gender": "male",
            "is_pregnant_or_lactating": True,
            "annual_income_inr": 200000,
        },
        "expected_statuses": {
            "IGNWPS": "INELIGIBLE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INCOMPLETE",
            "PMAY_G": "INELIGIBLE",
            "PM_KISAN": "INCOMPLETE",
            "PMMVY": "CONFLICT",
            "YUVA_SKILL_STIPEND": "INCOMPLETE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_07",
        "description": "Rural applicant without a permanent house, eligible for Gramin Housing Aid pending Gram Sabha review",
        "profile": {
            "age": 42,
            "residence_type": "rural",
            "owns_pucca_house": False,
            "annual_income_inr": 95000,
            "gram_sabha_priority": True,
        },
        "expected_statuses": {
            "IGNWPS": "INCOMPLETE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "ELIGIBLE",
            "PM_KISAN": "INCOMPLETE",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_08",
        "description": "Landholding farmer eligible for Farmer Income Support, flagged for unlinked Aadhaar and dormant bank account",
        "profile": {
            "age": 48,
            "occupation": "farmer",
            "owns_cultivable_land": True,
            "income_tax_payer": False,
            "application_record_id": "APP_REC_08",
        },
        "expected_statuses": {
            "IGNWPS": "INCOMPLETE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "INCOMPLETE",
            "PM_KISAN": "ELIGIBLE",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": ["AADHAAR_UNSEEDED", "BANK_ACCOUNT_INACTIVE"],
    },
    {
        "persona_id": "SYNTH_PERSONA_09",
        "description": "Pregnant mother, age 24, eligible for Maternal Benefit, flagged for expired income certificate and name/date-of-birth mismatch",
        "profile": {
            "age": 24,
            "gender": "female",
            "is_pregnant_or_lactating": True,
            "annual_income_inr": 220000,
            "application_record_id": "APP_REC_09",
        },
        "expected_statuses": {
            "IGNWPS": "INELIGIBLE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INCOMPLETE",
            "PMAY_G": "INELIGIBLE",
            "PM_KISAN": "INCOMPLETE",
            "PMMVY": "ELIGIBLE",
            "YUVA_SKILL_STIPEND": "INCOMPLETE",
        },
        "expected_risks": ["EXPIRED_CERTIFICATE", "DEMOGRAPHIC_MISMATCH"],
    },
    {
        "persona_id": "SYNTH_PERSONA_10",
        "description": "Unemployed Maharashtra youth, age 25, enrolled in a skill center and eligible for Yuva Kaushal Skill Stipend",
        "profile": {
            "age": 25,
            "state": "Maharashtra",
            "occupation": "unemployed",
            "annual_income_inr": 180000,
            "skill_center_enrolled": True,
        },
        "expected_statuses": {
            "IGNWPS": "INELIGIBLE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "INCOMPLETE",
            "PM_KISAN": "INELIGIBLE",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "ELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_11",
        "description": "Near-miss student profile in Maharashtra with ₹2,55,000 family income (₹5,000 above the ₹2,50,000 scholarship limit)",
        "profile": {
            "age": 19,
            "state": "Maharashtra",
            "occupation": "student",
            "annual_income_inr": 255000,
            "social_category": "SC",
            "attendance_pct": 90,
        },
        "expected_statuses": {
            "IGNWPS": "INELIGIBLE",
            "IGNOAPS": "INELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "INELIGIBLE",
            "PM_KISAN": "INELIGIBLE",
            "PMMVY": "INCOMPLETE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
    {
        "persona_id": "SYNTH_PERSONA_12",
        "description": "Rural BPL widow in Maharashtra, age 62, eligible across widow pension, old-age pension, and rural housing while sharing Income Certificate, Aadhaar, and bank-seeding documents",
        "profile": {
            "age": 62,
            "state": "Maharashtra",
            "gender": "female",
            "marital_status": "widow",
            "residence_type": "rural",
            "annual_income_inr": 42000,
            "bpl_card_holder": True,
            "occupation": "unemployed",
            "owns_pucca_house": False,
            "gram_sabha_priority": True,
            "is_pregnant_or_lactating": False,
        },
        "expected_statuses": {
            "IGNWPS": "ELIGIBLE",
            "IGNOAPS": "ELIGIBLE",
            "STATE_POST_MATRIC_SCHOLARSHIP": "INELIGIBLE",
            "PMAY_G": "ELIGIBLE",
            "PM_KISAN": "INELIGIBLE",
            "PMMVY": "INELIGIBLE",
            "YUVA_SKILL_STIPEND": "INELIGIBLE",
        },
        "expected_risks": [],
    },
]


def classify_outcome_category(persona: dict[str, Any]) -> str:
    """Classify a synthetic benchmark scenario into a clean UI outcome category."""
    if persona.get("expected_risks"):
        return "Risk Flagged"
    expected_vals = set(persona.get("expected_statuses", {}).values())
    if "CONFLICT" in expected_vals:
        return "Conflict"
    if "ELIGIBLE" in expected_vals:
        return "Eligible"
    if "near-miss" in str(persona.get("description", "")).lower():
        return "Near-Miss"
    if "INCOMPLETE" in expected_vals:
        return "Incomplete"
    return "Near-Miss"


def compute_benchmark_version(conn: sqlite3.Connection) -> str:
    """Compute a deterministic fingerprint over personas, active schemes, documents, and mock records."""
    schemes = [
        dict(r)
        for r in conn.execute(
            """
            SELECT scheme_id, name, jurisdiction, rules_json, required_doc_ids_json, effective_date
            FROM schemes WHERE is_active = 1 ORDER BY scheme_id
            """
        ).fetchall()
    ]
    docs = [
        dict(r)
        for r in conn.execute(
            """
            SELECT doc_id, name, issuing_office, avg_wait_days, prerequisites_json, fees_inr
            FROM documents_dag ORDER BY doc_id
            """
        ).fetchall()
    ]
    app_recs = [
        dict(r)
        for r in conn.execute(
            """
            SELECT record_id, persona_id, aadhaar_bank_seeded, bank_account_status,
                   expired_certificates_json, income_cert_days_old, name_dob_mismatch
            FROM synthetic_application_records ORDER BY record_id
            """
        ).fetchall()
    ]
    payload = json.dumps(
        {
            "personas": SYNTHETIC_PERSONAS,
            "schemes": schemes,
            "documents_dag": docs,
            "synthetic_application_records": app_recs,
            "runner_schema_v": 2,
        },
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def run_synthetic_benchmark(conn: sqlite3.Connection, triggered_by: str = "api") -> dict[str, Any]:
    benchmark_version = compute_benchmark_version(conn)
    persona_results: list[dict[str, Any]] = []
    passed_count = 0

    total_cells = 0
    matched_cells = 0
    uncertain_expected = 0
    uncertain_handled = 0
    eligible_dag_checks = 0
    eligible_dag_complete = 0

    scheme_docs_map = {
        r["scheme_id"]: set(json.loads(r["required_doc_ids_json"]))
        for r in conn.execute("SELECT scheme_id, required_doc_ids_json FROM schemes WHERE is_active = 1").fetchall()
    }

    for persona in SYNTHETIC_PERSONAS:
        evals = evaluate_profile(conn, persona["profile"])
        actual_map = {e["scheme_id"]: e["status"] for e in evals}
        risks = [r["risk_code"] for r in scan_submission_risks(persona["profile"], conn=conn)]

        for s_id, exp_status in persona["expected_statuses"].items():
            total_cells += 1
            act_status = actual_map.get(s_id)
            if act_status == exp_status:
                matched_cells += 1
            if exp_status in ("INCOMPLETE", "CONFLICT"):
                uncertain_expected += 1
                if act_status == exp_status:
                    uncertain_handled += 1

        eligible_ids = [s_id for s_id, st in actual_map.items() if st == "ELIGIBLE"]
        if eligible_ids:
            eligible_dag_checks += 1
            dag = build_readiness_dag(conn, scheme_ids=eligible_ids)
            dag_doc_ids = {n["doc_id"] for n in dag["dag_nodes"]}
            expected_docs = set()
            for s_id in eligible_ids:
                expected_docs |= scheme_docs_map.get(s_id, set())
            if expected_docs.issubset(dag_doc_ids):
                eligible_dag_complete += 1

        statuses_ok = (
            set(actual_map.keys()) == set(persona["expected_statuses"].keys())
            and all(actual_map.get(s_id) == exp_status for s_id, exp_status in persona["expected_statuses"].items())
        )
        risks_ok = all(r in risks for r in persona["expected_risks"])
        passed = statuses_ok and risks_ok

        if passed:
            passed_count += 1
            notes = "All 7 scheme verdicts and risk checks matched."
        else:
            notes = (
                f"Mismatch: expected={persona['expected_statuses']} actual={actual_map}, "
                f"expected_risks={persona['expected_risks']} actual_risks={risks}"
            )

        persona_results.append({
            "persona_id": persona["persona_id"],
            "description": persona["description"],
            "expected_statuses": persona["expected_statuses"],
            "actual_statuses": {
                s_id: actual_map.get(s_id, "MISSING")
                for s_id in persona["expected_statuses"]
            },
            "passed": passed,
            "outcome_category": classify_outcome_category(persona),
            "notes": notes,
        })

    total = len(SYNTHETIC_PERSONAS)
    failed = total - passed_count
    accuracy = round((passed_count / total) * 100.0, 2) if total else 0.0
    eligibility_accuracy_pct = round((matched_cells / total_cells) * 100.0, 2) if total_cells else 0.0
    checklist_completeness_pct = round((eligible_dag_complete / eligible_dag_checks) * 100.0, 2) if eligible_dag_checks else 0.0
    uncertain_handling_rate_pct = round((uncertain_handled / uncertain_expected) * 100.0, 2) if uncertain_expected else 0.0

    run_id = f"run_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    created_at = datetime.now(timezone.utc).isoformat()

    stored_payload = {
        "persona_results": persona_results,
        "eligibility_accuracy_pct": eligibility_accuracy_pct,
        "checklist_completeness_pct": checklist_completeness_pct,
        "uncertain_handling_rate_pct": uncertain_handling_rate_pct,
        "matched_checks": matched_cells,
        "total_checks": total_cells,
        "benchmark_version": benchmark_version,
    }

    conn.execute(
        """
        INSERT INTO eval_runs (
            run_id, total_personas, passed_personas, failed_personas,
            accuracy_pct, results_json, triggered_by, benchmark_version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            total,
            passed_count,
            failed,
            accuracy,
            json.dumps(stored_payload),
            triggered_by,
            benchmark_version,
            created_at,
        ),
    )
    conn.commit()

    return {
        "run_id": run_id,
        "created_at": created_at,
        "total_personas": total,
        "passed_personas": passed_count,
        "failed_personas": failed,
        "accuracy_pct": accuracy,
        "eligibility_accuracy_pct": eligibility_accuracy_pct,
        "checklist_completeness_pct": checklist_completeness_pct,
        "uncertain_handling_rate_pct": uncertain_handling_rate_pct,
        "matched_checks": matched_cells,
        "total_checks": total_cells,
        "benchmark_version": benchmark_version,
        "persona_results": persona_results,
    }