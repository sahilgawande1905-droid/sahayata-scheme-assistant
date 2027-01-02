import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  buildReadinessDag,
  evaluateSchemes,
  getReadinessSession,
  getSessionDetail,
  listSessions,
  updateReadinessDoc,
} from '../api/client';
import type {
  CitizenProfile,
  DocStatus,
  LanguageCode,
  OverrideReasonCode,
  ReadinessDocStatus,
  ReadinessSessionResponse,
  RiskWarning,
  SchemeEvaluation,
  SessionDetailResponse,
  SessionSummary,
} from '../types/api';
import {
  formatAuditTimestamp,
  formatFieldValue,
  formatPlainLanguageText,
  getFieldLabel,
  getOverrideReasonLabel,
  OVERRIDE_REASON_OPTIONS,
} from '../utils/labels';

interface HelperConsoleProps {
  language: LanguageCode;
  initialSelectedSessionId?: string | null;
  onResumeInWizard: (detail: SessionDetailResponse) => void;
  onAuthExpired?: () => void;
}

const STATUS_PRIORITY: Record<SchemeEvaluation['status'], number> = {
  ELIGIBLE: 0,
  CONFLICT: 1,
  INCOMPLETE: 2,
  INELIGIBLE: 3,
};

function groupDocsByOfficePhase(
  docs: ReadinessDocStatus[]
): { office: string; docs: ReadinessDocStatus[] }[] {
  const groups: { office: string; docs: ReadinessDocStatus[] }[] = [];
  docs.forEach((doc) => {
    const last = groups[groups.length - 1];
    if (last && last.office === doc.issuing_office) {
      last.docs.push(doc);
    } else {
      groups.push({ office: doc.issuing_office, docs: [doc] });
    }
  });
  return groups;
}

