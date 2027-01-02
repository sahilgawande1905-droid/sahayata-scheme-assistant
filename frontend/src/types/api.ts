export type LanguageCode = 'en' | 'hi' | 'mr';
export type AppMode = 'citizen' | 'csc_operator';
export type Gender = 'female' | 'male' | 'other';
export type MaritalStatus = 'single' | 'married' | 'widow' | 'divorced';
export type ResidenceType = 'rural' | 'urban';
export type Occupation = 'student' | 'farmer' | 'unemployed' | 'salaried' | 'self_employed';
export type SocialCategory = 'SC' | 'ST' | 'OBC' | 'EWS' | 'GENERAL';

export interface CitizenProfile {
  age: number | null;
  gender: Gender | null;
  marital_status: MaritalStatus | null;
  state: string | null;
  residence_type: ResidenceType | null;
  annual_income_inr: number | null;
  bpl_card_holder: boolean | null;
  occupation: Occupation | null;
  social_category: SocialCategory | null;
  attendance_pct: number | null;
  owns_pucca_house: boolean | null;
  gram_sabha_priority: boolean | null;
  owns_cultivable_land: boolean | null;
  income_tax_payer: boolean | null;
  is_pregnant_or_lactating: boolean | null;
  skill_center_enrolled: boolean | null;
  aadhaar_bank_seeded: boolean | null;
  bank_account_status: string | null;
  expired_certificates: string[] | null;
  income_cert_days_old: number | null;
  name_dob_mismatch: boolean | null;
  application_record_id: string | null;
}

export interface IntakeContradiction {
  field: string;
  previous_value: unknown;
  new_value: unknown;
  source_turn: string;
  reason: string;
}

export interface IntakeExtractResponse {
  session_id: string;
  mode: AppMode;
  extracted_profile: CitizenProfile;
  missing_fields: string[];
  follow_up_questions: string[];
  contradictions: IntakeContradiction[];
  ai_mode: 'gemini' | 'fallback';
  requires_confirmation: boolean;
  disclaimer: string;
}

export interface Citation {
  clause_id: string;
  rule_text: string;
  effective_date: string;
  outcome: 'PASS' | 'FAIL' | 'MISSING' | 'CONFLICT';
  discretionary: boolean;
}

export interface ConflictItem {
  field_a: string;
  value_a: unknown;
  field_b: string;
  value_b: unknown;
  reason: string;
}

export interface NearMissGap {
  field: string;
  actual_value: unknown;
  required_condition: string;
  gap_summary: string;
  clause_id: string;
}

export interface FailedClause {
  field: string;
  operator: string;
  actual: unknown;
  expected: unknown;
  is_mutable: boolean;
}

export interface SchemeEvaluation {
  scheme_id: string;
  scheme_name: string;
  jurisdiction: string;
  source_label: string;
  status: 'ELIGIBLE' | 'INELIGIBLE' | 'INCOMPLETE' | 'CONFLICT';
  discretionary: boolean;
  discretionary_flags?: string[];
  citations: Citation[];
  missing_fields: string[];
  conflicts: ConflictItem[];
  near_miss_gaps: NearMissGap[];
  failed_clauses?: FailedClause[];
  plain_language_summary: string;
}

export interface EvaluateRequest {
  session_id: string;
  confirmed: boolean;
  confirmed_profile: Partial<CitizenProfile>;
  scheme_ids?: string[] | null;
  language: LanguageCode;
  mode: AppMode;
  operator_override?: boolean;
}

export interface DraftSessionUpdateRequest {
  extracted_profile?: Partial<CitizenProfile>;
  contradictions?: IntakeContradiction[];
}

export interface OperatorLoginResponse {
  access_token: string;
  token_type: string;
  operator_id: string;
  role: string;
  expires_in: number;
  disclaimer?: string;
}

export interface OperatorMeResponse {
  operator_id: string;
  role: string;
  disclaimer?: string;
}

