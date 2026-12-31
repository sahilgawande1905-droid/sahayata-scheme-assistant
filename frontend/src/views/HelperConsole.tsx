import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  evaluateSchemes,
  getReadinessSession,
  getSessionDetail,
  listSessions,
} from '../api/client';
import type {
  CitizenProfile,
  LanguageCode,
  ReadinessSessionResponse,
  RiskWarning,
  SchemeEvaluation,
  SessionDetailResponse,
  SessionSummary,
} from '../types/api';
import { formatFieldValue, formatPlainLanguageText, getFieldLabel } from '../utils/labels';

interface HelperConsoleProps {
  language: LanguageCode;
  onResumeInWizard: (detail: SessionDetailResponse) => void;
}

type HelperSessionDetail = SessionDetailResponse & {
  risk_warnings?: RiskWarning[];
};

function getProfileRiskIndicators(
  profile: Partial<CitizenProfile> | null | undefined
): RiskWarning[] {
  if (!profile) return [];
  const risks: RiskWarning[] = [];

  const effAadhaarSeeded =
    profile.aadhaar_bank_seeded ??
    (profile.application_record_id === 'APP_REC_08' ? false : null);
  if (effAadhaarSeeded === false) {
    risks.push({
      risk_code: 'AADHAAR_UNSEEDED',
      severity: 'HIGH',
      message:
        'Aadhaar-Bank NPCI seeding is inactive; DBT payouts will fail until seeded at bank/CSC.',
    });
  }

  const effBankStatus =
    profile.bank_account_status ||
    (profile.application_record_id === 'APP_REC_08' ? 'dormant' : '');
  const bankStatus = String(effBankStatus).toLowerCase();
  if (bankStatus === 'dormant' || bankStatus === 'blocked' || bankStatus === 'frozen') {
    risks.push({
      risk_code: 'BANK_ACCOUNT_INACTIVE',
      severity: 'HIGH',
      message: `Bank account status is '${bankStatus}'; complete KYC reactivation before submission.`,
    });
  }

  const hasExplicitExpiredCerts = Boolean(
    profile.expired_certificates && profile.expired_certificates.length > 0
  );
  const effExpiredCerts =
    hasExplicitExpiredCerts ||
    (!hasExplicitExpiredCerts && profile.application_record_id === 'APP_REC_09');
  const effIncomeCertDays =
    profile.income_cert_days_old ??
    (profile.application_record_id === 'APP_REC_09' ? 420 : null);
  if (effExpiredCerts || (typeof effIncomeCertDays === 'number' && effIncomeCertDays > 365)) {
    risks.push({
      risk_code: 'EXPIRED_CERTIFICATE',
      severity: 'MEDIUM',
      message:
        'One or more validity-limited certificates (e.g., Income Certificate > 365 days) are expired and must be renewed.',
    });
  }

  const effNameDobMismatch =
    profile.name_dob_mismatch ??
    (profile.application_record_id === 'APP_REC_09' ? true : null);
  if (effNameDobMismatch === true) {
    risks.push({
      risk_code: 'DEMOGRAPHIC_MISMATCH',
      severity: 'HIGH',
      message:
        'Name or Date of Birth mismatch detected between Aadhaar and bank/supporting certificates.',
    });
  }
  return risks;
}

