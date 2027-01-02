import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any

from fastapi import HTTPException, Request

_DEFAULT_OPERATOR_SECRET = "dev-sahayata-operator-secret-change-in-prod"
_DEFAULT_OPERATOR_ID = "CSC-MH-01"
_DEFAULT_OPERATOR_PASSCODE = "CSC-2026"
TOKEN_TTL_SECONDS = 28800


def _get_operator_secret() -> str:
    return os.getenv("SAHAYATA_OPERATOR_SECRET", "").strip() or _DEFAULT_OPERATOR_SECRET


def _get_operator_credentials() -> tuple[str, str]:
    operator_id = os.getenv("SAHAYATA_OPERATOR_ID", "").strip() or _DEFAULT_OPERATOR_ID
    passcode = os.getenv("SAHAYATA_OPERATOR_PASSCODE", "").strip() or _DEFAULT_OPERATOR_PASSCODE
    return operator_id, passcode


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padded = data + "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def verify_operator_credentials(operator_id: str, passcode: str) -> bool:
    """Verify operator ID and passcode in constant time against configured env defaults."""
    if not isinstance(operator_id, str) or not isinstance(passcode, str):
        return False
    expected_id, expected_passcode = _get_operator_credentials()
    id_ok = secrets.compare_digest(
        operator_id.strip().encode("utf-8"),
        expected_id.encode("utf-8"),
    )
    pass_ok = secrets.compare_digest(
        passcode.strip().encode("utf-8"),
        expected_passcode.encode("utf-8"),
    )
    return bool(id_ok and pass_ok)


def create_operator_token(operator_id: str, ttl_seconds: int = TOKEN_TTL_SECONDS) -> str:
    """Issue a stateless HMAC-SHA256 signed bearer token for an authenticated CSC operator."""
    now = int(time.time())
    payload = {
        "sub": operator_id,
        "role": "csc_operator",
        "iat": now,
        "exp": now + ttl_seconds,
    }
    payload_bytes = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    payload_b64 = _b64url_encode(payload_bytes)
    secret = _get_operator_secret().encode("utf-8")
    sig_digest = hmac.new(secret, payload_b64.encode("ascii"), hashlib.sha256).digest()
    sig_b64 = _b64url_encode(sig_digest)
    return f"{payload_b64}.{sig_b64}"


def decode_operator_token(token: str) -> dict[str, Any] | None:
    """Verify signature, role, and expiration of an operator bearer token."""
    if not isinstance(token, str):
        return None
    parts = token.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        return None
    payload_b64, sig_b64 = parts

    try:
        payload_b64_bytes = payload_b64.encode("ascii")
        sig_b64_bytes = sig_b64.encode("ascii")
    except UnicodeEncodeError:
        return None

    secret = _get_operator_secret().encode("utf-8")
    expected_sig_digest = hmac.new(secret, payload_b64_bytes, hashlib.sha256).digest()
    expected_sig_b64_bytes = _b64url_encode(expected_sig_digest).encode("ascii")

    if not secrets.compare_digest(expected_sig_b64_bytes, sig_b64_bytes):
        return None

    try:
        raw_json = _b64url_decode(payload_b64).decode("utf-8")
        payload = json.loads(raw_json)
    except (ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError):
        return None

    if not isinstance(payload, dict):
        return None
    if payload.get("role") != "csc_operator":
        return None

    sub = payload.get("sub")
    if not isinstance(sub, str) or not sub.strip():
        return None

    exp = payload.get("exp")
    if isinstance(exp, bool) or not isinstance(exp, (int, float)):
        return None
    if float(exp) <= time.time():
        return None

    return payload


def get_optional_operator(request: Request) -> dict[str, Any] | None:
    """Extract and verify an optional Bearer token from the Authorization header."""
    auth_header = request.headers.get("Authorization")
    if not auth_header:
        return None
    parts = auth_header.strip().split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return decode_operator_token(parts[1].strip())


def require_operator(request: Request) -> dict[str, Any]:
    """Require a valid CSC operator Bearer token or raise HTTP 401."""
    operator = get_optional_operator(request)
    if operator is None:
        raise HTTPException(
            status_code=401,
            detail="Operator authentication required",
        )
    return operator
