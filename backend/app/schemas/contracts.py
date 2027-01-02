from typing import Annotated, Any, Literal
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt

from app.core.config import MANDATORY_DISCLAIMER

SessionIdStr = Annotated[str, Field(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_-]{2,64}$")]
IdentifierStr = Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]{1,64}$")]
LanguageLiteral = Literal["en", "hi", "mr"]
OverrideReasonCode = Literal[
    "VERIFIED_PHYSICAL_DOC",
    "CORRECTED_TYPO",
    "RESOLVED_CONFLICT_WITH_CITIZEN",
    "UPDATED_COUNTER_DETAIL",
]


class CitizenProfileStrict(BaseModel):
    age: StrictInt | None = Field(default=None, ge=0, le=120)
    gender: Literal["female", "male", "other"] | None = None
    marital_status: Literal["single", "married", "widow", "divorced"] | None = None
    state: str | None = Field(default=None, max_length=64)
    residence_type: Literal["rural", "urban"] | None = None
    annual_income_inr: StrictInt | StrictFloat | None = Field(default=None, ge=0)
    bpl_card_holder: StrictBool | None = None
    occupation: Literal["student", "farmer", "unemployed", "salaried", "self_employed"] | None = None
    social_category: Literal["SC", "ST", "OBC", "EWS", "GENERAL"] | None = None
    attendance_pct: StrictInt | StrictFloat | None = Field(default=None, ge=0, le=100)
    owns_pucca_house: StrictBool | None = None
    gram_sabha_priority: StrictBool | None = None
    owns_cultivable_land: StrictBool | None = None
    income_tax_payer: StrictBool | None = None
    is_pregnant_or_lactating: StrictBool | None = None
    skill_center_enrolled: StrictBool | None = None
    aadhaar_bank_seeded: StrictBool | None = None
    bank_account_status: str | None = Field(default=None, max_length=32)
    expired_certificates: list[IdentifierStr] | None = Field(default=None, max_length=25)
    income_cert_days_old: StrictInt | StrictFloat | None = Field(default=None, ge=0)
    name_dob_mismatch: StrictBool | None = None
    application_record_id: IdentifierStr | None = None

    model_config = ConfigDict(extra="forbid")


class IntakeContradictionOut(BaseModel):
    field: str
    previous_value: Any
    new_value: Any
    source_turn: str
    reason: str


class IntakeExtractRequest(BaseModel):
    session_id: SessionIdStr | None = None
    raw_text: str = Field(..., min_length=1, max_length=4000)
    language: LanguageLiteral = "en"
    mode: Literal["citizen", "csc_operator"] = "citizen"
    existing_profile: CitizenProfileStrict = Field(default_factory=CitizenProfileStrict)
    already_held_doc_ids: list[IdentifierStr] | None = Field(default=None, max_length=50)

    model_config = ConfigDict(extra="forbid")


class IntakeExtractResponse(BaseModel):
    session_id: str
    mode: Literal["citizen", "csc_operator"] = "citizen"
    extracted_profile: CitizenProfileStrict
    extracted_field_names: list[str] = Field(default_factory=list)
    detected_held_doc_ids: list[str] = Field(default_factory=list)
    missing_fields: list[str]
    follow_up_questions: list[str]
    contradictions: list[IntakeContradictionOut] = Field(default_factory=list)
    ai_mode: Literal["gemini", "fallback"] = "fallback"
    requires_confirmation: bool = True
    disclaimer: str = MANDATORY_DISCLAIMER


class EvaluateRequest(BaseModel):
    session_id: SessionIdStr
    confirmed: StrictBool
    confirmed_profile: CitizenProfileStrict
    scheme_ids: list[IdentifierStr] | None = Field(default=None, max_length=25)
    language: LanguageLiteral = "en"
    mode: Literal["citizen", "csc_operator"] = "citizen"
    operator_override: StrictBool = False
    override_reason_code: OverrideReasonCode | None = None
    override_reason_note: str | None = Field(default=None, max_length=240)

    model_config = ConfigDict(extra="forbid")


class CitationOut(BaseModel):
    clause_id: str
    rule_text: str
    effective_date: str
    outcome: Literal["PASS", "FAIL", "MISSING", "CONFLICT"]
    discretionary: bool


class ConflictOut(BaseModel):
    field_a: str
    value_a: Any
    field_b: str
    value_b: Any
    reason: str


