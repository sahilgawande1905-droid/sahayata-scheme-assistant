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
  SessionDetailResponse,
  SessionSummary,
} from '../types/api';
import { formatFieldValue, getFieldLabel } from '../utils/labels';

interface HelperConsoleProps {
  language: LanguageCode;
  onResumeInWizard: (detail: SessionDetailResponse) => void;
}

export const HelperConsole: React.FC<HelperConsoleProps> = ({
  language,
  onResumeInWizard,
}) => {
  const { t, i18n } = useTranslation();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SessionDetailResponse | null>(null);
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
        if (!cancelled) setDetail(d);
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

  const conflictEvals = (detail?.evaluation_results ?? []).filter(
    (e) => e.status === 'CONFLICT'
  );
  const eligibleCount = (detail?.evaluation_results ?? []).filter(
    (e) => e.status === 'ELIGIBLE'
  ).length;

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
      setDetail({
        ...detail,
        confirmed_profile: updated,
        evaluation_results: evalRes.evaluations,
      });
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
      setDetail({
        session_id: evalRes.session_id,
        mode: 'csc_operator',
        language,
        raw_input_text: detail?.raw_input_text ?? null,
        extracted_profile: pendingCopyProfile,
        confirmed_profile: pendingCopyProfile,
        is_profile_confirmed: true,
        evaluation_results: evalRes.evaluations,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        disclaimer: evalRes.disclaimer,
      });
      setReadiness(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save new case copy');
    } finally {
      setSavingCopy(false);
    }
  };

  return (
    <main className="flex-1 max-w-6xl w-full mx-auto px-lg py-2xl flex flex-col gap-lg">
      <div className="flex flex-wrap items-end justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-display-lg text-primary">{t('helperTitle')}</h1>
          <p className="font-body text-body-md text-on-surface-subtle">{t('helperSubtext')}</p>
        </div>
        <div className="flex items-center gap-sm no-print">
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
                  <span className="font-title text-title-md truncate">{s.session_id}</span>
                  <span className="px-xs py-0.5 rounded-sm bg-surface-card border border-outline-subtle font-label text-label-sm">
                    {s.is_profile_confirmed ? t('confirmedStatus') : t('draftStatus')}
                  </span>
                </div>
                <span className="font-body text-body-sm text-on-surface-subtle">
                  {modeLabel} • {s.language.toUpperCase()} • {s.updated_at}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Middle: Side-by-Side Detail Mismatch Resolver */}
        <div className="lg:col-span-5 bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-lg">
          <header className="border-b border-outline-subtle pb-md flex items-center justify-between gap-sm">
            <h2 className="font-headline text-headline-md text-on-surface">
              {t('mismatchResolverTitle')}
            </h2>
            <span className="px-md py-xs rounded-full bg-coral-surface text-on-coral-surface border border-coral-border font-label text-label-sm">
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
                        <div className="grid grid-cols-2 gap-sm">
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

              <button
                type="button"
                onClick={() => onResumeInWizard(detail)}
                className="px-lg py-sm rounded-md bg-primary text-on-primary font-label text-label-md hover:opacity-95 no-print"
              >
                {t('openInReviewGate')}
              </button>
            </div>
          ) : (
            <p className="font-body text-body-sm text-on-surface-subtle">
              {t('selectSessionPrompt')}
            </p>
          )}
        </div>

        {/* Right: Quick Handout Action */}
        <div className="lg:col-span-3 bg-surface-card border border-outline-subtle rounded-lg p-md shadow-sm flex flex-col gap-md">
          <h2 className="font-title text-title-lg text-on-surface">
            {t('citizenHandoutTitle')}
          </h2>
          <p className="font-body text-body-sm text-on-surface-subtle">
            {readiness
              ? t('checklistProgressMsg', {
                  completed: readiness.completed_docs,
                  total: readiness.total_docs,
                  pct: readiness.completion_pct,
                })
              : t('matchedSchemesMsg', { count: eligibleCount })}
          </p>
          <button
            type="button"
            onClick={() => window.print()}
            className="w-full inline-flex items-center justify-center gap-xs px-md py-md rounded-md bg-surface-card text-primary border border-outline font-label text-label-sm hover:bg-surface-subtle transition-colors duration-150 no-print"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              print
            </span>
            <span>{t('printHandoutBtn')}</span>
          </button>
        </div>
      </div>
    </main>
  );
};
