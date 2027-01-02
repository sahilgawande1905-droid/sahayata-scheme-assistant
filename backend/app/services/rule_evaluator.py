import json
import sqlite3
from typing import Any


IMMUTABLE_FIELDS = frozenset({"age", "gender"})


def _detect_conflicts(profile: dict[str, Any], scheme_fields: set[str]) -> list[dict[str, Any]]:
    """Detect logical contradictions in confirmed profile facts relevant to a scheme."""
    conflicts: list[dict[str, Any]] = []

    bpl = profile.get("bpl_card_holder")
    tax_payer = profile.get("income_tax_payer")
    income = profile.get("annual_income_inr")
    gender = profile.get("gender")
    pregnant = profile.get("is_pregnant_or_lactating")
    marital = profile.get("marital_status")
    owns_pucca = profile.get("owns_pucca_house")
    gram_sabha = profile.get("gram_sabha_priority")
    occupation = profile.get("occupation")
    age = profile.get("age")

    if bpl is True and tax_payer is True and (
        "bpl_card_holder" in scheme_fields or "income_tax_payer" in scheme_fields
    ):
        conflicts.append({
            "field_a": "bpl_card_holder",
            "value_a": True,
            "field_b": "income_tax_payer",
            "value_b": True,
            "reason": "BPL card holder status conflicts with being an income-tax payer.",
        })

    if bpl is True and isinstance(income, (int, float)) and income > 300000 and (
        "bpl_card_holder" in scheme_fields or "annual_income_inr" in scheme_fields
    ):
        conflicts.append({
            "field_a": "bpl_card_holder",
            "value_a": True,
            "field_b": "annual_income_inr",
            "value_b": income,
            "reason": f"BPL card holder status conflicts with reported annual income of INR {income}.",
        })

    if gender == "male" and pregnant is True and (
        "gender" in scheme_fields or "is_pregnant_or_lactating" in scheme_fields
    ):
        conflicts.append({
            "field_a": "gender",
            "value_a": "male",
            "field_b": "is_pregnant_or_lactating",
            "value_b": True,
            "reason": "Gender male conflicts with is_pregnant_or_lactating=True.",
        })

    if gender == "male" and marital == "widow" and "marital_status" in scheme_fields:
        conflicts.append({
            "field_a": "gender",
            "value_a": "male",
            "field_b": "marital_status",
            "value_b": "widow",
            "reason": "Gender male conflicts with marital_status=widow.",
        })

    if owns_pucca is True and gram_sabha is True and (
        "owns_pucca_house" in scheme_fields or "gram_sabha_priority" in scheme_fields
    ):
        conflicts.append({
            "field_a": "owns_pucca_house",
            "value_a": True,
            "field_b": "gram_sabha_priority",
            "value_b": True,
            "reason": "Owning a pucca house conflicts with Gram Sabha housing deprivation priority.",
        })

    if isinstance(age, (int, float)) and age < 18 and occupation == "farmer" and "occupation" in scheme_fields:
        conflicts.append({
            "field_a": "age",
            "value_a": age,
            "field_b": "occupation",
            "value_b": "farmer",
            "reason": "Applicant under 18 cannot be registered as an independent landholding farmer.",
        })

    return conflicts


def _eval_clause(clause: dict[str, Any], profile: dict[str, Any]) -> tuple[str, dict[str, Any] | None]:
    """Evaluate a single deterministic clause. Never defaults missing fields to False."""
    field = clause["field"]
    op = clause["operator"]
    expected = clause["value"]
    clause_id = clause["clause_id"]

    if field not in profile or profile[field] is None:
        return "MISSING", None

    actual = profile[field]

    def _ensure_number(val: Any) -> float | int:
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise ValueError(f"Field '{field}' requires a numeric value, got {type(val).__name__}.")
        return val

    def _fmt_num(val: float | int) -> str:
        if isinstance(val, int) or float(val).is_integer():
            return str(int(val))
        return f"{round(float(val), 2):g}"

    def _fmt_val(val: Any) -> str:
        if isinstance(val, bool):
            return "yes" if val else "no"
        if isinstance(val, (int, float)):
            return _fmt_num(val)
        return str(val)

    if op == "eq":
        passed = actual == expected
        gap = None if passed else {
            "field": field,
            "actual_value": actual,
            "required_condition": f"== {expected}",
            "gap_summary": f"{field} is {_fmt_val(actual)}, expected {_fmt_val(expected)}.",
            "clause_id": clause_id,
        }
        return ("PASS" if passed else "FAIL"), gap

    if op == "gte":
        num_actual = _ensure_number(actual)
        passed = num_actual >= expected
        gap = None if passed else {
            "field": field,
            "actual_value": num_actual,
            "required_condition": f">= {expected}",
            "gap_summary": f"{field} is {_fmt_num(num_actual)}, below minimum {_fmt_num(expected)} by {_fmt_num(expected - num_actual)}.",
            "clause_id": clause_id,
        }
        return ("PASS" if passed else "FAIL"), gap

    if op == "lte":
        num_actual = _ensure_number(actual)
        passed = num_actual <= expected
        gap = None if passed else {
            "field": field,
            "actual_value": num_actual,
            "required_condition": f"<= {expected}",
            "gap_summary": f"{field} is {_fmt_num(num_actual)}, exceeding limit {_fmt_num(expected)} by {_fmt_num(num_actual - expected)}.",
            "clause_id": clause_id,
        }
        return ("PASS" if passed else "FAIL"), gap

    if op == "between":
        num_actual = _ensure_number(actual)
        low, high = expected[0], expected[1]
        passed = low <= num_actual <= high
        if passed:
            gap = None
        else:
            if num_actual < low:
                summary = f"{field} is {_fmt_num(num_actual)}, below range {_fmt_num(low)}–{_fmt_num(high)} by {_fmt_num(low - num_actual)}."
            else:
                summary = f"{field} is {_fmt_num(num_actual)}, above range {_fmt_num(low)}–{_fmt_num(high)} by {_fmt_num(num_actual - high)}."
            gap = {
                "field": field,
                "actual_value": num_actual,
                "required_condition": f"between [{low}, {high}]",
                "gap_summary": summary,
                "clause_id": clause_id,
            }
        return ("PASS" if passed else "FAIL"), gap

    if op == "in":
        passed = actual in expected
        expected_str = ", ".join(_fmt_val(v) for v in expected)
        gap = None if passed else {
            "field": field,
            "actual_value": actual,
            "required_condition": f"in {expected}",
            "gap_summary": f"{field} is {_fmt_val(actual)}, must be one of {expected_str}.",
            "clause_id": clause_id,
        }
        return ("PASS" if passed else "FAIL"), gap

    raise ValueError(f"Unsupported operator: {op}")