export interface ReadinessUpdateResponse {
  session_id: string;
  doc_id: string;
  status: DocStatus;
  is_completed: boolean;
  updated_at: string;
  completed_docs?: number;
  total_docs?: number;
  completion_pct?: number;
  remaining_docs?: number;
  critical_path_days?: number;
  already_held_doc_ids?: string[];
  disclaimer?: string;
}

export interface RiskWarning {
  risk_code: string;
  severity: string;
  message: string;
}

export interface EvaluateResponse {
  session_id: string;
  mode: AppMode;
  evaluations: SchemeEvaluation[];
  risk_warnings: RiskWarning[];
  ai_mode: 'gemini' | 'fallback';
  disclaimer: string;
}

export interface DagDoc {
  doc_id: string;
  name: string;
  avg_wait_days: number;
  fees_inr: number;
  prerequisites: string[];
  status: string;
  required_by_schemes: string[];
}

export interface OfficeGroup {
  issuing_office: string;
  docs: DagDoc[];
}

export interface ReadinessDagResponse {
  session_id: string;
  total_unique_docs: number;
  remaining_docs?: number;
  critical_path_days: number;
  critical_path_doc_ids: string[];
  office_groups: OfficeGroup[];
  dag_nodes: {
    doc_id: string;
    name: string;
    avg_wait_days: number;
    held: boolean;
    status?: DocStatus;
    required_by_schemes?: string[];
  }[];
  dag_edges: { from: string; to: string }[];
  disclaimer: string;
}

export type DocStatus = 'PENDING' | 'IN_PROGRESS' | 'OBTAINED' | 'BLOCKED';

export interface ReadinessDocStatus {
  doc_id: string;
  name: string;
  issuing_office: string;
  avg_wait_days: number;
  status: DocStatus;
  is_completed: boolean;
  selected_scheme_ids: string[];
  updated_at: string;
}

export interface ReadinessSessionResponse {
  session_id: string;
  total_docs: number;
  completed_docs: number;
  completion_pct: number;
  documents: ReadinessDocStatus[];
  risk_warnings: RiskWarning[];
  disclaimer: string;
}

export interface ProfileSummary {
  age?: number | null;
  gender?: string | null;
  occupation?: string | null;
  state?: string | null;
  residence_type?: string | null;
}

export interface SessionSummary {
  session_id: string;
  mode: AppMode;
  language: string;
  is_profile_confirmed: boolean;
  profile_summary?: ProfileSummary | null;
  conflict_count?: number;
  eligible_count?: number;
  created_at: string;
  updated_at: string;
}

export interface IntakeMeta {
  missing_fields?: string[];
  follow_up_questions?: string[];
  contradictions?: IntakeContradiction[];
  ai_mode?: 'gemini' | 'fallback' | string;
}

export interface SessionDetailResponse {
  session_id: string;
  mode: AppMode;
  language: string;
  raw_input_text: string | null;
  extracted_profile: Partial<CitizenProfile> | null;
  confirmed_profile: Partial<CitizenProfile> | null;
  is_profile_confirmed: boolean;
  evaluation_results: SchemeEvaluation[] | null;
  intake_meta?: IntakeMeta | null;
  risk_warnings?: RiskWarning[] | null;
  already_held_doc_ids?: string[] | null;
  created_at: string;
  updated_at: string;
  disclaimer: string;
}

export interface PersonaResult {
  persona_id: string;
  description: string;
  expected_statuses: Record<string, string>;
  actual_statuses: Record<string, string>;
  passed: boolean;
  outcome_category?: string | null;
  notes: string;
}

export interface BenchmarkResponse {
  run_id: string;
  created_at: string;
  total_personas: number;
  passed_personas: number;
  failed_personas: number;
  accuracy_pct: number;
  eligibility_accuracy_pct: number;
  checklist_completeness_pct: number;
  uncertain_handling_rate_pct: number;
  matched_checks?: number | null;
  total_checks?: number | null;
  benchmark_version?: string | null;
  persona_results: PersonaResult[];
  disclaimer: string;
}