export const HelperConsole: React.FC<HelperConsoleProps> = ({
  language,
  initialSelectedSessionId = null,
  onResumeInWizard,
  onAuthExpired,
}) => {
  const { t, i18n } = useTranslation();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedSessionId);
  const [detail, setDetail] = useState<SessionDetailResponse | null>(null);
  const [readiness, setReadiness] = useState<ReadinessSessionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [stagedClears, setStagedClears] = useState<Record<string, boolean>>({});
  const [overrideReasonCode, setOverrideReasonCode] = useState<OverrideReasonCode | ''>('');
  const [overrideReasonNote, setOverrideReasonNote] = useState('');
  const [savingCorrection, setSavingCorrection] = useState(false);
  const [generatingChecklist, setGeneratingChecklist] = useState(false);
  const [updatingDocId, setUpdatingDocId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionsSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  const handlePossibleAuthError = (err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 401) {
      onAuthExpired?.();
      return true;
    }
    return false;
  };

  const loadSessions = async (preferredId?: string | null) => {
    const seq = ++sessionsSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await listSessions(25);
      if (sessionsSeqRef.current !== seq) return;
      setSessions(res.sessions);
      const targetId = preferredId ?? selectedId;
      if (res.sessions.length > 0 && !targetId) {
        setSelectedId(res.sessions[0].session_id);
      }
    } catch (err) {
      if (sessionsSeqRef.current !== seq) return;
      if (handlePossibleAuthError(err)) return;
      setError(err instanceof Error ? err.message : 'Failed to load sessions');
    } finally {
      if (sessionsSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (initialSelectedSessionId) {
      setSelectedId(initialSelectedSessionId);
      void loadSessions(initialSelectedSessionId);
    } else {
      void loadSessions();
    }
    return () => {
      sessionsSeqRef.current += 1;
    };
  }, [initialSelectedSessionId]);

  const loadSelectedCase = async (targetId: string, seq: number, isCancelled?: () => boolean) => {
    setError(null);
    try {
      const d = await getSessionDetail(targetId);
      if (isCancelled?.() || detailSeqRef.current !== seq) return;
      setDetail(d);
    } catch (err) {
      if (isCancelled?.() || detailSeqRef.current !== seq) return;
      if (handlePossibleAuthError(err)) return;
      setDetail(null);
      setError(err instanceof Error ? err.message : 'Failed to load session details');
    }
    try {
      const r = await getReadinessSession(targetId);
      if (isCancelled?.() || detailSeqRef.current !== seq) return;
      setReadiness(r);
    } catch (err) {
      if (isCancelled?.() || detailSeqRef.current !== seq) return;
      if (handlePossibleAuthError(err)) return;
      setReadiness(null);
      if (!(err instanceof ApiError && err.status === 404)) {
        setError(err instanceof Error ? err.message : 'Failed to load readiness progress');
      }
    }
  };

  useEffect(() => {
    setStagedClears({});
    setOverrideReasonCode('');
    setOverrideReasonNote('');
    if (!selectedId) {
      setDetail(null);
      setReadiness(null);
      return;
    }
    let cancelled = false;
    const seq = ++detailSeqRef.current;
    void loadSelectedCase(selectedId, seq, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const activeProfile = detail?.confirmed_profile ?? detail?.extracted_profile ?? null;
  const allEvaluations = detail?.evaluation_results ?? [];
  const conflictEvals = allEvaluations.filter((e) => e.status === 'CONFLICT');
  const eligibleSchemes = allEvaluations.filter((e) => e.status === 'ELIGIBLE');
  const incompleteSchemes = allEvaluations.filter((e) => e.status === 'INCOMPLETE');
  const ineligibleSchemes = allEvaluations.filter((e) => e.status === 'INELIGIBLE');

  const actionableSchemes: SchemeEvaluation[] = [
    ...eligibleSchemes,
    ...conflictEvals,
    ...incompleteSchemes,
  ].sort((a, b) => (STATUS_PRIORITY[a.status] ?? 9) - (STATUS_PRIORITY[b.status] ?? 9));

  const checklistTargetIds =
    eligibleSchemes.length > 0
      ? eligibleSchemes.map((e) => e.scheme_id)
      : incompleteSchemes.map((e) => e.scheme_id);

  const combinedRiskWarnings: RiskWarning[] = (() => {
    const map = new Map<string, RiskWarning>();
    (detail?.risk_warnings ?? []).forEach((rw) => map.set(rw.risk_code, rw));
    (readiness?.risk_warnings ?? []).forEach((rw) => {
      if (!map.has(rw.risk_code)) map.set(rw.risk_code, rw);
    });
    return Array.from(map.values());
  })();

  const officeChecklistGroups = readiness ? groupDocsByOfficePhase(readiness.documents) : [];

  const formatCaseHeadline = (summary: SessionSummary): string => {
    const prof = summary.profile_summary;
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

  const baseProfileForEdit = detail?.confirmed_profile ?? detail?.extracted_profile ?? null;

  const stagedFieldCount = Object.entries(stagedClears).filter(([field, active]) => {
    if (!active || !baseProfileForEdit) return false;
    return baseProfileForEdit[field as keyof CitizenProfile] != null;
  }).length;

  const canSaveAuditedCorrection = Boolean(
    detail &&
      baseProfileForEdit &&
      stagedFieldCount > 0 &&
      (!detail.is_profile_confirmed || overrideReasonCode !== '')
  );

  const handleStageConflictChoice = (keepField: string, clearField: string) => {
    setStagedClears((prev) => {
      const currentlySelected = Boolean(prev[clearField]) && !prev[keepField];
      const next = { ...prev };
      if (currentlySelected) {
        delete next[clearField];
      } else {
        delete next[keepField];
        next[clearField] = true;
      }
      return next;
    });
  };

  const handleSaveAuditedCorrection = async () => {
    if (!detail || !baseProfileForEdit || stagedFieldCount === 0) return;
    if (detail.is_profile_confirmed && !overrideReasonCode) return;

    const updated: Partial<CitizenProfile> = { ...baseProfileForEdit };
    Object.entries(stagedClears).forEach(([field, active]) => {
      if (active) {
        (updated as Record<string, unknown>)[field] = null;
      }
    });

    setSavingCorrection(true);
    setError(null);
    try {
      const trimmedNote = overrideReasonNote.trim();
      await evaluateSchemes({
        session_id: detail.session_id,
        confirmed: true,
        confirmed_profile: updated,
        language,
        mode: 'csc_operator',
        operator_override: true,
        ...(overrideReasonCode ? { override_reason_code: overrideReasonCode } : {}),
        ...(trimmedNote ? { override_reason_note: trimmedNote } : {}),
      });
      setStagedClears({});
      setOverrideReasonCode('');
      setOverrideReasonNote('');
      const seq = ++detailSeqRef.current;
      await Promise.all([
        loadSelectedCase(detail.session_id, seq),
        loadSessions(detail.session_id),
      ]);
    } catch (err) {
      if (handlePossibleAuthError(err)) return;
      setError(err instanceof Error ? err.message : 'Failed to re-evaluate');
    } finally {
      setSavingCorrection(false);
    }
  };

  const handleGenerateChecklist = async () => {
    if (!detail || checklistTargetIds.length === 0) return;
    setGeneratingChecklist(true);
    setError(null);
    try {
      await buildReadinessDag({
        session_id: detail.session_id,
        scheme_ids: checklistTargetIds,
        already_held_doc_ids: detail.already_held_doc_ids ?? [],
      });
      const r = await getReadinessSession(detail.session_id);
      setReadiness(r);
    } catch (err) {
      if (handlePossibleAuthError(err)) return;
      setError(err instanceof Error ? err.message : 'Failed to generate checklist');
    } finally {
      setGeneratingChecklist(false);
    }
  };

  const handleUpdateDocStatus = async (docId: string, nextStatus: DocStatus) => {
    if (!detail) return;
    setUpdatingDocId(docId);
    setError(null);
    try {
      const nextCompleted = nextStatus === 'OBTAINED';
      const res = await updateReadinessDoc(detail.session_id, docId, nextCompleted, nextStatus);
      setReadiness((prev) => {
        if (!prev) return prev;
        const nextDocs = prev.documents.map((doc) =>
          doc.doc_id === docId
            ? {
                ...doc,
                status: res.status,
                is_completed: res.is_completed,
                updated_at: res.updated_at,
              }
            : doc
        );
        const completedCount =
          res.completed_docs ?? nextDocs.filter((d) => d.is_completed).length;
        const totalCount = res.total_docs ?? nextDocs.length;
        const pct =
          res.completion_pct ??
          (totalCount > 0 ? Math.round((completedCount / totalCount) * 10000) / 100 : 0);
        return {
          ...prev,
          completed_docs: completedCount,
          total_docs: totalCount,
          completion_pct: pct,
          documents: nextDocs,
        };
      });
      if (res.already_held_doc_ids) {
        setDetail((prev) =>
          prev ? { ...prev, already_held_doc_ids: res.already_held_doc_ids } : prev
        );
      }
    } catch (err) {
      if (handlePossibleAuthError(err)) return;
      setError(err instanceof Error ? err.message : 'Failed to update document status');
    } finally {
      setUpdatingDocId(null);
    }
  };

  const getStatusLabel = (status: DocStatus): string => {
    switch (status) {
      case 'OBTAINED':
        return t('docStatusObtained');
      case 'IN_PROGRESS':
        return t('docStatusInProgress');
      case 'BLOCKED':
        return t('docStatusBlocked');
      default:
        return t('docStatusPending');
    }
  };

  const getStatusStyle = (status: DocStatus): string => {
    switch (status) {
      case 'OBTAINED':
        return 'bg-emerald-surface text-on-emerald-surface border-emerald-border';
      case 'IN_PROGRESS':
        return 'bg-amber-surface text-on-amber-surface border-amber-border';
      case 'BLOCKED':
        return 'bg-coral-surface text-on-coral-surface border-coral-border';
      default:
        return 'bg-surface-subtle text-on-surface-subtle border-outline-subtle';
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
          className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm no-print"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-lg items-start">
        {/* Left Sidebar: Saved Citizen Cases with Triage Pills */}
        <aside className="bg-surface-card border border-outline-subtle rounded-lg p-md shadow-sm flex flex-col gap-sm no-print">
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
            const headline = formatCaseHeadline(s);
            const conflictCount = s.conflict_count ?? 0;
            const eligibleCount = s.eligible_count ?? 0;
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

                <div className="flex flex-wrap items-center gap-xs">
                  {conflictCount > 0 && (
                    <span className="px-sm py-0.5 rounded-full bg-coral-surface text-on-coral-surface border border-coral-border font-label text-label-sm">
                      {t('triageConflictsPill', { count: conflictCount })}
                    </span>
                  )}
                  {eligibleCount > 0 && (
                    <span className="px-sm py-0.5 rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm">
                      {t('triageEligiblePill', { count: eligibleCount })}
                    </span>
                  )}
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

        {/* Main / Right Area: In-Place Mismatch Resolver + Counter-Ready Citizen Handout */}
        <div className="min-w-0 print:col-span-full flex flex-col gap-lg">
          {/* Detail Mismatch Resolver (Operator Workspace tool, hidden on print) */}
          <section className="bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-lg no-print">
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
                {conflictEvals.length === 0 ? (
                  <div className="p-md rounded-DEFAULT bg-emerald-surface text-on-emerald-surface border border-emerald-border font-body text-body-sm">
                    {t('noConflictsMsg', { count: eligibleSchemes.length })}
                  </div>
                ) : (
                  <div className="flex flex-col gap-md">
                    <p className="font-body text-body-sm text-on-surface-subtle">
                      {t('resolveConflictInstruction')}
                    </p>
                    {conflictEvals.map((ev) =>
                      ev.conflicts.map((cf, i) => {
                        const labelA = getFieldLabel(cf.field_a, i18n.language);
                        const labelB = getFieldLabel(cf.field_b, i18n.language);
                        const keepASelected =
                          Boolean(stagedClears[cf.field_b]) && !stagedClears[cf.field_a];
                        const keepBSelected =
                          Boolean(stagedClears[cf.field_a]) && !stagedClears[cf.field_b];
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
                                <div className="flex items-center justify-between gap-xs">
                                  <span className="font-label text-label-sm text-on-surface-subtle">
                                    {labelA}
                                  </span>
                                  {keepASelected && (
                                    <span className="px-xs py-0.5 rounded-sm bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm">
                                      {t('selectedFixBadge')}
                                    </span>
                                  )}
                                </div>
                                <span className="font-title text-title-md">
                                  {formatFieldValue(cf.value_a, i18n.language)}
                                </span>
                                <button
                                  type="button"
                                  disabled={savingCorrection}
                                  aria-pressed={keepASelected}
                                  onClick={() =>
                                    handleStageConflictChoice(cf.field_a, cf.field_b)
                                  }
                                  className={
                                    keepASelected
                                      ? 'mt-xs px-sm py-xs rounded-sm bg-primary text-on-primary font-label text-label-sm disabled:opacity-50'
                                      : 'mt-xs px-sm py-xs rounded-sm bg-surface-subtle text-on-surface border border-outline font-label text-label-sm hover:bg-primary-container disabled:opacity-50'
                                  }
                                >
                                  {t('keepField', { field: labelA })}
                                </button>
                              </div>
                              <div className="p-sm rounded-sm bg-surface-card border border-outline-subtle flex flex-col gap-xs">
                                <div className="flex items-center justify-between gap-xs">
                                  <span className="font-label text-label-sm text-on-surface-subtle">
                                    {labelB}
                                  </span>
                                  {keepBSelected && (
                                    <span className="px-xs py-0.5 rounded-sm bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm">
                                      {t('selectedFixBadge')}
                                    </span>
                                  )}
                                </div>
                                <span className="font-title text-title-md">
                                  {formatFieldValue(cf.value_b, i18n.language)}
                                </span>
                                <button
                                  type="button"
                                  disabled={savingCorrection}
                                  aria-pressed={keepBSelected}
                                  onClick={() =>
                                    handleStageConflictChoice(cf.field_b, cf.field_a)
                                  }
                                  className={
                                    keepBSelected
                                      ? 'mt-xs px-sm py-xs rounded-sm bg-primary text-on-primary font-label text-label-sm disabled:opacity-50'
                                      : 'mt-xs px-sm py-xs rounded-sm bg-surface-subtle text-on-surface border border-outline font-label text-label-sm hover:bg-primary-container disabled:opacity-50'
                                  }
                                >
                                  {t('keepField', { field: labelB })}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}

                    <div className="p-md rounded-DEFAULT bg-amber-surface text-on-amber-surface border border-amber-border flex flex-col gap-md">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
                        <label className="flex flex-col gap-xs">
                          <span className="font-label text-label-md text-on-surface">
                            {t('reasonForCorrectionLabel')}
                          </span>
                          <select
                            value={overrideReasonCode}
                            onChange={(e) =>
                              setOverrideReasonCode(e.target.value as OverrideReasonCode | '')
                            }
                            className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
                          >
                            <option value="">{t('selectReasonPlaceholder')}</option>
                            {OVERRIDE_REASON_OPTIONS.map((code) => (
                              <option key={code} value={code}>
                                {getOverrideReasonLabel(code, i18n.language)}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="flex flex-col gap-xs">
                          <span className="font-label text-label-md text-on-surface">
                            {t('amendmentNoteLabel')}
                          </span>
                          <input
                            type="text"
                            maxLength={240}
                            value={overrideReasonNote}
                            onChange={(e) => setOverrideReasonNote(e.target.value)}
                            placeholder={t('amendmentNotePlaceholder')}
                            className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
                          />
                        </label>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={savingCorrection || !canSaveAuditedCorrection}
                          onClick={() => void handleSaveAuditedCorrection()}
                          className="px-lg py-sm rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 disabled:opacity-50"
                        >
                          {savingCorrection
                            ? t('savingCorrectionBtn')
                            : t('saveAuditedCorrectionBtn')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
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
                          pct: Math.round(readiness.completion_pct),
                        })
                      : t('matchedSchemesMsg', { count: eligibleSchemes.length })}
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
                {/* Complete 9-Field Citizen Profile Summary */}
                <div className="flex flex-col gap-sm print-break-inside-avoid">
                  <h3 className="font-title text-title-md text-on-surface">
                    {t('profileSummaryTitle')}
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-sm">
                    {[
                      {
                        label: getFieldLabel('age', i18n.language),
                        value:
                          activeProfile?.age != null
                            ? String(activeProfile.age)
                            : t('notSpecified'),
                      },
                      {
                        label: getFieldLabel('gender', i18n.language),
                        value: formatFieldValue(activeProfile?.gender, i18n.language),
                      },
                      {
                        label: getFieldLabel('marital_status', i18n.language),
                        value: formatFieldValue(activeProfile?.marital_status, i18n.language),
                      },
                      {
                        label: getFieldLabel('occupation', i18n.language),
                        value: formatFieldValue(activeProfile?.occupation, i18n.language),
                      },
                      {
                        label: getFieldLabel('residence_type', i18n.language),
                        value: formatFieldValue(activeProfile?.residence_type, i18n.language),
                      },
                      {
                        label: getFieldLabel('state', i18n.language),
                        value: activeProfile?.state || t('notSpecified'),
                      },
                      {
                        label: getFieldLabel('annual_income_inr', i18n.language),
                        value:
                          activeProfile?.annual_income_inr != null
                            ? `₹${activeProfile.annual_income_inr.toLocaleString('en-IN')}`
                            : t('notSpecified'),
                      },
                      {
                        label: getFieldLabel('social_category', i18n.language),
                        value: formatFieldValue(activeProfile?.social_category, i18n.language),
                      },
                      {
                        label: getFieldLabel('bpl_card_holder', i18n.language),
                        value: formatFieldValue(activeProfile?.bpl_card_holder, i18n.language),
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

                {/* Actionable Schemes prominently; Ineligible tucked out of print */}
                <div className="flex flex-col gap-sm print-break-inside-avoid">
                  <h3 className="font-title text-title-md text-on-surface">
                    {t('schemesEvaluatedTitle')}
                  </h3>
                  {allEvaluations.length === 0 ? (
                    <p className="font-body text-body-sm text-on-surface-subtle">
                      {t('noEvaluationsYet')}
                    </p>
                  ) : (
                    <>
                      {actionableSchemes.length === 0 ? (
                        <p className="font-body text-body-sm text-on-surface-subtle">
                          {t('noActionableSchemesMsg')}
                        </p>
                      ) : (
                        <ul className="flex flex-col gap-sm">
                          {actionableSchemes.map((ev) => {
                            const badgeClass =
                              ev.status === 'ELIGIBLE'
                                ? 'bg-emerald-surface text-on-emerald-surface border-emerald-border'
                                : ev.status === 'CONFLICT'
                                  ? 'bg-coral-surface text-on-coral-surface border-coral-border'
                                  : 'bg-amber-surface text-on-amber-surface border-amber-border';
                            const statusText =
                              ev.status === 'ELIGIBLE'
                                ? t('mayQualify')
                                : ev.status === 'CONFLICT'
                                  ? t('detailsDontMatch')
                                  : t('needMoreInfo');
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
                                    {formatPlainLanguageText(
                                      ev.plain_language_summary,
                                      i18n.language
                                    )}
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

                      {ineligibleSchemes.length > 0 && (
                        <details className="no-print print:hidden border border-outline-subtle rounded-DEFAULT bg-surface-subtle p-md">
                          <summary className="cursor-pointer font-label text-label-md text-on-surface-subtle hover:text-on-surface">
                            {t('otherCheckedSchemesToggle', {
                              count: ineligibleSchemes.length,
                            })}
                          </summary>
                          <ul className="mt-md flex flex-col gap-sm">
                            {ineligibleSchemes.map((ev) => (
                              <li
                                key={ev.scheme_id}
                                className="p-md rounded-DEFAULT bg-surface-card border border-slate-border flex flex-wrap items-center justify-between gap-sm"
                              >
                                <div className="flex flex-col gap-0.5">
                                  <span className="font-title text-title-sm text-on-surface">
                                    {ev.scheme_name}
                                  </span>
                                  <span className="font-body text-body-sm text-on-surface-subtle">
                                    {formatPlainLanguageText(
                                      ev.plain_language_summary,
                                      i18n.language
                                    )}
                                  </span>
                                </div>
                                <span className="shrink-0 px-md py-xs rounded-full border bg-slate-surface text-on-slate-surface border-slate-border font-label text-label-sm">
                                  {t('notEligibleYet')}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </>
                  )}
                </div>

                {/* Embedded Office-by-Office Document Checklist */}
                <div className="flex flex-col gap-sm print-break-inside-avoid">
                  <div className="flex flex-wrap items-center justify-between gap-sm">
                    <h3 className="font-title text-title-md text-on-surface">
                      {t('officeChecklistSectionTitle')}
                    </h3>
                    {readiness && (
                      <span className="font-label text-label-sm text-on-surface-subtle tabular-nums">
                        {readiness.completed_docs}/{readiness.total_docs} (
                        {Math.round(readiness.completion_pct)}%)
                      </span>
                    )}
                  </div>

                  {readiness && readiness.documents.length > 0 ? (
                    <div className="flex flex-col gap-md">
                      <div
                        className="w-full h-2.5 rounded-full bg-surface-subtle border border-outline-subtle overflow-hidden"
                        role="progressbar"
                        aria-label={t('checklistProgressBarAria')}
                        aria-valuenow={Math.round(readiness.completion_pct)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="h-full bg-emerald transition-all duration-150"
                          style={{
                            width: `${Math.min(100, Math.max(0, readiness.completion_pct))}%`,
                          }}
                        />
                      </div>

                      <div className="flex flex-col gap-md">
                        {officeChecklistGroups.map((group, idx) => (
                          <div
                            key={`${group.office}-${idx}`}
                            className="p-md rounded-DEFAULT border border-outline-subtle flex flex-col gap-sm print-break-inside-avoid"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-sm border-b border-outline-subtle pb-xs">
                              <span className="font-title text-title-sm text-primary">
                                {group.office}
                              </span>
                              <span className="font-body text-label-sm text-on-surface-muted">
                                {t('officeDocsCount', { count: group.docs.length })}
                              </span>
                            </div>

                            <ul className="flex flex-col gap-xs">
                              {group.docs.map((doc) => (
                                <li
                                  key={doc.doc_id}
                                  className="py-xs flex flex-wrap items-center justify-between gap-sm"
                                >
                                  <div className="flex flex-col">
                                    <span className="font-body text-body-md text-on-surface">
                                      {doc.name}
                                    </span>
                                    <span className="font-body text-label-sm text-on-surface-muted tabular-nums">
                                      {t('waitDaysShort', { days: doc.avg_wait_days })}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-xs shrink-0">
                                    <select
                                      aria-label={`${doc.name} ${t('docStatusLabel')}`}
                                      disabled={updatingDocId === doc.doc_id}
                                      value={doc.status}
                                      onChange={(e) =>
                                        void handleUpdateDocStatus(
                                          doc.doc_id,
                                          e.target.value as DocStatus
                                        )
                                      }
                                      className={`no-print px-sm py-xs rounded-full border font-label text-label-sm focus:outline-none focus:ring-2 focus:ring-primary-container disabled:opacity-50 ${getStatusStyle(
                                        doc.status
                                      )}`}
                                    >
                                      <option value="PENDING">{t('docStatusPending')}</option>
                                      <option value="IN_PROGRESS">
                                        {t('docStatusInProgress')}
                                      </option>
                                      <option value="OBTAINED">{t('docStatusObtained')}</option>
                                      <option value="BLOCKED">{t('docStatusBlocked')}</option>
                                    </select>
                                    <span
                                      className={`hidden print:inline-flex px-sm py-xs rounded-full border font-label text-label-sm ${getStatusStyle(
                                        doc.status
                                      )}`}
                                    >
                                      {getStatusLabel(doc.status)}
                                    </span>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : checklistTargetIds.length > 0 ? (
                    <div className="p-md rounded-DEFAULT bg-surface-subtle border border-outline-subtle flex flex-wrap items-center justify-between gap-md no-print">
                      <p className="font-body text-body-sm text-on-surface-subtle">
                        {t('noChecklistYetPrompt')}
                      </p>
                      <button
                        type="button"
                        disabled={generatingChecklist}
                        onClick={() => void handleGenerateChecklist()}
                        className="px-md py-sm rounded-md bg-primary text-on-primary font-label text-label-sm hover:opacity-95 disabled:opacity-50"
                      >
                        {generatingChecklist
                          ? t('generatingChecklistBtn')
                          : t('generateChecklistBtn')}
                      </button>
                    </div>
                  ) : (
                    <p className="font-body text-body-sm text-on-surface-subtle">
                      {t('noChecklistForIneligibleMsg')}
                    </p>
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

                {/* Operator Amendments & Accountability Log (Visible on Screen and Print) */}
                {detail.audit_trail && detail.audit_trail.length > 0 && (
                  <div className="flex flex-col gap-sm print-break-inside-avoid border-t border-outline-subtle pt-md">
                    <div className="flex flex-col gap-0.5">
                      <h3 className="font-title text-title-md text-on-surface">
                        {t('handoutAuditTitle')}
                      </h3>
                      <p className="font-body text-body-sm text-on-surface-subtle">
                        {t('originalSubmissionPreservedNote')}
                      </p>
                    </div>
                    <ul className="flex flex-col gap-sm">
                      {detail.audit_trail.map((entry) => (
                        <li
                          key={entry.id}
                          className="p-md rounded-DEFAULT bg-surface-subtle border border-outline-subtle flex flex-col gap-xs print-break-inside-avoid"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-xs">
                            <span className="font-label text-label-md text-on-surface">
                              {t('amendedByOperatorLine', {
                                operator: entry.operator_id,
                                time: formatAuditTimestamp(entry.created_at, i18n.language),
                              })}
                            </span>
                            <span className="px-sm py-0.5 rounded-full bg-surface-card border border-outline-subtle font-label text-label-sm text-on-surface">
                              {getOverrideReasonLabel(entry.reason_code, i18n.language)}
                            </span>
                          </div>
                          {entry.reason_note && (
                            <p className="font-body text-body-sm text-on-surface-subtle">
                              {t('amendmentNoteLine', { note: entry.reason_note })}
                            </p>
                          )}
                          <ul className="flex flex-col gap-0.5 pl-md list-disc font-body text-body-sm text-on-surface">
                            {entry.field_diffs.map((diff, idx) => (
                              <li key={`${entry.id}-diff-${idx}`}>
                                <span className="font-label">
                                  {getFieldLabel(diff.field, i18n.language)}
                                </span>
                                : {formatFieldValue(diff.old_value, i18n.language)} →{' '}
                                {formatFieldValue(diff.new_value, i18n.language)}
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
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
