from datetime import datetime, timezone
import json
import re
import secrets
import uuid
from typing import Annotated, Any
from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response

from app.core.auth import (
    TOKEN_TTL_SECONDS,
    create_operator_token,
    get_optional_operator,
    require_operator,
    verify_operator_credentials,
)
from app.core.config import MANDATORY_DISCLAIMER
from app.db.database import get_connection
from app.schemas.contracts import (
    BenchmarkResponse,
    CitizenProfileStrict,
    DraftSessionUpdateRequest,
    EvaluateRequest,
    EvaluateResponse,
    IntakeExtractRequest,
    IntakeExtractResponse,
    OperatorAuditEntry,
    OperatorAuditLogResponse,
    OperatorInsightsResponse,
    OperatorLoginRequest,
    OperatorLoginResponse,
    OperatorMeResponse,
    OperatorRulebookResponse,
    ReadinessDagRequest,
    ReadinessDagResponse,
    ReadinessSessionResponse,
    ReadinessUpdateRequest,
    ReadinessUpdateResponse,
    SessionDetailResponse,
    SessionListResponse,
)
from app.services.ai_intake import CORE_PROFILE_FIELDS, redact_pii, run_intake_pipeline, translate_verdicts
from app.services.benchmark_runner import (
    classify_outcome_category,
    compute_benchmark_version,
    run_synthetic_benchmark,
)
from app.services.dag_planner import build_readiness_dag, sort_tracked_docs_topologically
from app.services.risk_scanner import scan_submission_risks
from app.services.rule_evaluator import evaluate_profile

router = APIRouter(prefix="/api", tags=["gw2"])

