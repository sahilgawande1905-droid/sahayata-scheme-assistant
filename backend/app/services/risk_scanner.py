import json
import sqlite3
from typing import Any

from app.db.database import get_connection


_CERT_LABELS: dict[str, str] = {
    "DOC_INCOME_CERT": "Income Certificate",
    "DOC_CASTE_CERT": "Caste Certificate",
    "DOC_DOMICILE": "Domicile Certificate",
    "DOC_BPL_CARD": "BPL Ration Card",
    "DOC_BONAFIDE": "Bonafide Student Certificate",
    "DOC_LAND_RECORD": "Land Ownership Record",
    "DOC_LAND_OR_HOUSING_DECL": "No-Pucca-House Declaration",
    "DOC_MCP_CARD": "Mother & Child Protection Card",
}


def _resolve_cert_names(
    cert_ids: list[str],
    conn: sqlite3.Connection | None = None,
) -> list[str]:
    db_names: dict[str, str] = {}
    if conn is not None and cert_ids:
        placeholders = ",".join("?" for _ in cert_ids)
        rows = conn.execute(
            f"SELECT doc_id, name FROM documents_dag WHERE doc_id IN ({placeholders})",
            cert_ids,
        ).fetchall()
        db_names = {r["doc_id"]: r["name"] for r in rows}
    return [
        db_names.get(cid)
        or _CERT_LABELS.get(cid)
        or cid.replace("DOC_", "").replace("_", " ").title()
        for cid in cert_ids
    ]


def _resolve_application_record(
    profile: dict[str, Any],
    conn: sqlite3.Connection | None = None,
) -> dict[str, Any]:
    record_id = profile.get("application_record_id")
    if not record_id:
        return profile

    own_conn = conn is None
    db_conn = conn if conn is not None else get_connection()
    try:
        row = db_conn.execute(
            "SELECT * FROM synthetic_application_records WHERE record_id = ?",
            (record_id,),
        ).fetchone()
    finally:
        if own_conn:
            db_conn.close()

    if row is None:
        return profile

    merged = dict(profile)
    if merged.get("aadhaar_bank_seeded") is None and row["aadhaar_bank_seeded"] is not None:
        merged["aadhaar_bank_seeded"] = bool(row["aadhaar_bank_seeded"])
    if not merged.get("bank_account_status") and row["bank_account_status"]:
        merged["bank_account_status"] = row["bank_account_status"]
    if not merged.get("expired_certificates"):
        merged["expired_certificates"] = json.loads(row["expired_certificates_json"] or "[]")
    if merged.get("income_cert_days_old") is None and row["income_cert_days_old"] is not None:
        merged["income_cert_days_old"] = row["income_cert_days_old"]
    if merged.get("name_dob_mismatch") is None:
        merged["name_dob_mismatch"] = bool(row["name_dob_mismatch"])
    return merged


def scan_submission_risks(
    profile: dict[str, Any],
    conn: sqlite3.Connection | None = None,
) -> list[dict[str, str]]:
    """
    Deterministic mock pre-submission risk scanner for common DBT and certificate rejections.
    Checks Aadhaar-bank seeding, dormant/blocked bank accounts, expired certificates, and name/DOB mismatches.
    """
    resolved = _resolve_application_record(profile, conn=conn)
    risks: list[dict[str, str]] = []

    if resolved.get("aadhaar_bank_seeded") is False:
        risks.append({
            "risk_code": "AADHAAR_UNSEEDED",
            "severity": "HIGH",
            "message": "Aadhaar-Bank NPCI seeding is inactive; DBT payouts will fail until seeded at bank/CSC.",
        })

    bank_status = str(resolved.get("bank_account_status") or "").lower()
    if bank_status in {"dormant", "blocked", "frozen"}:
        risks.append({
            "risk_code": "BANK_ACCOUNT_INACTIVE",
            "severity": "HIGH",
            "message": f"Bank account status is '{bank_status}'; complete KYC reactivation before submission.",
        })

    expired_certs = resolved.get("expired_certificates") or []
    income_cert_days = resolved.get("income_cert_days_old")
    if expired_certs:
        cert_names = _resolve_cert_names(list(expired_certs), conn=conn)
        risks.append({
            "risk_code": "EXPIRED_CERTIFICATE",
            "severity": "MEDIUM",
            "message": f"Validity-limited certificate(s) expired ({', '.join(cert_names)}) and must be renewed before submission.",
        })
    elif isinstance(income_cert_days, (int, float)) and income_cert_days > 365:
        risks.append({
            "risk_code": "EXPIRED_CERTIFICATE",
            "severity": "MEDIUM",
            "message": "Annual Family Income Certificate is older than 365 days and must be renewed before submission.",
        })

    if resolved.get("name_dob_mismatch") is True:
        risks.append({
            "risk_code": "DEMOGRAPHIC_MISMATCH",
            "severity": "HIGH",
            "message": "Name or Date of Birth mismatch detected between Aadhaar and bank/supporting certificates.",
        })

    return risks