class NearMissGapOut(BaseModel):
    field: str
    actual_value: Any
    required_condition: str
    gap_summary: str
    clause_id: str


class FailedClauseOut(BaseModel):
    field: str
    operator: str
    actual: Any
    expected: Any
    is_mutable: bool


class SchemeEvaluationOut(BaseModel):
    scheme_id: str
    scheme_name: str
    jurisdiction: str = "central"
    source_label: str = ""
    status: Literal["ELIGIBLE", "INELIGIBLE", "INCOMPLETE", "CONFLICT"]
    discretionary: bool
    citations: list[CitationOut]
    missing_fields: list[str]
    conflicts: list[ConflictOut]
    near_miss_gaps: list[NearMissGapOut] = Field(default_factory=list)
    failed_clauses: list[FailedClauseOut] = Field(default_factory=list)
    plain_language_summary: str


class RiskWarningOut(BaseModel):
    risk_code: str
    severity: str
    message: str


class EvaluateResponse(BaseModel):
    session_id: str
    mode: Literal["citizen", "csc_operator"] = "citizen"
    evaluations: list[SchemeEvaluationOut]
    risk_warnings: list[RiskWarningOut] = Field(default_factory=list)
    ai_mode: Literal["gemini", "fallback"] = "fallback"
    disclaimer: str = MANDATORY_DISCLAIMER


class ReadinessDagRequest(BaseModel):
    session_id: SessionIdStr
    scheme_ids: list[IdentifierStr] = Field(..., min_length=1, max_length=25)
    already_held_doc_ids: list[IdentifierStr] = Field(default_factory=list, max_length=50)

    model_config = ConfigDict(extra="forbid")


class DagDocOut(BaseModel):
    doc_id: str
    name: str
    avg_wait_days: int
    fees_inr: int
    prerequisites: list[str]
    status: str
    required_by_schemes: list[str]


class OfficeGroupOut(BaseModel):
    issuing_office: str
    docs: list[DagDocOut]


class DagNodeOut(BaseModel):
    doc_id: str
    name: str
    avg_wait_days: int
    held: bool
    status: str = "PENDING"
    required_by_schemes: list[str] = Field(default_factory=list)


class ReadinessDagResponse(BaseModel):
    session_id: str
    total_unique_docs: int
    remaining_docs: int = 0
    critical_path_days: int
    critical_path_doc_ids: list[str]
    office_groups: list[OfficeGroupOut]
    dag_nodes: list[DagNodeOut]
    dag_edges: list[dict[str, str]]
    disclaimer: str = MANDATORY_DISCLAIMER


class ReadinessDocStatusOut(BaseModel):
    doc_id: str
    name: str
    issuing_office: str
    avg_wait_days: int
    status: Literal["PENDING", "IN_PROGRESS", "OBTAINED", "BLOCKED"]
    is_completed: bool
    selected_scheme_ids: list[str]
    updated_at: str


class ReadinessSessionResponse(BaseModel):
    session_id: str
    total_docs: int
    completed_docs: int
    completion_pct: float
    documents: list[ReadinessDocStatusOut]
    risk_warnings: list[RiskWarningOut] = Field(default_factory=list)
    disclaimer: str = MANDATORY_DISCLAIMER


class ReadinessUpdateRequest(BaseModel):
    is_completed: StrictBool
    status: Literal["PENDING", "IN_PROGRESS", "OBTAINED", "BLOCKED"] | None = None

    model_config = ConfigDict(extra="forbid")


class ReadinessUpdateResponse(BaseModel):
    session_id: str
    doc_id: str
    status: Literal["PENDING", "IN_PROGRESS", "OBTAINED", "BLOCKED"]
    is_completed: bool
    updated_at: str
    completed_docs: int = 0
    total_docs: int = 0
    completion_pct: float = 0.0
    remaining_docs: int = 0
    critical_path_days: int = 0
    already_held_doc_ids: list[str] = Field(default_factory=list)
    disclaimer: str = MANDATORY_DISCLAIMER


class DraftSessionUpdateRequest(BaseModel):
    extracted_profile: CitizenProfileStrict | None = None
    contradictions: list[dict[str, Any]] | None = None
    already_held_doc_ids: list[IdentifierStr] | None = Field(default=None, max_length=50)

    model_config = ConfigDict(extra="forbid")


class OperatorLoginRequest(BaseModel):
    operator_id: str = Field(..., max_length=128)
    passcode: str = Field(..., max_length=256)

    model_config = ConfigDict(extra="forbid")


class OperatorLoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    operator_id: str
    role: str = "csc_operator"
    expires_in: int
    disclaimer: str = MANDATORY_DISCLAIMER


class OperatorMeResponse(BaseModel):
    operator_id: str
    role: str
    disclaimer: str = MANDATORY_DISCLAIMER


class SessionSummaryOut(BaseModel):
    session_id: str
    mode: Literal["citizen", "csc_operator"]
    language: str
    is_profile_confirmed: bool
    profile_summary: dict[str, Any] | None = None
    conflict_count: int = 0
    eligible_count: int = 0
    created_at: str
    updated_at: str


class SessionListResponse(BaseModel):
    sessions: list[SessionSummaryOut]
    disclaimer: str = MANDATORY_DISCLAIMER


class OperatorAuditDiffOut(BaseModel):
    field: str
    old_value: Any
    new_value: Any


class OperatorAuditEntry(BaseModel):
    id: int
    session_id: str
    operator_id: str
    action_type: str
    reason_code: str
    reason_note: str = ""
    field_diffs: list[OperatorAuditDiffOut]
    created_at: str


class SessionDetailResponse(BaseModel):
    session_id: str
    mode: Literal["citizen", "csc_operator"]
    language: str
    raw_input_text: str | None = None
    extracted_profile: dict[str, Any] | None = None
    confirmed_profile: dict[str, Any] | None = None
    original_confirmed_profile: dict[str, Any] | None = None
    is_profile_confirmed: bool
    evaluation_results: list[dict[str, Any]] | None = None
    intake_meta: dict[str, Any] | None = None
    risk_warnings: list[RiskWarningOut] | None = None
    already_held_doc_ids: list[str] | None = None
    audit_trail: list[OperatorAuditEntry] = Field(default_factory=list)
    created_at: str
    updated_at: str
    disclaimer: str = MANDATORY_DISCLAIMER


class OperatorAuditLogResponse(BaseModel):
    entries: list[OperatorAuditEntry]
    total_count: int = 0
    disclaimer: str = MANDATORY_DISCLAIMER


class RiskWarningInsightOut(BaseModel):
    code: str
    message: str
    count: int


class SchemeMatchInsightOut(BaseModel):
    scheme_id: str
    scheme_name: str
    eligible_count: int
    incomplete_count: int
    conflict_count: int


class OperatorInsightsResponse(BaseModel):
    total_sessions: int
    citizen_sessions_count: int
    operator_assisted_count: int
    confirmed_sessions_count: int
    open_conflict_sessions: int
    total_amendments: int
    top_risk_warnings: list[RiskWarningInsightOut]
    scheme_match_counts: list[SchemeMatchInsightOut]
    disclaimer: str = MANDATORY_DISCLAIMER


class RulebookClauseOut(BaseModel):
    clause_id: str
    field: str
    operator: str
    value: Any
    effective_date: str
    discretionary: bool = False
    rule_text: str


class RulebookDocOut(BaseModel):
    doc_id: str
    name: str
    issuing_office: str
    avg_wait_days: int
    fees_inr: int = 0
    validity_days: int | None = None
    prerequisites: list[str] = Field(default_factory=list)


class RulebookSchemeOut(BaseModel):
    scheme_id: str
    name: str
    department: str
    category: str
    jurisdiction: str
    version: str
    effective_from: str
    source_label: str
    description: str
    has_discretionary: bool
    clauses: list[RulebookClauseOut]
    required_docs: list[RulebookDocOut]


class OperatorRulebookResponse(BaseModel):
    schemes: list[RulebookSchemeOut]
    total_schemes: int = 0
    disclaimer: str = MANDATORY_DISCLAIMER


class PersonaResultOut(BaseModel):
    persona_id: str
    description: str
    expected_statuses: dict[str, str]
    actual_statuses: dict[str, str]
    passed: bool
    outcome_category: str | None = None
    notes: str


class BenchmarkResponse(BaseModel):
    run_id: str
    created_at: str
    total_personas: int
    passed_personas: int
    failed_personas: int
    accuracy_pct: float
    eligibility_accuracy_pct: float = 0.0
    checklist_completeness_pct: float = 0.0
    uncertain_handling_rate_pct: float = 0.0
    matched_checks: int | None = None
    total_checks: int | None = None
    benchmark_version: str | None = None
    persona_results: list[PersonaResultOut]
    disclaimer: str = MANDATORY_DISCLAIMER