_SESSION_ID_PATH = Annotated[str, Path(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_-]{2,64}$")]
_DOC_ID_RE = re.compile(r"^[A-Za-z0-9_-]{2,64}$")


def _load_valid_doc_ids(conn) -> set[str]:
    return {
        r["doc_id"]
        for r in conn.execute("SELECT doc_id FROM documents_dag").fetchall()
    }


def _merge_held_doc_ids(
    base_ids: list[str],
    detected_held_ids: list[str],
    explicitly_missing_ids: list[str],
    valid_doc_ids: set[str],
) -> list[str]:
    missing_set = set(explicitly_missing_ids)
    merged: list[str] = []
    for doc_id in base_ids:
        if doc_id in valid_doc_ids and doc_id not in missing_set and doc_id not in merged:
            merged.append(doc_id)
    for doc_id in detected_held_ids:
        if doc_id in valid_doc_ids and doc_id not in missing_set and doc_id not in merged:
            merged.append(doc_id)
    return merged


def _compute_profile_diffs(
    old_profile: dict[str, Any],
    new_profile: dict[str, Any],
) -> list[dict[str, Any]]:
    diffs: list[dict[str, Any]] = []
    for field in CitizenProfileStrict.model_fields:
        old_v = old_profile.get(field)
        new_v = new_profile.get(field)
        if old_v != new_v or (isinstance(old_v, bool) != isinstance(new_v, bool)):
            diffs.append({
                "field": field,
                "old_value": old_v,
                "new_value": new_v,
            })
    return diffs


def _audit_row_to_entry(row) -> OperatorAuditEntry:
    return OperatorAuditEntry(
        id=int(row["id"]),
        session_id=row["session_id"],
        operator_id=row["operator_id"],
        action_type=row["action_type"],
        reason_code=row["reason_code"],
        reason_note=row["reason_note"] or "",
        field_diffs=json.loads(row["field_diffs_json"]),
        created_at=row["created_at"],
    )


def _ensure_valid_operator_header(request: Request) -> dict[str, Any] | None:
    """Return decoded operator payload if present; raise 401 if a Bearer token is invalid or expired."""
    operator = get_optional_operator(request)
    if operator is not None:
        return operator
    auth_header = (request.headers.get("Authorization") or "").strip()
    if auth_header:
        scheme = auth_header.split(None, 1)[0].lower()
        if scheme == "bearer":
            raise HTTPException(
                status_code=401,
                detail="Operator session expired or invalid.",
            )
    return None


def _authorize_session_access(
    request: Request,
    existing_token: str | None,
    *,
    missing_status: int = 401,
) -> tuple[str, dict[str, Any] | None]:
    """Authorize either an authenticated CSC operator or the citizen holding X-Session-Token."""
    operator = _ensure_valid_operator_header(request)
    if operator is not None:
        return ("operator", operator)

    auth_header = request.headers.get("Authorization")
    x_session_token = request.headers.get("X-Session-Token")
    if existing_token and x_session_token and secrets.compare_digest(existing_token, x_session_token):
        return ("citizen", None)

    if auth_header is None and x_session_token is None:
        raise HTTPException(
            status_code=missing_status,
            detail="Authentication or session token required.",
        )

    raise HTTPException(
        status_code=403,
        detail="Invalid session token or insufficient permissions.",
    )


@router.post("/operator/login", response_model=OperatorLoginResponse)
def operator_login(payload: OperatorLoginRequest) -> OperatorLoginResponse:
    if not verify_operator_credentials(payload.operator_id, payload.passcode):
        raise HTTPException(status_code=401, detail="Invalid operator credentials")
    canonical_id = payload.operator_id.strip()
    token = create_operator_token(canonical_id, ttl_seconds=TOKEN_TTL_SECONDS)
    return OperatorLoginResponse(
        access_token=token,
        token_type="bearer",
        operator_id=canonical_id,
        role="csc_operator",
        expires_in=TOKEN_TTL_SECONDS,
    )


@router.get("/operator/me", response_model=OperatorMeResponse)
def operator_me(operator: dict = Depends(require_operator)) -> OperatorMeResponse:
    return OperatorMeResponse(
        operator_id=str(operator["sub"]),
        role=str(operator["role"]),
    )


@router.post("/intake/extract", response_model=IntakeExtractResponse)
async def intake_extract(
    request: Request,
    payload: IntakeExtractRequest,
    response: Response,
    x_session_token: str | None = Header(default=None, alias="X-Session-Token"),
) -> IntakeExtractResponse:
    """
    Runs the LangGraph + PydanticAI intake pipeline with automatic deterministic
    fallback on missing key, timeout (>15s), or API/network error.
    """
    operator = _ensure_valid_operator_header(request)
    is_operator = operator is not None
    effective_mode = "csc_operator" if is_operator else "citizen"

    session_id = payload.session_id or f"sess_{uuid.uuid4().hex[:10]}"
    existing_dict = payload.existing_profile.model_dump(exclude_unset=True)
    sanitized_raw_text = redact_pii(payload.raw_text)

    conn = get_connection()
    try:
        existing_row = conn.execute(
            "SELECT is_profile_confirmed, session_token, already_held_doc_ids_json FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        existing_token = existing_row["session_token"] if existing_row is not None else None
        prev_held = (
            json.loads(existing_row["already_held_doc_ids_json"])
            if (existing_row is not None and existing_row["already_held_doc_ids_json"])
            else []
        )
        valid_doc_ids = _load_valid_doc_ids(conn)
        if existing_row is not None:
            _authorize_session_access(request, existing_token, missing_status=403)
            if existing_row["is_profile_confirmed"] == 1:
                raise HTTPException(
                    status_code=409,
                    detail="Confirmed session cannot be re-extracted; start a new draft session.",
                )
        token_matches = bool(
            existing_token
            and x_session_token
            and secrets.compare_digest(existing_token, x_session_token)
        )
        session_token = existing_token if existing_token else secrets.token_urlsafe(24)
    finally:
        conn.close()

    result = await run_intake_pipeline(
        raw_text=sanitized_raw_text,
        language=payload.language,
        existing_profile=existing_dict,
    )

    detected_held_doc_ids = [
        d for d in result.get("detected_held_doc_ids", []) if d in valid_doc_ids
    ]
    explicitly_missing_doc_ids = [
        d for d in result.get("explicitly_missing_doc_ids", []) if d in valid_doc_ids
    ]
    base_held = (
        list(payload.already_held_doc_ids)
        if payload.already_held_doc_ids is not None
        else prev_held
    )
    merged_held_docs = _merge_held_doc_ids(
        base_held,
        detected_held_doc_ids,
        explicitly_missing_doc_ids,
        valid_doc_ids,
    )

    intake_meta = {
        "missing_fields": result["missing_fields"],
        "follow_up_questions": result["follow_up_questions"],
        "contradictions": result["contradictions"],
        "ai_mode": result["ai_mode"],
        "extracted_field_names": result.get("extracted_field_names", []),
        "detected_held_doc_ids": detected_held_doc_ids,
    }

    conn = get_connection()
    try:
        cur = conn.execute(
            """
            INSERT INTO citizen_sessions (
                session_id, mode, language, raw_input_text, extracted_profile_json,
                is_profile_confirmed, session_token, intake_meta_json, already_held_doc_ids_json
            ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
                mode = excluded.mode,
                language = excluded.language,
                raw_input_text = excluded.raw_input_text,
                extracted_profile_json = excluded.extracted_profile_json,
                is_profile_confirmed = 0,
                intake_meta_json = excluded.intake_meta_json,
                already_held_doc_ids_json = excluded.already_held_doc_ids_json,
                session_token = COALESCE(citizen_sessions.session_token, excluded.session_token),
                updated_at = datetime('now')
            WHERE citizen_sessions.is_profile_confirmed = 0
            """,
            (
                session_id,
                effective_mode,
                payload.language,
                sanitized_raw_text,
                json.dumps(result["extracted_profile"]),
                session_token,
                json.dumps(intake_meta),
                json.dumps(merged_held_docs),
            ),
        )
        if cur.rowcount == 0:
            conn.rollback()
            raise HTTPException(
                status_code=403,
                detail="Confirmed session cannot be overwritten without ownership token.",
            )
        conn.commit()
    finally:
        conn.close()

    if existing_token is None or token_matches:
        response.headers["X-Session-Token"] = session_token
    return IntakeExtractResponse(
        session_id=session_id,
        mode=effective_mode,
        extracted_profile=result["extracted_profile"],
        extracted_field_names=result.get("extracted_field_names", []),
        detected_held_doc_ids=detected_held_doc_ids,
        missing_fields=result["missing_fields"],
        follow_up_questions=result["follow_up_questions"],
        contradictions=result["contradictions"],
        ai_mode=result["ai_mode"],
        requires_confirmation=True,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.post("/evaluate", response_model=EvaluateResponse)
async def evaluate(
    request: Request,
    payload: EvaluateRequest,
    response: Response,
    x_session_token: str | None = Header(default=None, alias="X-Session-Token"),
) -> EvaluateResponse:
    if payload.confirmed is not True:
        raise HTTPException(
            status_code=400,
            detail="Profile must be explicitly confirmed by the user (confirmed=true) before evaluation.",
        )

    operator = _ensure_valid_operator_header(request)
    is_operator = operator is not None
    effective_mode = "csc_operator" if is_operator else "citizen"
    confirmed_dict = payload.confirmed_profile.model_dump()
    conn = get_connection()
    try:
        existing_row = conn.execute(
            "SELECT is_profile_confirmed, confirmed_profile_json, original_confirmed_profile_json, session_token "
            "FROM citizen_sessions WHERE session_id = ?",
            (payload.session_id,),
        ).fetchone()
        existing_token = existing_row["session_token"] if existing_row is not None else None
        token_ok = bool(
            existing_token
            and x_session_token
            and secrets.compare_digest(existing_token, x_session_token)
        )
        field_diffs: list[dict[str, Any]] = []
        is_operator_amendment = False
        if existing_row is not None:
            if existing_row["is_profile_confirmed"] == 1:
                existing_confirmed = (
                    json.loads(existing_row["confirmed_profile_json"])
                    if existing_row["confirmed_profile_json"]
                    else {}
                )
                field_diffs = _compute_profile_diffs(existing_confirmed, confirmed_dict)
                if is_operator:
                    if field_diffs and not payload.operator_override:
                        raise HTTPException(
                            status_code=409,
                            detail="Confirmed session profile requires operator_override=true to modify.",
                        )
                    if payload.operator_override and field_diffs:
                        if not payload.override_reason_code:
                            raise HTTPException(
                                status_code=422,
                                detail="Operator profile amendments require a reason code.",
                            )
                        is_operator_amendment = True
                else:
                    if field_diffs and (not token_ok or payload.operator_override):
                        raise HTTPException(
                            status_code=409,
                            detail="Confirmed session profile cannot be overwritten without ownership token.",
                        )
                    if not token_ok:
                        raise HTTPException(
                            status_code=403,
                            detail="Session token required or invalid for evaluation.",
                        )
            elif not is_operator and not token_ok:
                raise HTTPException(
                    status_code=403,
                    detail="Session token required or invalid for draft evaluation.",
                )

        session_token = existing_token if existing_token else secrets.token_urlsafe(24)

        try:
            evaluations = evaluate_profile(
                conn,
                confirmed_dict,
                scheme_ids=payload.scheme_ids,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        risks = scan_submission_risks(confirmed_dict, conn=conn)
    finally:
        conn.close()

    evaluations, ai_mode = await translate_verdicts(evaluations, language=payload.language)

    confirmed_json = json.dumps(confirmed_dict)
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO citizen_sessions (
                session_id, mode, language, confirmed_profile_json, original_confirmed_profile_json,
                is_profile_confirmed, evaluation_results_json, risk_warnings_json, session_token
            ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
                mode = excluded.mode,
                language = excluded.language,
                confirmed_profile_json = excluded.confirmed_profile_json,
                original_confirmed_profile_json = COALESCE(
                    citizen_sessions.original_confirmed_profile_json,
                    citizen_sessions.confirmed_profile_json,
                    excluded.original_confirmed_profile_json
                ),
                is_profile_confirmed = 1,
                evaluation_results_json = excluded.evaluation_results_json,
                risk_warnings_json = excluded.risk_warnings_json,
                session_token = COALESCE(citizen_sessions.session_token, excluded.session_token),
                updated_at = datetime('now')
            """,
            (
                payload.session_id,
                effective_mode,
                payload.language,
                confirmed_json,
                confirmed_json,
                json.dumps(evaluations),
                json.dumps(risks),
                session_token,
            ),
        )
        if is_operator_amendment and operator is not None:
            reason_note = redact_pii((payload.override_reason_note or "").strip())
            conn.execute(
                """
                INSERT INTO operator_audit_log (
                    session_id, operator_id, action_type, reason_code,
                    reason_note, field_diffs_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.session_id,
                    str(operator["sub"]),
                    "PROFILE_AMENDMENT",
                    payload.override_reason_code,
                    reason_note,
                    json.dumps(field_diffs),
                    datetime.now(timezone.utc).isoformat(),
                ),
            )
        conn.commit()
    finally:
        conn.close()

    if not existing_token or token_ok:
        response.headers["X-Session-Token"] = session_token
    return EvaluateResponse(
        session_id=payload.session_id,
        mode=effective_mode,
        evaluations=evaluations,
        risk_warnings=risks,
        ai_mode=ai_mode,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.post("/readiness/dag", response_model=ReadinessDagResponse)
def readiness_dag(
    request: Request,
    payload: ReadinessDagRequest,
    response: Response,
    x_session_token: str | None = Header(default=None, alias="X-Session-Token"),
) -> ReadinessDagResponse:
    _ensure_valid_operator_header(request)
    conn = get_connection()
    try:
        sess_row = conn.execute(
            "SELECT session_token, already_held_doc_ids_json FROM citizen_sessions WHERE session_id = ?",
            (payload.session_id,),
        ).fetchone()
        existing_token = sess_row["session_token"] if sess_row is not None else None
        if sess_row is not None:
            _authorize_session_access(request, existing_token, missing_status=403)
            session_token = existing_token if existing_token else secrets.token_urlsafe(24)
        else:
            session_token = secrets.token_urlsafe(24)

        has_explicit_held = "already_held_doc_ids" in payload.model_fields_set
        prev_held_list = (
            json.loads(sess_row["already_held_doc_ids_json"])
            if (sess_row is not None and sess_row["already_held_doc_ids_json"])
            else []
        )
        prev_held_set = set(prev_held_list)
        new_held_set = set(payload.already_held_doc_ids)
        unheld_set = (prev_held_set - new_held_set) if has_explicit_held else set()

        existing_rows = conn.execute(
            "SELECT doc_id, status FROM readiness_tracker WHERE session_id = ?",
            (payload.session_id,),
        ).fetchall()
        existing_statuses = {r["doc_id"]: r["status"] for r in existing_rows}
        for d_id in unheld_set:
            existing_statuses[d_id] = "PENDING"

        effective_held_list = (
            list(dict.fromkeys(payload.already_held_doc_ids))
            if has_explicit_held
            else (prev_held_list if sess_row is not None else [])
        )
        dag_held_arg = (
            effective_held_list
            if (has_explicit_held or not existing_rows)
            else payload.already_held_doc_ids
        )

        try:
            dag_result = build_readiness_dag(
                conn,
                scheme_ids=payload.scheme_ids,
                already_held_doc_ids=dag_held_arg,
                existing_statuses=existing_statuses,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        held_json = json.dumps(effective_held_list)
        try:
            if sess_row is None:
                conn.execute(
                    """
                    INSERT INTO citizen_sessions (
                        session_id, is_profile_confirmed, session_token, already_held_doc_ids_json
                    ) VALUES (?, 0, ?, ?)
                    """,
                    (payload.session_id, session_token, held_json),
                )
            else:
                conn.execute(
                    """
                    UPDATE citizen_sessions
                    SET session_token = COALESCE(session_token, ?),
                        already_held_doc_ids_json = ?,
                        updated_at = datetime('now')
                    WHERE session_id = ?
                    """,
                    (session_token, held_json, payload.session_id),
                )

            all_doc_ids = [n["doc_id"] for n in dag_result["dag_nodes"]]
            if all_doc_ids:
                placeholders = ",".join("?" for _ in all_doc_ids)
                conn.execute(
                    f"DELETE FROM readiness_tracker WHERE session_id = ? AND doc_id NOT IN ({placeholders})",
                    [payload.session_id, *all_doc_ids],
                )
            else:
                conn.execute(
                    "DELETE FROM readiness_tracker WHERE session_id = ?",
                    (payload.session_id,),
                )

            for node in dag_result["dag_nodes"]:
                doc_id = node["doc_id"]
                tracker_id = f"trk_{payload.session_id}_{doc_id}"
                if doc_id in new_held_set:
                    doc_status = "OBTAINED"
                    is_comp = 1
                    should_sync_status = True
                elif doc_id in unheld_set:
                    doc_status = "PENDING"
                    is_comp = 0
                    should_sync_status = True
                else:
                    doc_status = node.get("status", "PENDING")
                    is_comp = 1 if doc_status == "OBTAINED" else 0
                    should_sync_status = False

                if should_sync_status:
                    conn.execute(
                        """
                        INSERT INTO readiness_tracker (
                            tracker_id, session_id, doc_id, status, is_completed, selected_scheme_ids_json
                        ) VALUES (?, ?, ?, ?, ?, ?)
                        ON CONFLICT(session_id, doc_id) DO UPDATE SET
                            status = excluded.status,
                            is_completed = excluded.is_completed,
                            selected_scheme_ids_json = excluded.selected_scheme_ids_json,
                            updated_at = datetime('now')
                        """,
                        (
                            tracker_id,
                            payload.session_id,
                            doc_id,
                            doc_status,
                            is_comp,
                            json.dumps(node.get("required_by_schemes", [])),
                        ),
                    )
                else:
                    conn.execute(
                        """
                        INSERT INTO readiness_tracker (
                            tracker_id, session_id, doc_id, status, is_completed, selected_scheme_ids_json
                        ) VALUES (?, ?, ?, ?, ?, ?)
                        ON CONFLICT(session_id, doc_id) DO UPDATE SET
                            selected_scheme_ids_json = excluded.selected_scheme_ids_json,
                            updated_at = datetime('now')
                        """,
                        (
                            tracker_id,
                            payload.session_id,
                            doc_id,
                            doc_status,
                            is_comp,
                            json.dumps(node.get("required_by_schemes", [])),
                        ),
                    )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
    finally:
        conn.close()

    if not existing_token or (
        x_session_token and secrets.compare_digest(existing_token, x_session_token)
    ):
        response.headers["X-Session-Token"] = session_token
    return ReadinessDagResponse(
        session_id=payload.session_id,
        **dag_result,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.get("/sessions", response_model=SessionListResponse)
def list_sessions(
    limit: int = Query(default=25, ge=1, le=100),
    _operator: dict = Depends(require_operator),
) -> SessionListResponse:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT session_id, mode, language, is_profile_confirmed,
                   extracted_profile_json, confirmed_profile_json,
                   evaluation_results_json, created_at, updated_at
            FROM citizen_sessions
            ORDER BY updated_at DESC, rowid DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    finally:
        conn.close()

    sessions_out: list[dict] = []
    for r in rows:
        raw_profile = r["confirmed_profile_json"] or r["extracted_profile_json"]
        profile_summary = None
        if raw_profile:
            parsed_prof = json.loads(raw_profile)
            summary_fields = {
                k: parsed_prof.get(k)
                for k in ("age", "gender", "occupation", "state", "residence_type")
                if parsed_prof.get(k) is not None
            }
            if summary_fields:
                profile_summary = summary_fields

        evals = json.loads(r["evaluation_results_json"]) if r["evaluation_results_json"] else []
        conflict_count = sum(1 for e in evals if e.get("status") == "CONFLICT")
        eligible_count = sum(1 for e in evals if e.get("status") == "ELIGIBLE")

        sessions_out.append(
            {
                "session_id": r["session_id"],
                "mode": r["mode"] if r["mode"] in ("citizen", "csc_operator") else "citizen",
                "language": r["language"],
                "is_profile_confirmed": bool(r["is_profile_confirmed"]),
                "profile_summary": profile_summary,
                "conflict_count": conflict_count,
                "eligible_count": eligible_count,
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            }
        )

    return SessionListResponse(
        sessions=sessions_out,
        disclaimer=MANDATORY_DISCLAIMER,
    )


def _row_to_session_detail(
    row,
    audit_trail: list[OperatorAuditEntry] | None = None,
) -> SessionDetailResponse:
    keys = row.keys()
    intake_meta = (
        json.loads(row["intake_meta_json"])
        if "intake_meta_json" in keys and row["intake_meta_json"]
        else None
    )
    risk_warnings = (
        json.loads(row["risk_warnings_json"])
        if "risk_warnings_json" in keys and row["risk_warnings_json"]
        else None
    )
    already_held_doc_ids = (
        json.loads(row["already_held_doc_ids_json"])
        if "already_held_doc_ids_json" in keys and row["already_held_doc_ids_json"]
        else None
    )
    original_confirmed_profile = (
        json.loads(row["original_confirmed_profile_json"])
        if "original_confirmed_profile_json" in keys and row["original_confirmed_profile_json"]
        else None
    )

    return SessionDetailResponse(
        session_id=row["session_id"],
        mode=row["mode"] if row["mode"] in ("citizen", "csc_operator") else "citizen",
        language=row["language"],
        raw_input_text=row["raw_input_text"],
        extracted_profile=json.loads(row["extracted_profile_json"]) if row["extracted_profile_json"] else None,
        confirmed_profile=json.loads(row["confirmed_profile_json"]) if row["confirmed_profile_json"] else None,
        original_confirmed_profile=original_confirmed_profile,
        is_profile_confirmed=bool(row["is_profile_confirmed"]),
        evaluation_results=json.loads(row["evaluation_results_json"]) if row["evaluation_results_json"] else None,
        intake_meta=intake_meta,
        risk_warnings=risk_warnings,
        already_held_doc_ids=already_held_doc_ids,
        audit_trail=audit_trail or [],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.get("/sessions/{session_id}", response_model=SessionDetailResponse)
def get_session_detail(request: Request, session_id: _SESSION_ID_PATH) -> SessionDetailResponse:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")

        _authorize_session_access(request, row["session_token"], missing_status=401)

        audit_rows = conn.execute(
            """
            SELECT id, session_id, operator_id, action_type, reason_code,
                   reason_note, field_diffs_json, created_at
            FROM operator_audit_log
            WHERE session_id = ?
            ORDER BY id DESC
            """,
            (session_id,),
        ).fetchall()
        audit_trail = [_audit_row_to_entry(ar) for ar in audit_rows]
    finally:
        conn.close()

    return _row_to_session_detail(row, audit_trail=audit_trail)


@router.patch("/sessions/{session_id}/draft", response_model=SessionDetailResponse)
def update_session_draft(
    request: Request,
    session_id: _SESSION_ID_PATH,
    payload: DraftSessionUpdateRequest,
) -> SessionDetailResponse:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")

        keys = row.keys()
        existing_token = row["session_token"] if "session_token" in keys else None
        _authorize_session_access(request, existing_token, missing_status=403)

        if row["is_profile_confirmed"] == 1:
            raise HTTPException(
                status_code=409,
                detail="Confirmed session draft cannot be modified.",
            )

        existing_profile = (
            json.loads(row["extracted_profile_json"])
            if row["extracted_profile_json"]
            else {}
        )
        intake_meta = (
            json.loads(row["intake_meta_json"])
            if "intake_meta_json" in keys and row["intake_meta_json"]
            else {}
        )

        if payload.extracted_profile is not None:
            patch_dict = payload.extracted_profile.model_dump(exclude_unset=True)
            merged_profile = {**existing_profile, **patch_dict}
            intake_meta["missing_fields"] = [
                f for f in CORE_PROFILE_FIELDS if merged_profile.get(f) is None
            ]
        else:
            merged_profile = existing_profile

        if payload.contradictions is not None:
            intake_meta["contradictions"] = payload.contradictions

        if payload.already_held_doc_ids is not None:
            valid_doc_ids = _load_valid_doc_ids(conn)
            unknown_docs = [d for d in payload.already_held_doc_ids if d not in valid_doc_ids]
            if unknown_docs:
                raise HTTPException(
                    status_code=422,
                    detail=f"Unknown document id(s): {', '.join(unknown_docs)}",
                )
            held_json = json.dumps(list(dict.fromkeys(payload.already_held_doc_ids)))
        else:
            held_json = row["already_held_doc_ids_json"] if "already_held_doc_ids_json" in keys else None

        cur = conn.execute(
            """
            UPDATE citizen_sessions
            SET extracted_profile_json = ?,
                intake_meta_json = ?,
                already_held_doc_ids_json = ?,
                updated_at = datetime('now')
            WHERE session_id = ? AND is_profile_confirmed = 0
            """,
            (json.dumps(merged_profile), json.dumps(intake_meta), held_json, session_id),
        )
        if cur.rowcount == 0:
            conn.rollback()
            raise HTTPException(
                status_code=409,
                detail="Confirmed session draft cannot be modified.",
            )
        conn.commit()
        updated_row = conn.execute(
            "SELECT * FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
    finally:
        conn.close()

    return _row_to_session_detail(updated_row)


@router.get("/readiness/{session_id}", response_model=ReadinessSessionResponse)
def get_readiness_session(request: Request, session_id: _SESSION_ID_PATH) -> ReadinessSessionResponse:
    _ensure_valid_operator_header(request)
    conn = get_connection()
    try:
        sess_row = conn.execute(
            "SELECT session_token, confirmed_profile_json FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if sess_row is None:
            raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")

        _authorize_session_access(request, sess_row["session_token"], missing_status=401)

        rows = conn.execute(
            """
            SELECT rt.doc_id, rt.status, rt.is_completed, rt.selected_scheme_ids_json, rt.updated_at,
                   d.name, d.issuing_office, d.avg_wait_days
            FROM readiness_tracker rt
            JOIN documents_dag d ON d.doc_id = rt.doc_id
            WHERE rt.session_id = ?
            """,
            (session_id,),
        ).fetchall()

        if not rows:
            raise HTTPException(status_code=404, detail=f"No readiness checklist found for session '{session_id}'.")

        ordered_doc_ids = sort_tracked_docs_topologically(conn, [r["doc_id"] for r in rows])
        order_index = {doc_id: idx for idx, doc_id in enumerate(ordered_doc_ids)}
        rows = sorted(rows, key=lambda r: order_index.get(r["doc_id"], len(order_index)))

        confirmed_profile = json.loads(sess_row["confirmed_profile_json"]) if sess_row["confirmed_profile_json"] else {}
        risks = scan_submission_risks(confirmed_profile, conn=conn) if confirmed_profile else []
    finally:
        conn.close()

    docs = [
        {
            "doc_id": r["doc_id"],
            "name": r["name"],
            "issuing_office": r["issuing_office"],
            "avg_wait_days": int(r["avg_wait_days"]),
            "status": r["status"],
            "is_completed": bool(r["is_completed"]),
            "selected_scheme_ids": json.loads(r["selected_scheme_ids_json"]),
            "updated_at": r["updated_at"],
        }
        for r in rows
    ]
    total_docs = len(docs)
    completed_docs = sum(1 for d in docs if d["is_completed"])
    completion_pct = round((completed_docs / total_docs) * 100.0, 2) if total_docs else 0.0

    return ReadinessSessionResponse(
        session_id=session_id,
        total_docs=total_docs,
        completed_docs=completed_docs,
        completion_pct=completion_pct,
        documents=docs,
        risk_warnings=risks,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.patch("/readiness/{session_id}/{doc_id}", response_model=ReadinessUpdateResponse)
def update_readiness_item(
    request: Request,
    session_id: _SESSION_ID_PATH,
    doc_id: str,
    payload: ReadinessUpdateRequest,
) -> ReadinessUpdateResponse:
    if not _DOC_ID_RE.fullmatch(doc_id):
        raise HTTPException(
            status_code=404,
            detail=f"Checklist item '{doc_id}' for session '{session_id}' not found.",
        )
    if payload.status is not None:
        new_status = payload.status
        is_comp = 1 if new_status == "OBTAINED" else 0
    else:
        new_status = "OBTAINED" if payload.is_completed else "PENDING"
        is_comp = 1 if payload.is_completed else 0

    _ensure_valid_operator_header(request)
    conn = get_connection()
    try:
        sess_row = conn.execute(
            "SELECT session_token, already_held_doc_ids_json FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if sess_row is not None:
            _authorize_session_access(request, sess_row["session_token"], missing_status=403)

        cur = conn.execute(
            """
            UPDATE readiness_tracker
            SET is_completed = ?, status = ?, updated_at = datetime('now')
            WHERE session_id = ? AND doc_id = ?
            """,
            (is_comp, new_status, session_id, doc_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(
                status_code=404,
                detail=f"Checklist item '{doc_id}' for session '{session_id}' not found.",
            )

        prev_held = (
            json.loads(sess_row["already_held_doc_ids_json"])
            if (sess_row is not None and sess_row["already_held_doc_ids_json"])
            else []
        )
        held_list = list(dict.fromkeys(prev_held))
        if new_status == "OBTAINED":
            if doc_id not in held_list:
                held_list.append(doc_id)
        else:
            held_list = [d for d in held_list if d != doc_id]

        if sess_row is not None:
            conn.execute(
                """
                UPDATE citizen_sessions
                SET already_held_doc_ids_json = ?, updated_at = datetime('now')
                WHERE session_id = ?
                """,
                (json.dumps(held_list), session_id),
            )

        conn.commit()
        row = conn.execute(
            "SELECT status, is_completed, updated_at FROM readiness_tracker WHERE session_id = ? AND doc_id = ?",
            (session_id, doc_id),
        ).fetchone()
        tracker_rows = conn.execute(
            "SELECT doc_id, status, is_completed, selected_scheme_ids_json FROM readiness_tracker WHERE session_id = ?",
            (session_id,),
        ).fetchall()

        total_docs = len(tracker_rows)
        completed_docs = sum(1 for tr in tracker_rows if tr["is_completed"])
        completion_pct = round((completed_docs / total_docs) * 100.0, 2) if total_docs else 0.0

        active_scheme_ids: list[str] = []
        seen_schemes: set[str] = set()
        existing_statuses: dict[str, str] = {}
        for tr in tracker_rows:
            existing_statuses[tr["doc_id"]] = tr["status"]
            for s_id in json.loads(tr["selected_scheme_ids_json"] or "[]"):
                if s_id not in seen_schemes:
                    seen_schemes.add(s_id)
                    active_scheme_ids.append(s_id)

        if active_scheme_ids:
            try:
                dag_recalc = build_readiness_dag(
                    conn,
                    scheme_ids=active_scheme_ids,
                    already_held_doc_ids=held_list,
                    existing_statuses=existing_statuses,
                )
                remaining_docs = dag_recalc["remaining_docs"]
                critical_path_days = dag_recalc["critical_path_days"]
            except ValueError:
                remaining_docs = total_docs - completed_docs
                critical_path_days = 0
        else:
            remaining_docs = total_docs - completed_docs
            critical_path_days = 0
    finally:
        conn.close()

    return ReadinessUpdateResponse(
        session_id=session_id,
        doc_id=doc_id,
        status=row["status"],
        is_completed=bool(row["is_completed"]),
        updated_at=row["updated_at"],
        completed_docs=completed_docs,
        total_docs=total_docs,
        completion_pct=completion_pct,
        remaining_docs=remaining_docs,
        critical_path_days=critical_path_days,
        already_held_doc_ids=held_list,
        disclaimer=MANDATORY_DISCLAIMER,
    )


def _row_to_benchmark_response(row) -> BenchmarkResponse:
    raw = json.loads(row["results_json"])
    if isinstance(raw, list):
        persona_results = raw
        elig_acc = row["accuracy_pct"]
        chk_comp = 0.0
        unc_rate = 0.0
        matched_checks = None
        total_checks = None
    else:
        persona_results = raw.get("persona_results", [])
        elig_acc = raw.get("eligibility_accuracy_pct", row["accuracy_pct"])
        chk_comp = raw.get("checklist_completeness_pct", 0.0)
        unc_rate = raw.get("uncertain_handling_rate_pct", 0.0)
        matched_checks = raw.get("matched_checks")
        total_checks = raw.get("total_checks")

    for pr in persona_results:
        if "outcome_category" not in pr:
            pr["outcome_category"] = classify_outcome_category(pr)

    row_keys = row.keys()
    benchmark_version = (
        row["benchmark_version"]
        if "benchmark_version" in row_keys and row["benchmark_version"]
        else (raw.get("benchmark_version") if isinstance(raw, dict) else None)
    )

    return BenchmarkResponse(
        run_id=row["run_id"],
        created_at=row["created_at"],
        total_personas=row["total_personas"],
        passed_personas=row["passed_personas"],
        failed_personas=row["failed_personas"],
        accuracy_pct=row["accuracy_pct"],
        eligibility_accuracy_pct=elig_acc,
        checklist_completeness_pct=chk_comp,
        uncertain_handling_rate_pct=unc_rate,
        matched_checks=matched_checks,
        total_checks=total_checks,
        benchmark_version=benchmark_version,
        persona_results=persona_results,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.get("/eval/benchmark", response_model=BenchmarkResponse)
def eval_benchmark(
    run: bool = Query(default=False),
    _operator: dict = Depends(require_operator),
) -> BenchmarkResponse:
    conn = get_connection()
    try:
        if not run:
            current_version = compute_benchmark_version(conn)
            row = conn.execute(
                """
                SELECT * FROM eval_runs
                WHERE benchmark_version = ?
                ORDER BY created_at DESC, rowid DESC
                LIMIT 1
                """,
                (current_version,),
            ).fetchone()
            if row is not None:
                return _row_to_benchmark_response(row)

        result = run_synthetic_benchmark(conn, triggered_by="api")
    finally:
        conn.close()

    return BenchmarkResponse(**result, disclaimer=MANDATORY_DISCLAIMER)


@router.post("/eval/benchmark/run", response_model=BenchmarkResponse)
def eval_benchmark_run(_operator: dict = Depends(require_operator)) -> BenchmarkResponse:
    conn = get_connection()
    try:
        result = run_synthetic_benchmark(conn, triggered_by="api")
    finally:
        conn.close()

    return BenchmarkResponse(**result, disclaimer=MANDATORY_DISCLAIMER)


@router.get("/operator/audit-log", response_model=OperatorAuditLogResponse)
def get_operator_audit_log(
    limit: int = Query(default=50, ge=1, le=200),
    _operator: dict = Depends(require_operator),
) -> OperatorAuditLogResponse:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT id, session_id, operator_id, action_type, reason_code,
                   reason_note, field_diffs_json, created_at
            FROM operator_audit_log
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        total_count = int(conn.execute("SELECT COUNT(*) FROM operator_audit_log").fetchone()[0])
    finally:
        conn.close()

    return OperatorAuditLogResponse(
        entries=[_audit_row_to_entry(r) for r in rows],
        total_count=total_count,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.get("/operator/insights", response_model=OperatorInsightsResponse)
def get_operator_insights(_operator: dict = Depends(require_operator)) -> OperatorInsightsResponse:
    conn = get_connection()
    try:
        scheme_rows = conn.execute(
            "SELECT scheme_id, name FROM schemes WHERE is_active = 1 ORDER BY scheme_id"
        ).fetchall()
        scheme_counts: dict[str, dict[str, Any]] = {
            r["scheme_id"]: {
                "scheme_id": r["scheme_id"],
                "scheme_name": r["name"],
                "eligible_count": 0,
                "incomplete_count": 0,
                "conflict_count": 0,
            }
            for r in scheme_rows
        }

        sess_rows = conn.execute(
            """
            SELECT mode, is_profile_confirmed, evaluation_results_json, risk_warnings_json
            FROM citizen_sessions
            """
        ).fetchall()

        total_amendments = int(
            conn.execute("SELECT COUNT(*) FROM operator_audit_log").fetchone()[0]
        )
    finally:
        conn.close()

    total_sessions = len(sess_rows)
    citizen_sessions_count = 0
    operator_assisted_count = 0
    confirmed_sessions_count = 0
    open_conflict_sessions = 0
    risk_agg: dict[str, dict[str, Any]] = {}

    for r in sess_rows:
        if r["mode"] == "csc_operator":
            operator_assisted_count += 1
        else:
            citizen_sessions_count += 1

        if r["is_profile_confirmed"]:
            confirmed_sessions_count += 1

        evals = json.loads(r["evaluation_results_json"]) if r["evaluation_results_json"] else []
        if any(e.get("status") == "CONFLICT" for e in evals):
            open_conflict_sessions += 1

        for e in evals:
            s_id = e.get("scheme_id")
            if s_id not in scheme_counts:
                continue
            st = e.get("status")
            if st == "ELIGIBLE":
                scheme_counts[s_id]["eligible_count"] += 1
            elif st == "INCOMPLETE":
                scheme_counts[s_id]["incomplete_count"] += 1
            elif st == "CONFLICT":
                scheme_counts[s_id]["conflict_count"] += 1

        warnings = json.loads(r["risk_warnings_json"]) if r["risk_warnings_json"] else []
        seen_codes: set[str] = set()
        for w in warnings:
            code = str(w.get("risk_code") or "").strip()
            if not code or code in seen_codes:
                continue
            seen_codes.add(code)
            if code not in risk_agg:
                risk_agg[code] = {
                    "code": code,
                    "message": str(w.get("message") or ""),
                    "count": 0,
                }
            risk_agg[code]["count"] += 1

    top_risk_warnings = sorted(
        risk_agg.values(),
        key=lambda item: (-item["count"], item["code"]),
    )

    return OperatorInsightsResponse(
        total_sessions=total_sessions,
        citizen_sessions_count=citizen_sessions_count,
        operator_assisted_count=operator_assisted_count,
        confirmed_sessions_count=confirmed_sessions_count,
        open_conflict_sessions=open_conflict_sessions,
        total_amendments=total_amendments,
        top_risk_warnings=top_risk_warnings,
        scheme_match_counts=list(scheme_counts.values()),
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.get("/operator/rulebook", response_model=OperatorRulebookResponse)
def get_operator_rulebook(_operator: dict = Depends(require_operator)) -> OperatorRulebookResponse:
    conn = get_connection()
    try:
        doc_rows = conn.execute("SELECT * FROM documents_dag").fetchall()
        doc_map = {r["doc_id"]: r for r in doc_rows}
        scheme_rows = conn.execute(
            "SELECT * FROM schemes WHERE is_active = 1 ORDER BY scheme_id"
        ).fetchall()
    finally:
        conn.close()

    schemes_out: list[dict[str, Any]] = []
    for r in scheme_rows:
        clauses = json.loads(r["rules_json"])
        has_discretionary = any(bool(c.get("discretionary", False)) for c in clauses)
        effective_from = r["effective_date"]
        version = f"v{effective_from.replace('-', '.')}"
        req_doc_ids = json.loads(r["required_doc_ids_json"])
        resolved_docs: list[dict[str, Any]] = []
        for doc_id in req_doc_ids:
            d = doc_map.get(doc_id)
            if d is None:
                continue
            resolved_docs.append({
                "doc_id": d["doc_id"],
                "name": d["name"],
                "issuing_office": d["issuing_office"],
                "avg_wait_days": int(d["avg_wait_days"]),
                "fees_inr": int(d["fees_inr"]),
                "validity_days": d["validity_days"],
                "prerequisites": json.loads(d["prerequisites_json"]),
            })

        schemes_out.append({
            "scheme_id": r["scheme_id"],
            "name": r["name"],
            "department": r["department"],
            "category": r["category"],
            "jurisdiction": r["jurisdiction"],
            "version": version,
            "effective_from": effective_from,
            "source_label": r["source_label"],
            "description": r["description"],
            "has_discretionary": has_discretionary,
            "clauses": clauses,
            "required_docs": resolved_docs,
        })

    return OperatorRulebookResponse(
        schemes=schemes_out,
        total_schemes=len(schemes_out),
        disclaimer=MANDATORY_DISCLAIMER,
    )