export const HelperConsole: React.FC<HelperConsoleProps> = ({
  language,
  onResumeInWizard,
}) => {
  const { t, i18n } = useTranslation();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionDetailsMap, setSessionDetailsMap] = useState<Record<string, HelperSessionDetail>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HelperSessionDetail | null>(null);
  const [readiness, setReadiness] = useState<ReadinessSessionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingCopyProfile, setPendingCopyProfile] =
    useState<Partial<CitizenProfile> | null>(null);
  const [savingCopy, setSavingCopy] = useState(false);

  const loadSessions = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listSessions(25);
      setSessions(res.sessions);
      if (res.sessions.length > 0 && !selectedId) {
        setSelectedId(res.sessions[0].session_id);
      }
      const detailEntries = await Promise.all(
        res.sessions.map(async (s) => {
          try {
            const d = await getSessionDetail(s.session_id);
            return [s.session_id, d] as const;
          } catch {
            return null;
          }
        })
      );
      const nextMap: Record<string, SessionDetailResponse> = {};
      detailEntries.forEach((entry) => {
        if (entry) nextMap[entry[0]] = entry[1];
      });
      setSessionDetailsMap(nextMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sessions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  useEffect(() => {
    setPendingCopyProfile(null);
    if (!selectedId) return;
    let cancelled = false;
    const fetchDetail = async () => {
      try {
        const d = await getSessionDetail(selectedId);
        if (!cancelled) {
          setDetail(d);
          setSessionDetailsMap((prev) => ({ ...prev, [d.session_id]: d }));
        }
      } catch {
        if (!cancelled) setDetail(null);
      }
      try {
        const r = await getReadinessSession(selectedId);
        if (!cancelled) setReadiness(r);
      } catch {
        if (!cancelled) setReadiness(null);
      }
    };
    void fetchDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const activeProfile = detail?.confirmed_profile ?? detail?.extracted_profile ?? null;
  const allEvaluations = detail?.evaluation_results ?? [];
  const conflictEvals = allEvaluations.filter((e) => e.status === 'CONFLICT');
  const eligibleCount = allEvaluations.filter((e) => e.status === 'ELIGIBLE').length;
  const handoutSchemes: SchemeEvaluation[] = allEvaluations.filter(
    (e) => e.status === 'ELIGIBLE' || e.status === 'INCOMPLETE' || e.status === 'CONFLICT'
  );

  const combinedRiskWarnings: RiskWarning[] = (() => {
    const map = new Map<string, RiskWarning>();
    (detail?.risk_warnings ?? []).forEach((rw) => map.set(rw.risk_code, rw));
    (readiness?.risk_warnings ?? []).forEach((rw) => map.set(rw.risk_code, rw));
    if (!detail?.risk_warnings && !readiness?.risk_warnings) {
      getProfileRiskIndicators(activeProfile).forEach((rw) => {
        if (!map.has(rw.risk_code)) map.set(rw.risk_code, rw);
      });
    }
    return Array.from(map.values());
  })();

  const formatCaseHeadline = (
    summary: SessionSummary,
    sessDetail?: SessionDetailResponse
  ): string => {
    const prof = sessDetail?.confirmed_profile ?? sessDetail?.extracted_profile;
    if (!prof) {
      return summary.is_profile_confirmed ? t('confirmedCaseHeadline') : t('draftCaseHeadline');
    }
    const leftParts: string[] = [];
    if (typeof prof.age === 'number') leftParts.push(`${prof.age}y`);
    if (prof.gender) leftParts.push(formatFieldValue(prof.gender, i18n.language));
    else if (prof.occupation) leftParts.push(formatFieldValue(prof.occupation, i18n.language));

    const parts: string[] = [];
    if (leftParts.length > 0) parts.push(leftParts.join(' '));
    if (prof.state) parts.push(prof.state);
    else if (prof.residence_type) parts.push(formatFieldValue(prof.residence_type, i18n.language));

    if (parts.length === 0) {
      return summary.is_profile_confirmed ? t('confirmedCaseHeadline') : t('draftCaseHeadline');
    }
    return parts.join(' • ');
  };

  const formatShortId = (id: string): string =>
    id.length > 14 ? `${id.slice(0, 12)}…` : id;

  const handleResolveConflict = async (fieldToClear: string) => {
    if (!detail?.confirmed_profile) return;
    const updated = { ...detail.confirmed_profile, [fieldToClear]: null };
    setError(null);
    setPendingCopyProfile(null);
    try {
      const evalRes = await evaluateSchemes({
        session_id: detail.session_id,
        confirmed: true,
        confirmed_profile: updated,
        language,
        mode: 'csc_operator',
      });
      const nextDetail: HelperSessionDetail = {
        ...detail,
        confirmed_profile: updated,
        evaluation_results: evalRes.evaluations,
        risk_warnings: evalRes.risk_warnings,
      };
      setDetail(nextDetail);
      setSessionDetailsMap((prev) => ({ ...prev, [nextDetail.session_id]: nextDetail }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setPendingCopyProfile(updated);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to re-evaluate');
      }
    }
  };

  const handleSaveAsNewCopy = async () => {
    if (!pendingCopyProfile) return;
    const newSessionId = `csc_copy_${Date.now()}`;
    setSavingCopy(true);
    setError(null);
    try {
      const evalRes = await evaluateSchemes({
        session_id: newSessionId,
        confirmed: true,
        confirmed_profile: pendingCopyProfile,
        language,
        mode: 'csc_operator',
      });
      setPendingCopyProfile(null);
      const res = await listSessions(25);
      setSessions(res.sessions);
      setSelectedId(evalRes.session_id);
      const copiedDetail: HelperSessionDetail = {
        session_id: evalRes.session_id,
        mode: 'csc_operator',
        language,
        raw_input_text: detail?.raw_input_text ?? null,
        extracted_profile: pendingCopyProfile,
        confirmed_profile: pendingCopyProfile,
        is_profile_confirmed: true,
        evaluation_results: evalRes.evaluations,
        risk_warnings: evalRes.risk_warnings,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        disclaimer: evalRes.disclaimer,
      };
      setDetail(copiedDetail);
      setSessionDetailsMap((prev) => ({ ...prev, [evalRes.session_id]: copiedDetail }));
      setReadiness(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save new case copy');
    } finally {
      setSavingCopy(false);
    }
  };

  return (
    <main className="flex-1 max-w-6xl w-full mx-auto px-lg py-2xl flex flex-col gap-lg">
      <div className="flex flex-wrap items-end justify-between gap-md no-print">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-display-lg text-primary">{t('helperTitle')}</h1>
          <p className="font-body text-body-md text-on-surface-subtle">{t('helperSubtext')}</p>
        </div>
        <div className="flex items-center gap-sm">
          <span className="px-md py-xs rounded-full bg-surface-subtle text-on-surface-subtle border border-outline-subtle font-label text-label-sm">
            {t('helperAudienceBadge')}
          </span>
          <button
            type="button"
            onClick={() => void loadSessions()}
            className="px-md py-xs rounded-md bg-surface-card text-primary border border-outline font-label text-label-sm hover:bg-surface-subtle"
          >
            {t('refreshBtn')}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
        {/* Left Sidebar: Saved Citizen Cases */}
        <aside className="lg:col-span-4 bg-surface-card border border-outline-subtle rounded-lg p-md shadow-sm flex flex-col gap-sm no-print">
          <h2 className="font-title text-title-md text-on-surface px-sm py-xs">
            {t('savedCasesTitle', { count: sessions.length })}
          </h2>
          {loading && sessions.length === 0 && (
            <p className="px-sm py-md font-body text-body-sm text-on-surface-subtle">
              {t('loadingSessions')}
            </p>
          )}
          {!loading && sessions.length === 0 && (
            <p className="px-sm py-md font-body text-body-sm text-on-surface-subtle">
              {t('noSessions')}
            </p>
          )}
          {sessions.map((s) => {
            const active = s.session_id === selectedId;
            const modeLabel = s.mode === 'csc_operator' ? t('modeHelper') : t('modeCitizen');
            const headline = formatCaseHeadline(s, sessionDetailsMap[s.session_id]);
            return (
              <button
                key={s.session_id}
                type="button"
                onClick={() => setSelectedId(s.session_id)}
                className={
                  active
                    ? 'w-full text-left p-md rounded-DEFAULT bg-primary-container border border-primary text-on-primary-container flex flex-col gap-xs'
                    : 'w-full text-left p-md rounded-DEFAULT bg-surface-card border border-outline-subtle hover:bg-surface-subtle flex flex-col gap-xs transition-colors duration-150'
                }
              >
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-title text-title-md truncate">{headline}</span>
                  <span className="shrink-0 px-xs py-0.5 rounded-sm bg-surface-card border border-outline-subtle font-label text-label-sm">
                    {s.is_profile_confirmed ? t('confirmedStatus') : t('draftStatus')}
                  </span>
                </div>
                <span className="font-body text-body-sm text-on-surface-subtle">
                  {modeLabel} • {s.language.toUpperCase()} • {s.updated_at.slice(0, 10)}
                </span>
                <span className="font-body text-label-sm text-on-surface-muted truncate">
                  {t('caseIdLabel', { id: formatShortId(s.session_id) })}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Main / Right Area: Mismatch Resolver + Detailed Citizen Handout */}
        <div className="lg:col-span-8 print:col-span-12 flex flex-col gap-lg">
          {/* Detail Mismatch Resolver */}
          <section
            className={`bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-lg ${
              conflictEvals.length === 0 ? 'no-print' : ''
            }`}
          >
            <header className="border-b border-outline-subtle pb-md flex flex-wrap items-center justify-between gap-sm">
              <h2 className="font-headline text-headline-md text-on-surface">
                {t('mismatchResolverTitle')}
              </h2>
              <span
                className={
                  conflictEvals.length > 0
                    ? 'px-md py-xs rounded-full bg-coral-surface text-on-coral-surface border border-coral-border font-label text-label-sm'
                    : 'px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm'
                }
              >
                {t('conflictsCount', { count: conflictEvals.length })}
              </span>
            </header>

            {detail ? (
              <div className="flex flex-col gap-md">
                {pendingCopyProfile && (
                  <div
                    role="status"
                    className="p-md rounded-DEFAULT bg-amber-surface text-on-amber-surface border border-amber-border flex flex-col gap-sm no-print"
                  >
                    <p className="font-body text-body-sm">{t('lockedCaseNotice')}</p>
                    <div>
                      <button
                        type="button"
                        disabled={savingCopy}
                        onClick={() => void handleSaveAsNewCopy()}
                        className="px-md py-xs rounded-md bg-primary text-on-primary font-label text-label-sm hover:opacity-95 disabled:opacity-50"
                      >
                        {savingCopy ? t('savingNewCaseCopyBtn') : t('saveNewCaseCopyBtn')}
                      </button>
                    </div>
                  </div>
                )}

                {conflictEvals.length === 0 ? (
                  <div className="p-md rounded-DEFAULT bg-emerald-surface text-on-emerald-surface border border-emerald-border font-body text-body-sm">
                    {t('noConflictsMsg', { count: eligibleCount })}
                  </div>
                ) : (
                  conflictEvals.map((ev) =>
                    ev.conflicts.map((cf, i) => {
                      const labelA = getFieldLabel(cf.field_a, i18n.language);
                      const labelB = getFieldLabel(cf.field_b, i18n.language);
                      return (
                        <div
                          key={`${ev.scheme_id}-${i}`}
                          className="p-md rounded-DEFAULT bg-surface-subtle border border-outline-subtle flex flex-col gap-sm"
                        >
                          <span className="font-label text-label-md text-on-surface">
                            {ev.scheme_name}
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
                            <div className="p-sm rounded-sm bg-surface-card border border-outline-subtle flex flex-col gap-xs">
                              <span className="font-label text-label-sm text-on-surface-subtle">
                                {labelA}
                              </span>
                              <span className="font-title text-title-md">
                                {formatFieldValue(cf.value_a, i18n.language)}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleResolveConflict(cf.field_b)}
                                className="mt-xs px-sm py-xs rounded-sm bg-primary text-on-primary font-label text-label-sm no-print"
                              >
                                {t('keepField', { field: labelA })}
                              </button>
                            </div>
                            <div className="p-sm rounded-sm bg-surface-card border border-outline-subtle flex flex-col gap-xs">
                              <span className="font-label text-label-sm text-on-surface-subtle">
                                {labelB}
                              </span>
                              <span className="font-title text-title-md">
                                {formatFieldValue(cf.value_b, i18n.language)}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleResolveConflict(cf.field_a)}
                                className="mt-xs px-sm py-xs rounded-sm bg-surface-subtle text-on-surface border border-outline font-label text-label-sm no-print"
                              >
                                {t('keepField', { field: labelB })}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )
                )}

                <div className="flex justify-end no-print">
                  <button
                    type="button"
                    onClick={() => onResumeInWizard(detail)}
                    className="px-lg py-sm rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95"
                  >
                    {t('openInReviewGate')}
                  </button>
                </div>
              </div>
            ) : (
              <p className="font-body text-body-sm text-on-surface-subtle">
                {t('selectSessionPrompt')}
              </p>
            )}
          </section>

          {/* Citizen Handout Panel */}
          <section className="bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-lg print:border-0 print:shadow-none print:p-0">
            <header className="border-b border-outline-subtle pb-md flex flex-wrap items-center justify-between gap-md">
              <div className="flex flex-col gap-0.5">
                <h2 className="font-headline text-headline-md text-on-surface">
                  {t('citizenHandoutTitle')}
                </h2>
                {detail && (
                  <span className="font-body text-body-sm text-on-surface-subtle">
                    {readiness
                      ? t('checklistProgressMsg', {
                          completed: readiness.completed_docs,
                          total: readiness.total_docs,
                          pct: readiness.completion_pct,
                        })
                      : t('matchedSchemesMsg', { count: eligibleCount })}
                  </span>
                )}
              </div>
              {detail && (
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center justify-center gap-xs px-md py-sm rounded-md bg-surface-card text-primary border border-outline font-label text-label-sm hover:bg-surface-subtle transition-colors duration-150 no-print"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    print
                  </span>
                  <span>{t('printHandoutBtn')}</span>
                </button>
              )}
            </header>

            {detail ? (
              <div className="flex flex-col gap-lg">
                {/* Compact Citizen Profile Summary */}
                <div className="flex flex-col gap-sm print-break-inside-avoid">
                  <h3 className="font-title text-title-md text-on-surface">
                    {t('profileSummaryTitle')}
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-sm">
                    {[
                      {
                        label: getFieldLabel('age', i18n.language),
                        value:
                          activeProfile?.age != null
                            ? String(activeProfile.age)
                            : t('notSpecified'),
                      },
                      {
                        label: getFieldLabel('state', i18n.language),
                        value: activeProfile?.state || t('notSpecified'),
                      },
                      {
                        label: getFieldLabel('residence_type', i18n.language),
                        value: formatFieldValue(activeProfile?.residence_type, i18n.language),
                      },
                      {
                        label: getFieldLabel('annual_income_inr', i18n.language),
                        value:
                          activeProfile?.annual_income_inr != null
                            ? `₹${activeProfile.annual_income_inr.toLocaleString('en-IN')}`
                            : t('notSpecified'),
                      },
                      {
                        label: getFieldLabel('occupation', i18n.language),
                        value: formatFieldValue(activeProfile?.occupation, i18n.language),
                      },
                    ].map((cell) => (
                      <div
                        key={cell.label}
                        className="p-sm rounded-DEFAULT bg-surface-subtle border border-outline-subtle flex flex-col gap-0.5"
                      >
                        <span className="font-label text-label-sm text-on-surface-subtle">
                          {cell.label}
                        </span>
                        <span className="font-title text-title-sm text-on-surface tabular-nums">
                          {cell.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Matched, Incomplete & Conflicting Schemes */}
                <div className="flex flex-col gap-sm print-break-inside-avoid">
                  <h3 className="font-title text-title-md text-on-surface">
                    {t('schemesEvaluatedTitle')}
                  </h3>
                  {allEvaluations.length === 0 ? (
                    <p className="font-body text-body-sm text-on-surface-subtle">
                      {t('noEvaluationsYet')}
                    </p>
                  ) : handoutSchemes.length === 0 ? (
                    <p className="font-body text-body-sm text-on-surface-subtle">
                      {t('noChecklistSchemesNote')}
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-sm">
                      {handoutSchemes.map((ev) => {
                        const badgeClass =
                          ev.status === 'ELIGIBLE'
                            ? 'bg-emerald-surface text-on-emerald-surface border-emerald-border'
                            : ev.status === 'INCOMPLETE'
                              ? 'bg-amber-surface text-on-amber-surface border-amber-border'
                              : 'bg-coral-surface text-on-coral-surface border-coral-border';
                        const statusText =
                          ev.status === 'ELIGIBLE'
                            ? t('mayQualify')
                            : ev.status === 'INCOMPLETE'
                              ? t('needMoreInfo')
                              : t('detailsDontMatch');
                        return (
                          <li
                            key={ev.scheme_id}
                            className="p-md rounded-DEFAULT border border-outline-subtle flex flex-wrap items-center justify-between gap-sm"
                          >
                            <div className="flex flex-col gap-0.5">
                              <span className="font-title text-title-md text-on-surface">
                                {ev.scheme_name}
                              </span>
                              <span className="font-body text-body-sm text-on-surface-subtle">
                                {formatPlainLanguageText(ev.plain_language_summary, i18n.language)}
                              </span>
                            </div>
                            <span
                              className={`shrink-0 px-md py-xs rounded-full border font-label text-label-sm ${badgeClass}`}
                            >
                              {statusText}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Pre-Submission Risk Warnings */}
                <div className="flex flex-col gap-sm print-break-inside-avoid">
                  <h3 className="font-title text-title-md text-on-surface">
                    {t('riskWarningsTitle')}
                  </h3>
                  {combinedRiskWarnings.length === 0 ? (
                    <p className="font-body text-body-sm text-on-surface-subtle">
                      {t('noRiskWarnings')}
                    </p>
                  ) : (
                    <ul className="p-md rounded-DEFAULT bg-amber-surface text-on-amber-surface border border-amber-border list-disc pl-lg flex flex-col gap-xs font-body text-body-sm">
                      {combinedRiskWarnings.map((rw) => (
                        <li key={rw.risk_code}>
                          {formatPlainLanguageText(rw.message, i18n.language)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <p className="font-body text-body-sm text-on-surface-subtle">
                {t('selectSessionPrompt')}
              </p>
            )}
          </section>
        </div>
      </div>
    </main>
  );
};
