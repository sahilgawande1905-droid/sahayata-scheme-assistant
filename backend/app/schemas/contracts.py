from typing import Any, Literal
from pydantic import BaseModel, Field, StrictBool, StrictFloat, StrictInt

from app.core.config import MANDATORY_DISCLAIMER


class CitizenProfileStrict(BaseModel):
    age: StrictInt | None = Field(default=None, ge=0, le=120)
    gender: Literal["female", "male", "other"] | None = None
    marital_status: Literal["single", "married", "widow", "divorced"] | None = None
    state: str | None = None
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
    bank_account_status: str | None = None
    expired_certificates: list[str] | None = None
    income_cert_days_old: StrictInt | StrictFloat | None = Field(default=None, ge=0)
    name_dob_mismatch: StrictBool | None = None
    application_record_id: str | None = None

    model_config = {"extra": "forbid"}


class IntakeContradictionOut(BaseModel):
    field: str
    previous_value: Any
    new_value: Any
    source_turn: str
    reason: str


class IntakeExtractRequest(BaseModel):
    session_id: str | None = None
    raw_text: str = Field(..., min_length=1)
    language: str = "en"
    mode: Literal["citizen", "csc_operator"] = "citizen"
    existing_profile: CitizenProfileStrict = Field(default_factory=CitizenProfileStrict)


class IntakeExtractResponse(BaseModel):
    session_id: str
    mode: Literal["citizen", "csc_operator"] = "citizen"
    extracted_profile: CitizenProfileStrict
    missing_fields: list[str]
    follow_up_questions: list[str]
    contradictions: list[IntakeContradictionOut] = Field(default_factory=list)
    ai_mode: Literal["gemini", "fallback"] = "fallback"
    requires_confirmation: bool = True
    disclaimer: str = MANDATORY_DISCLAIMER


class EvaluateRequest(BaseModel):
    session_id: str
    confirmed: bool
    confirmed_profile: CitizenProfileStrict
    scheme_ids: list[str] | None = None
    language: str = "en"
    mode: Literal["citizen", "csc_operator"] = "citizen"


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
    session_id: str
    scheme_ids: list[str] = Field(..., min_length=1)
    already_held_doc_ids: list[str] = Field(default_factory=list)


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


class ReadinessDagResponse(BaseModel):
    session_id: str
    total_unique_docs: int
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
    is_completed: bool
    status: Literal["PENDING", "IN_PROGRESS", "OBTAINED", "BLOCKED"] | None = None


class ReadinessUpdateResponse(BaseModel):
    session_id: str
    doc_id: str
    status: Literal["PENDING", "IN_PROGRESS", "OBTAINED", "BLOCKED"]
    is_completed: bool
    updated_at: str
    disclaimer: str = MANDATORY_DISCLAIMER


class SessionSummaryOut(BaseModel):
    session_id: str
    mode: Literal["citizen", "csc_operator"]
    language: str
    is_profile_confirmed: bool
    created_at: str
    updated_at: str


class SessionListResponse(BaseModel):
    sessions: list[SessionSummaryOut]
    disclaimer: str = MANDATORY_DISCLAIMER


class SessionDetailResponse(BaseModel):
    session_id: str
    mode: Literal["citizen", "csc_operator"]
    language: str
    raw_input_text: str | None = None
    extracted_profile: dict[str, Any] | None = None
    confirmed_profile: dict[str, Any] | None = None
    is_profile_confirmed: bool
    evaluation_results: list[dict[str, Any]] | None = None
    created_at: str
    updated_at: str
    disclaimer: str = MANDATORY_DISCLAIMER


class PersonaResultOut(BaseModel):
    persona_id: str
    description: str
    expected_statuses: dict[str, str]
    actual_statuses: dict[str, str]
    passed: bool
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
    persona_results: list[PersonaResultOut]
    disclaimer: str = MANDATORY_DISCLAIMER