def evaluate_profile(
    conn: sqlite3.Connection,
    confirmed_profile: dict[str, Any],
    scheme_ids: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Deterministically evaluate a confirmed profile against active schemes."""
    if scheme_ids is not None:
        unique_scheme_ids = list(dict.fromkeys(scheme_ids))
        if not unique_scheme_ids:
            raise ValueError("scheme_ids must not be empty.")
        placeholders = ",".join("?" for _ in unique_scheme_ids)
        rows = conn.execute(
            f"SELECT * FROM schemes WHERE is_active = 1 AND scheme_id IN ({placeholders}) ORDER BY scheme_id",
            unique_scheme_ids,
        ).fetchall()
        found_ids = {r["scheme_id"] for r in rows}
        unknown_ids = [s for s in unique_scheme_ids if s not in found_ids]
        if unknown_ids:
            raise ValueError(f"Unknown or inactive scheme_id(s): {', '.join(unknown_ids)}")
    else:
        rows = conn.execute(
            "SELECT * FROM schemes WHERE is_active = 1 ORDER BY scheme_id"
        ).fetchall()

    results: list[dict[str, Any]] = []

    for row in rows:
        rules = json.loads(row["rules_json"])
        scheme_fields = {r["field"] for r in rules}
        conflicts = _detect_conflicts(confirmed_profile, scheme_fields)

        citations: list[dict[str, Any]] = []
        missing_fields: list[str] = []
        near_miss_gaps: list[dict[str, Any]] = []
        failed_clauses: list[dict[str, Any]] = []
        has_discretionary = any(bool(r.get("discretionary", False)) for r in rules)

        for clause in rules:
            if conflicts:
                outcome = "CONFLICT"
                gap = None
            else:
                outcome, gap = _eval_clause(clause, confirmed_profile)

            if outcome == "MISSING" and clause["field"] not in missing_fields:
                missing_fields.append(clause["field"])
            if outcome == "FAIL" and gap:
                near_miss_gaps.append(gap)
                failed_clauses.append({
                    "field": clause["field"],
                    "operator": clause["operator"],
                    "actual": gap["actual_value"],
                    "expected": clause["value"],
                    "is_mutable": clause["field"] not in IMMUTABLE_FIELDS,
                })

            citations.append({
                "clause_id": clause["clause_id"],
                "rule_text": clause["rule_text"],
                "effective_date": clause["effective_date"],
                "outcome": outcome,
                "discretionary": bool(clause.get("discretionary", False)),
            })

        if conflicts:
            status = "CONFLICT"
            summary = (
                "Profile contains conflicting facts that require operator verification: "
                + "; ".join(c["reason"].rstrip(".") for c in conflicts)
                + "."
            )
        elif near_miss_gaps:
            status = "INELIGIBLE"
            has_discretionary = False
            summary = (
                "Not eligible due to: "
                + "; ".join(g["gap_summary"].rstrip(".") for g in near_miss_gaps)
                + "."
            )
        elif missing_fields:
            status = "INCOMPLETE"
            summary = "Cannot complete evaluation; missing required fields: " + ", ".join(missing_fields) + "."
        else:
            status = "ELIGIBLE"
            summary = f"Meets all documented criteria for {row['name']}."
            if has_discretionary:
                summary += " Note: Final approval includes a discretionary review clause."

        results.append({
            "scheme_id": row["scheme_id"],
            "scheme_name": row["name"],
            "jurisdiction": row["jurisdiction"] if "jurisdiction" in row.keys() else "central",
            "source_label": row["source_label"] if "source_label" in row.keys() else "",
            "status": status,
            "discretionary": has_discretionary,
            "citations": citations,
            "missing_fields": missing_fields,
            "conflicts": conflicts,
            "near_miss_gaps": near_miss_gaps,
            "failed_clauses": failed_clauses,
            "plain_language_summary": summary,
        })

    return results
