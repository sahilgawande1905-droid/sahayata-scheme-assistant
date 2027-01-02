import json
import re
import secrets
import uuid
from typing import Annotated
from fastapi import APIRouter, Header, HTTPException, Path, Query, Response

from app.core.config import MANDATORY_DISCLAIMER
from app.db.database import get_connection
from app.schemas.contracts import (
    BenchmarkResponse,
    EvaluateRequest,
    EvaluateResponse,
    IntakeExtractRequest,
    IntakeExtractResponse,
    ReadinessDagRequest,
    ReadinessDagResponse,
    ReadinessSessionResponse,
    ReadinessUpdateRequest,
    ReadinessUpdateResponse,
    SessionDetailResponse,
    SessionListResponse,
)
from app.services.ai_intake import redact_pii, run_intake_pipeline, translate_verdicts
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


@router.post("/intake/extract", response_model=IntakeExtractResponse)
async def intake_extract(
    payload: IntakeExtractRequest,
    response: Response,
    x_session_token: str | None = Header(default=None, alias="X-Session-Token"),
) -> IntakeExtractResponse:
    """
    Runs the LangGraph + PydanticAI intake pipeline with automatic deterministic
    fallback on missing key, timeout (>15s), or API/network error.
    """
    session_id = payload.session_id or f"sess_{uuid.uuid4().hex[:10]}"
    existing_dict = payload.existing_profile.model_dump(exclude_unset=True)
    sanitized_raw_text = redact_pii(payload.raw_text)

    conn = get_connection()
    try:
        existing_row = conn.execute(
            "SELECT is_profile_confirmed, session_token FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        existing_token = existing_row["session_token"] if existing_row is not None else None
        token_matches = bool(
            existing_token
            and x_session_token
            and secrets.compare_digest(existing_token, x_session_token)
        )
        if existing_row is not None and existing_row["is_profile_confirmed"] == 1 and not token_matches:
            raise HTTPException(
                status_code=403,
                detail="Confirmed session cannot be overwritten without ownership token.",
            )

        is_unauth_existing_draft = bool(
            existing_row is not None
            and existing_token
            and not token_matches
        )
        session_token = existing_token if existing_token else secrets.token_urlsafe(24)
    finally:
        conn.close()

    result = await run_intake_pipeline(
        raw_text=sanitized_raw_text,
        language=payload.language,
        existing_profile=existing_dict,
    )

    intake_meta = {
        "missing_fields": result["missing_fields"],
        "follow_up_questions": result["follow_up_questions"],
        "contradictions": result["contradictions"],
        "ai_mode": result["ai_mode"],
    }

    if not is_unauth_existing_draft:
        conn = get_connection()
        try:
            cur = conn.execute(
                """
                INSERT INTO citizen_sessions (
                    session_id, mode, language, raw_input_text, extracted_profile_json,
                    is_profile_confirmed, session_token, intake_meta_json
                ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
                ON CONFLICT(session_id) DO UPDATE SET
                    mode = excluded.mode,
                    language = excluded.language,
                    raw_input_text = excluded.raw_input_text,
                    extracted_profile_json = excluded.extracted_profile_json,
                    is_profile_confirmed = 0,
                    intake_meta_json = excluded.intake_meta_json,
                    session_token = COALESCE(citizen_sessions.session_token, excluded.session_token),
                    updated_at = datetime('now')
                WHERE citizen_sessions.is_profile_confirmed = 0
                  AND (
                      citizen_sessions.session_token IS NULL
                      OR citizen_sessions.session_token = excluded.session_token
                  )
                """,
                (
                    session_id,
                    payload.mode,
                    payload.language,
                    sanitized_raw_text,
                    json.dumps(result["extracted_profile"]),
                    session_token,
                    json.dumps(intake_meta),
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

    if not is_unauth_existing_draft:
        response.headers["X-Session-Token"] = session_token
    return IntakeExtractResponse(
        session_id=session_id,
        mode=payload.mode,
        extracted_profile=result["extracted_profile"],
        missing_fields=result["missing_fields"],
        follow_up_questions=result["follow_up_questions"],
        contradictions=result["contradictions"],
        ai_mode=result["ai_mode"],
        requires_confirmation=True,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.post("/evaluate", response_model=EvaluateResponse)
async def evaluate(
    payload: EvaluateRequest,
    response: Response,
    x_session_token: str | None = Header(default=None, alias="X-Session-Token"),
) -> EvaluateResponse:
    if payload.confirmed is not True:
        raise HTTPException(
            status_code=400,
            detail="Profile must be explicitly confirmed by the user (confirmed=true) before evaluation.",
        )

    confirmed_dict = payload.confirmed_profile.model_dump()
    conn = get_connection()
    try:
        existing_row = conn.execute(
            "SELECT is_profile_confirmed, confirmed_profile_json, session_token FROM citizen_sessions WHERE session_id = ?",
            (payload.session_id,),
        ).fetchone()
        existing_token = existing_row["session_token"] if existing_row is not None else None
        token_ok = bool(
            existing_token
            and x_session_token
            and secrets.compare_digest(existing_token, x_session_token)
        )
        if existing_row is not None:
            if existing_row["is_profile_confirmed"] == 1:
                existing_confirmed = (
                    json.loads(existing_row["confirmed_profile_json"])
                    if existing_row["confirmed_profile_json"]
                    else None
                )
                if not token_ok and existing_confirmed != confirmed_dict:
                    raise HTTPException(
                        status_code=409,
                        detail="Confirmed session profile cannot be overwritten without ownership token.",
                    )
                if existing_token and not token_ok:
                    raise HTTPException(
                        status_code=403,
                        detail="Session token required or invalid for evaluation.",
                    )
            elif existing_token and not token_ok:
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

    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO citizen_sessions (
                session_id, mode, language, confirmed_profile_json, is_profile_confirmed,
                evaluation_results_json, risk_warnings_json, session_token
            ) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
                mode = excluded.mode,
                language = excluded.language,
                confirmed_profile_json = excluded.confirmed_profile_json,
                is_profile_confirmed = 1,
                evaluation_results_json = excluded.evaluation_results_json,
                risk_warnings_json = excluded.risk_warnings_json,
                session_token = COALESCE(citizen_sessions.session_token, excluded.session_token),
                updated_at = datetime('now')
            """,
            (
                payload.session_id,
                payload.mode,
                payload.language,
                json.dumps(confirmed_dict),
                json.dumps(evaluations),
                json.dumps(risks),
                session_token,
            ),
        )
        conn.commit()
    finally:
        conn.close()

    if not existing_token or token_ok:
        response.headers["X-Session-Token"] = session_token
    return EvaluateResponse(
        session_id=payload.session_id,
        mode=payload.mode,
        evaluations=evaluations,
        risk_warnings=risks,
        ai_mode=ai_mode,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.post("/readiness/dag", response_model=ReadinessDagResponse)
def readiness_dag(
    payload: ReadinessDagRequest,
    response: Response,
    x_session_token: str | None = Header(default=None, alias="X-Session-Token"),
) -> ReadinessDagResponse:
    conn = get_connection()
    try:
        sess_row = conn.execute(
            "SELECT session_token FROM citizen_sessions WHERE session_id = ?",
            (payload.session_id,),
        ).fetchone()
        existing_token = sess_row["session_token"] if sess_row is not None else None
        if existing_token:
            token_ok = bool(x_session_token) and secrets.compare_digest(existing_token, x_session_token)
            if not token_ok:
                raise HTTPException(
                    status_code=403,
                    detail="Session token required or invalid for readiness checklist.",
                )
            session_token = existing_token
        else:
            session_token = secrets.token_urlsafe(24)

        existing_rows = conn.execute(
            "SELECT doc_id, status FROM readiness_tracker WHERE session_id = ?",
            (payload.session_id,),
        ).fetchall()
        existing_statuses = {r["doc_id"]: r["status"] for r in existing_rows}

        try:
            dag_result = build_readiness_dag(
                conn,
                scheme_ids=payload.scheme_ids,
                already_held_doc_ids=payload.already_held_doc_ids,
                existing_statuses=existing_statuses,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        held_json = json.dumps(payload.already_held_doc_ids)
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
                doc_status = node.get("status", "PENDING")
                is_comp = 1 if doc_status == "OBTAINED" else 0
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

    response.headers["X-Session-Token"] = session_token
    return ReadinessDagResponse(
        session_id=payload.session_id,
        **dag_result,
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.get("/sessions", response_model=SessionListResponse)
def list_sessions(limit: int = Query(default=25, ge=1, le=100)) -> SessionListResponse:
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


@router.get("/sessions/{session_id}", response_model=SessionDetailResponse)
def get_session_detail(session_id: _SESSION_ID_PATH) -> SessionDetailResponse:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT * FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
    finally:
        conn.close()

    if row is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")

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

    return SessionDetailResponse(
        session_id=row["session_id"],
        mode=row["mode"] if row["mode"] in ("citizen", "csc_operator") else "citizen",
        language=row["language"],
        raw_input_text=row["raw_input_text"],
        extracted_profile=json.loads(row["extracted_profile_json"]) if row["extracted_profile_json"] else None,
        confirmed_profile=json.loads(row["confirmed_profile_json"]) if row["confirmed_profile_json"] else None,
        is_profile_confirmed=bool(row["is_profile_confirmed"]),
        evaluation_results=json.loads(row["evaluation_results_json"]) if row["evaluation_results_json"] else None,
        intake_meta=intake_meta,
        risk_warnings=risk_warnings,
        already_held_doc_ids=already_held_doc_ids,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        disclaimer=MANDATORY_DISCLAIMER,
    )


@router.get("/readiness/{session_id}", response_model=ReadinessSessionResponse)
def get_readiness_session(session_id: _SESSION_ID_PATH) -> ReadinessSessionResponse:
    conn = get_connection()
    try:
        sess_row = conn.execute(
            "SELECT confirmed_profile_json FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if sess_row is None:
            raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")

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
    session_id: _SESSION_ID_PATH,
    doc_id: str,
    payload: ReadinessUpdateRequest,
    x_session_token: str | None = Header(default=None, alias="X-Session-Token"),
) -> ReadinessUpdateResponse:
    if not _DOC_ID_RE.fullmatch(doc_id):
        raise HTTPException(
            status_code=404,
            detail=f"Checklist item '{doc_id}' for session '{session_id}' not found.",
        )
    new_status = payload.status or ("OBTAINED" if payload.is_completed else "PENDING")
    is_comp = 1 if (payload.is_completed or new_status == "OBTAINED") else 0

    conn = get_connection()
    try:
        sess_row = conn.execute(
            "SELECT session_token FROM citizen_sessions WHERE session_id = ?",
            (session_id,),
        ).fetchone()
        if sess_row is not None and sess_row["session_token"]:
            token_ok = bool(x_session_token) and secrets.compare_digest(
                sess_row["session_token"], x_session_token
            )
            if not token_ok:
                raise HTTPException(
                    status_code=403,
                    detail="Session token required or invalid for readiness update.",
                )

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
        conn.commit()
        row = conn.execute(
            "SELECT status, is_completed, updated_at FROM readiness_tracker WHERE session_id = ? AND doc_id = ?",
            (session_id, doc_id),
        ).fetchone()
    finally:
        conn.close()

    return ReadinessUpdateResponse(
        session_id=session_id,
        doc_id=doc_id,
        status=row["status"],
        is_completed=bool(row["is_completed"]),
        updated_at=row["updated_at"],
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
def eval_benchmark(run: bool = Query(default=False)) -> BenchmarkResponse:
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
def eval_benchmark_run() -> BenchmarkResponse:
    conn = get_connection()
    try:
        result = run_synthetic_benchmark(conn, triggered_by="api")
    finally:
        conn.close()

    return BenchmarkResponse(**result, disclaimer=MANDATORY_DISCLAIMER)