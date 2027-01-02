import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  getBenchmark,
  getOperatorAuditLog,
  getOperatorInsights,
  getOperatorRulebook,
  runBenchmark,
} from '../api/client';
import type {
  BenchmarkResponse,
  OperatorAuditEntry,
  OperatorInsightsResponse,
  OperatorRulebookResponse,
  PersonaResult,
} from '../types/api';
import {
  formatAuditTimestamp,
  formatFieldValue,
  formatPlainLanguageText,
  formatSampleProfileId,
  getFieldLabel,
  getOverrideReasonLabel,
} from '../utils/labels';

type AuditSubTab = 'accountability' | 'insights' | 'integrity';
type ScenarioOutcome = 'eligible' | 'near_miss' | 'incomplete' | 'conflict' | 'risk_flagged';

interface QualityScorecardProps {
  onAuthExpired?: () => void;
}

function getScenarioOutcome(row: PersonaResult): ScenarioOutcome {
  switch (row.outcome_category) {
    case 'Eligible':
      return 'eligible';
    case 'Risk Flagged':
      return 'risk_flagged';
    case 'Conflict':
      return 'conflict';
    case 'Incomplete':
      return 'incomplete';
    case 'Near-Miss':
      return 'near_miss';
    default: {
      const statuses = Object.values(row.expected_statuses ?? row.actual_statuses);
      if (statuses.includes('CONFLICT')) return 'conflict';
      if (statuses.includes('ELIGIBLE')) return 'eligible';
      if (statuses.includes('INCOMPLETE')) return 'incomplete';
      return 'near_miss';
    }
  }
}

function formatClauseValue(val: unknown, lang: string): string {
  if (Array.isArray(val)) {
    if (val.length === 2 && typeof val[0] === 'number' && typeof val[1] === 'number') {
      return `${val[0]}–${val[1]}`;
    }
    return val.map((item) => formatFieldValue(item, lang)).join(', ');
  }
  return formatFieldValue(val, lang);
}

export const QualityScorecard: React.FC<QualityScorecardProps> = ({ onAuthExpired }) => {
  const { t, i18n } = useTranslation();
  const [activeTab, setActiveTab] = useState<AuditSubTab>('accountability');

  // Sub-tab 1: Accountability Log
  const [auditEntries, setAuditEntries] = useState<OperatorAuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Sub-tab 2: Counter Insights & Rulebook
  const [insights, setInsights] = useState<OperatorInsightsResponse | null>(null);
  const [rulebook, setRulebook] = useState<OperatorRulebookResponse | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [rulebookSearch, setRulebookSearch] = useState('');
  const [expandedSchemes, setExpandedSchemes] = useState<Record<string, boolean>>({});

  // Sub-tab 3: Engine Integrity Check
  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);
  const [benchmarkLoading, setBenchmarkLoading] = useState(false);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);

  const handleAuth = (err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 401) {
      onAuthExpired?.();
      return true;
    }
    return false;
  };

  const loadAuditLog = async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await getOperatorAuditLog(50);
      setAuditEntries(res.entries);
    } catch (err) {
      if (handleAuth(err)) return;
      setAuditError(err instanceof Error ? err.message : 'Failed to load accountability log');
    } finally {
      setAuditLoading(false);
    }
  };

  const loadInsightsAndRulebook = async () => {
    setInsightsLoading(true);
    setInsightsError(null);
    try {
      const [insRes, rbRes] = await Promise.all([
        getOperatorInsights(),
        getOperatorRulebook(),
      ]);
      setInsights(insRes);
      setRulebook(rbRes);
    } catch (err) {
      if (handleAuth(err)) return;
      setInsightsError(
        err instanceof Error ? err.message : 'Failed to load insights and rulebook'
      );
    } finally {
      setInsightsLoading(false);
    }
  };

  const loadBenchmark = async () => {
    setBenchmarkLoading(true);
    setBenchmarkError(null);
    try {
      const res = await getBenchmark(false);
      setBenchmark(res);
    } catch (err) {
      if (handleAuth(err)) return;
      setBenchmarkError(err instanceof Error ? err.message : 'Failed to load benchmark');
    } finally {
      setBenchmarkLoading(false);
    }
  };

  const handleRerunBenchmark = async () => {
    setBenchmarkLoading(true);
    setBenchmarkError(null);
    try {
      const res = await runBenchmark();
      setBenchmark(res);
    } catch (err) {
      if (handleAuth(err)) return;
      setBenchmarkError(err instanceof Error ? err.message : 'Failed to run benchmark');
    } finally {
      setBenchmarkLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'accountability') {
      void loadAuditLog();
    } else if (activeTab === 'insights') {
      void loadInsightsAndRulebook();
    } else if (activeTab === 'integrity' && !benchmark) {
      void loadBenchmark();
    }
  }, [activeTab]);

  const schemeStatsMap = useMemo(() => {
    const map = new Map<
      string,
      { eligible_count: number; incomplete_count: number; conflict_count: number }
    >();
    insights?.scheme_match_counts.forEach((s) => {
      map.set(s.scheme_id, {
        eligible_count: s.eligible_count,
        incomplete_count: s.incomplete_count,
        conflict_count: s.conflict_count,
      });
    });
    return map;
  }, [insights]);

  const filteredSchemes = useMemo(() => {
    const all = rulebook?.schemes ?? [];
    const q = rulebookSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter((s) => {
      const haystack = [
        s.scheme_id,
        s.name,
        s.department,
        s.category,
        s.jurisdiction,
        s.description,
        ...s.clauses.map((c) => `${c.clause_id} ${c.field} ${c.rule_text}`),
        ...s.required_docs.map((d) => `${d.doc_id} ${d.name} ${d.issuing_office}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [rulebook, rulebookSearch]);

  const toggleSchemeExpanded = (schemeId: string) => {
    setExpandedSchemes((prev) => ({ ...prev, [schemeId]: !prev[schemeId] }));
  };

  const totalCount = benchmark?.total_personas ?? 12;
  const schemesPerProfile =
    benchmark && benchmark.persona_results.length > 0
      ? Object.keys(benchmark.persona_results[0].expected_statuses ?? {}).length || 7
      : 7;
  const totalChecks = benchmark?.total_checks ?? totalCount * schemesPerProfile;
  const matchedChecks =
    benchmark?.matched_checks ??
    (benchmark ? Math.round((benchmark.eligibility_accuracy_pct / 100) * totalChecks) : totalChecks);

  const outcomePill = (outcome: ScenarioOutcome) => {
    switch (outcome) {
      case 'eligible':
        return {
          label: t('outcomeEligible'),
          cls: 'bg-emerald-surface text-on-emerald-surface border-emerald-border',
        };
      case 'near_miss':
        return {
          label: t('outcomeNearMiss'),
          cls: 'bg-slate-surface text-on-slate-surface border-slate-border',
        };
      case 'incomplete':
        return {
          label: t('outcomeIncomplete'),
          cls: 'bg-amber-surface text-on-amber-surface border-amber-border',
        };
      case 'conflict':
        return {
          label: t('outcomeConflict'),
          cls: 'bg-coral-surface text-on-coral-surface border-coral-border',
        };
      case 'risk_flagged':
        return {
          label: t('outcomeRiskFlagged'),
          cls: 'bg-amber-surface text-on-amber-surface border-amber-border',
        };
    }
  };

  const subTabBtn = (tab: AuditSubTab, label: string) => {
    const active = activeTab === tab;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={active}
        onClick={() => setActiveTab(tab)}
        className={
          active
            ? 'px-lg py-sm rounded-md bg-primary text-on-primary font-label text-label-md transition-colors duration-150'
            : 'px-lg py-sm rounded-md bg-surface-card text-on-surface-subtle border border-outline-subtle hover:bg-surface-subtle font-label text-label-md transition-colors duration-150'
        }
      >
        {label}
      </button>
    );
  };

  return (
    <main className="flex-1 max-w-6xl w-full mx-auto px-lg py-2xl flex flex-col gap-lg">
      <div className="flex flex-wrap items-center justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-display-lg text-primary">{t('scorecardTitle')}</h1>
          <p className="font-body text-body-md text-on-surface-subtle">
            {t('ruleAuditSubtitle')}
          </p>
        </div>
      </div>

      <div role="tablist" aria-label={t('scorecardTitle')} className="flex flex-wrap gap-sm">
        {subTabBtn('accountability', t('tabAccountabilityLog'))}
        {subTabBtn('insights', t('tabCounterInsightsRulebook'))}
        {subTabBtn('integrity', t('tabEngineIntegrityCheck'))}
      </div>

      {/* Sub-Tab 1: Accountability Log */}
      {activeTab === 'accountability' && (
        <section className="flex flex-col gap-md">
          <div className="flex flex-wrap items-center justify-between gap-md">
            <h2 className="font-headline text-headline-md text-on-surface">
              {t('tabAccountabilityLog')}
            </h2>
            <button
              type="button"
              disabled={auditLoading}
              onClick={() => void loadAuditLog()}
              className="inline-flex items-center gap-xs px-md py-xs rounded-md bg-surface-card text-primary border border-outline font-label text-label-sm hover:bg-surface-subtle disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                refresh
              </span>
              <span>{t('refreshBtn')}</span>
            </button>
          </div>

          {auditError && (
            <div
              role="alert"
              className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm"
            >
              {auditError}
            </div>
          )}

          {auditLoading && auditEntries.length === 0 ? (
            <p className="font-body text-body-md text-on-surface-subtle">
              {t('loadingAuditLog')}
            </p>
          ) : auditEntries.length === 0 ? (
            <div className="bg-surface-card border border-outline-subtle rounded-lg p-xl text-center">
              <p className="font-body text-body-md text-on-surface-subtle">
                {t('noAuditEntriesMsg')}
              </p>
            </div>
          ) : (
            <div className="bg-surface-card border border-outline-subtle rounded-lg shadow-sm overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-outline-subtle bg-surface-subtle">
                    <th className="px-lg py-md font-label text-label-md text-on-surface whitespace-nowrap">
                      {t('auditColTimestamp')}
                    </th>
                    <th className="px-lg py-md font-label text-label-md text-on-surface whitespace-nowrap">
                      {t('auditColSessionId')}
                    </th>
                    <th className="px-lg py-md font-label text-label-md text-on-surface whitespace-nowrap">
                      {t('auditColOperator')}
                    </th>
                    <th className="px-lg py-md font-label text-label-md text-on-surface">
                      {t('auditColReason')}
                    </th>
                    <th className="px-lg py-md font-label text-label-md text-on-surface">
                      {t('auditColFieldChanges')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-subtle font-body text-body-sm">
                  {auditEntries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-lg py-md text-on-surface-subtle whitespace-nowrap align-top tabular-nums">
                        {formatAuditTimestamp(entry.created_at, i18n.language)}
                      </td>
                      <td className="px-lg py-md text-on-surface font-label whitespace-nowrap align-top">
                        {entry.session_id}
                      </td>
                      <td className="px-lg py-md text-on-surface whitespace-nowrap align-top">
                        {entry.operator_id}
                      </td>
                      <td className="px-lg py-md text-on-surface align-top">
                        <div className="flex flex-col gap-0.5">
                          <span className="font-label">
                            {getOverrideReasonLabel(entry.reason_code, i18n.language)}
                          </span>
                          {entry.reason_note && (
                            <span className="text-on-surface-subtle">{entry.reason_note}</span>
                          )}
                        </div>
                      </td>
                      <td className="px-lg py-md text-on-surface align-top">
                        <ul className="flex flex-col gap-0.5">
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Sub-Tab 2: Counter Insights & Rulebook */}
      {activeTab === 'insights' && (
        <section className="flex flex-col gap-lg">
          <div className="flex flex-wrap items-center justify-between gap-md">
            <h2 className="font-headline text-headline-md text-on-surface">
              {t('tabCounterInsightsRulebook')}
            </h2>
            <button
              type="button"
              disabled={insightsLoading}
              onClick={() => void loadInsightsAndRulebook()}
              className="inline-flex items-center gap-xs px-md py-xs rounded-md bg-surface-card text-primary border border-outline font-label text-label-sm hover:bg-surface-subtle disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                refresh
              </span>
              <span>{t('refreshBtn')}</span>
            </button>
          </div>

          {insightsError && (
            <div
              role="alert"
              className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm"
            >
              {insightsError}
            </div>
          )}

          {insightsLoading && !insights && !rulebook && (
            <p className="font-body text-body-md text-on-surface-subtle">
              {t('loadingInsightsRulebook')}
            </p>
          )}

          {insights && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-md items-stretch">
                <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface-subtle">
                    {t('kpiTotalCases')}
                  </span>
                  <span className="font-headline text-headline-lg text-primary tabular-nums">
                    {insights.total_sessions}
                  </span>
                </article>

                <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface-subtle">
                    {t('kpiWalkInAssisted')}
                  </span>
                  <span className="font-headline text-headline-lg text-primary tabular-nums">
                    {insights.operator_assisted_count}
                  </span>
                </article>

                <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface-subtle">
                    {t('kpiOpenConflicts')}
                  </span>
                  <span className="font-headline text-headline-lg text-coral tabular-nums">
                    {insights.open_conflict_sessions}
                  </span>
                </article>

                <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface-subtle">
                    {t('kpiAuditedAmendments')}
                  </span>
                  <span className="font-headline text-headline-lg text-emerald tabular-nums">
                    {insights.total_amendments}
                  </span>
                </article>
              </div>

              <div className="bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-md">
                <h3 className="font-title text-title-md text-on-surface">
                  {t('topRejectionRisksTitle')}
                </h3>
                {insights.top_risk_warnings.length === 0 ? (
                  <p className="font-body text-body-sm text-on-surface-subtle">
                    {t('noRejectionRisksLogged')}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-sm">
                    {insights.top_risk_warnings.map((rw) => (
                      <li
                        key={rw.code}
                        className="p-md rounded-DEFAULT bg-amber-surface text-on-amber-surface border border-amber-border flex flex-wrap items-center justify-between gap-sm"
                      >
                        <div className="flex flex-col gap-0.5">
                          <span className="font-label text-label-sm">{rw.code}</span>
                          <span className="font-body text-body-sm">
                            {formatPlainLanguageText(rw.message, i18n.language)}
                          </span>
                        </div>
                        <span className="shrink-0 px-md py-xs rounded-full bg-surface-card text-on-amber-surface border border-amber-border font-label text-label-sm tabular-nums">
                          {t('riskFlaggedCasesCount', { count: rw.count })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          {rulebook && (
            <div className="flex flex-col gap-md">
              <div className="flex flex-wrap items-center justify-between gap-md">
                <h3 className="font-headline text-headline-md text-on-surface">
                  {t('activeRulebookTitle', { count: rulebook.schemes.length })}
                </h3>
                <input
                  type="search"
                  value={rulebookSearch}
                  onChange={(e) => setRulebookSearch(e.target.value)}
                  placeholder={t('rulebookSearchPlaceholder')}
                  className="w-full sm:w-80 px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-sm focus:border-primary focus:ring-2 focus:ring-primary-container"
                />
              </div>

              {filteredSchemes.length === 0 ? (
                <p className="font-body text-body-sm text-on-surface-subtle">
                  {t('noRulebookMatches')}
                </p>
              ) : (
                <div className="flex flex-col gap-md">
                  {filteredSchemes.map((scheme) => {
                    const expanded = Boolean(expandedSchemes[scheme.scheme_id]);
                    const stats = schemeStatsMap.get(scheme.scheme_id);
                    return (
                      <article
                        key={scheme.scheme_id}
                        className="bg-surface-card border border-outline-subtle rounded-lg shadow-sm overflow-hidden"
                      >
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => toggleSchemeExpanded(scheme.scheme_id)}
                          className="w-full p-lg flex flex-wrap items-start justify-between gap-md text-left hover:bg-surface-subtle transition-colors duration-150"
                        >
                          <div className="flex flex-col gap-xs">
                            <div className="flex flex-wrap items-center gap-sm">
                              <span className="font-title text-title-lg text-on-surface">
                                {scheme.name}
                              </span>
                              <span className="px-sm py-0.5 rounded-full bg-slate-surface text-on-slate-surface font-label text-label-sm">
                                {scheme.jurisdiction === 'state'
                                  ? t('stateScheme')
                                  : t('centralScheme')}
                              </span>
                              <span className="px-sm py-0.5 rounded-full bg-surface-subtle text-on-surface-subtle border border-outline-subtle font-label text-label-sm tabular-nums">
                                {t('rulebookVersionLabel', { version: scheme.version })}
                              </span>
                              {scheme.has_discretionary && (
                                <span className="px-sm py-0.5 rounded-full bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-sm">
                                  {t('discretionaryBadge')}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-md font-body text-body-sm text-on-surface-subtle">
                              <span>{scheme.department}</span>
                              <span>{t('effectiveFrom', { date: scheme.effective_from })}</span>
                              {stats && (
                                <span className="tabular-nums">
                                  {t('rulebookSchemeStats', {
                                    eligible: stats.eligible_count,
                                    incomplete: stats.incomplete_count,
                                    conflict: stats.conflict_count,
                                  })}
                                </span>
                              )}
                            </div>
                          </div>
                          <span
                            className="material-symbols-outlined text-title-lg text-primary shrink-0"
                            aria-hidden="true"
                          >
                            {expanded ? 'expand_less' : 'expand_more'}
                          </span>
                        </button>

                        {expanded && (
                          <div className="px-lg pb-lg pt-md border-t border-outline-subtle flex flex-col gap-md">
                            <p className="font-body text-body-sm text-on-surface-subtle">
                              {scheme.description}
                            </p>

                            <div className="flex flex-col gap-xs">
                              <h4 className="font-label text-label-md text-on-surface">
                                {t('rulebookClausesHeading')}
                              </h4>
                              <ul className="flex flex-col gap-xs">
                                {scheme.clauses.map((clause) => (
                                  <li
                                    key={clause.clause_id}
                                    className="p-sm rounded-DEFAULT bg-surface-subtle border border-outline-subtle flex flex-wrap items-center justify-between gap-sm font-body text-body-sm"
                                  >
                                    <div className="flex flex-col gap-0.5">
                                      <span className="text-on-surface">{clause.rule_text}</span>
                                      <span className="text-label-sm text-on-surface-muted">
                                        {getFieldLabel(clause.field, i18n.language)} •{' '}
                                        {clause.operator}{' '}
                                        {formatClauseValue(clause.value, i18n.language)} •{' '}
                                        {clause.clause_id}
                                      </span>
                                    </div>
                                    <span className="text-label-sm text-on-surface-muted tabular-nums">
                                      {t('effectiveFrom', { date: clause.effective_date })}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>

                            <div className="flex flex-col gap-xs">
                              <h4 className="font-label text-label-md text-on-surface">
                                {t('rulebookRequiredDocsHeading')}
                              </h4>
                              <ul className="grid grid-cols-1 md:grid-cols-2 gap-sm">
                                {scheme.required_docs.map((doc) => (
                                  <li
                                    key={doc.doc_id}
                                    className="p-sm rounded-DEFAULT bg-surface-subtle border border-outline-subtle flex flex-col gap-0.5 font-body text-body-sm"
                                  >
                                    <span className="font-label text-on-surface">{doc.name}</span>
                                    <span className="text-on-surface-subtle">
                                      {doc.issuing_office} •{' '}
                                      {t('waitDaysShort', { days: doc.avg_wait_days })} •{' '}
                                      {t('docFeesLabel', { fees: doc.fees_inr })}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Sub-Tab 3: Engine Integrity Check */}
      {activeTab === 'integrity' && (
        <section className="flex flex-col gap-lg">
          <div className="flex flex-wrap items-center justify-between gap-md">
            <p className="font-body text-body-md text-on-surface-subtle">
              {t('scorecardSubtext', { count: totalCount })}
            </p>
            <button
              type="button"
              disabled={benchmarkLoading}
              onClick={() => void handleRerunBenchmark()}
              className="inline-flex items-center justify-center gap-sm px-lg py-sm rounded-md bg-surface-card text-primary border border-outline font-label text-label-md hover:bg-surface-subtle disabled:opacity-50 transition-colors duration-150"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                refresh
              </span>
              <span>
                {benchmarkLoading ? t('runningBtn') : t('runIntegrityCheckBtn')}
              </span>
            </button>
          </div>

          {benchmarkError && (
            <div
              role="alert"
              className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm"
            >
              {benchmarkError}
            </div>
          )}

          {benchmark && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-lg items-stretch">
                <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface-subtle">
                    {t('schemeMatchAccuracy')}
                  </span>
                  <span className="font-headline text-headline-lg text-emerald tabular-nums">
                    {benchmark.eligibility_accuracy_pct}%
                  </span>
                  <p className="font-body text-body-sm text-on-surface-subtle">
                    {t('accuracyChecksSubtext', {
                      matched: matchedChecks,
                      total: totalChecks,
                      count: benchmark.total_personas,
                    })}
                  </p>
                </article>

                <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface-subtle">
                    {t('checklistCompleteness')}
                  </span>
                  <span className="font-headline text-headline-lg text-emerald tabular-nums">
                    {benchmark.checklist_completeness_pct}%
                  </span>
                  <p className="font-body text-body-sm text-on-surface-subtle">
                    {t('checklistCompletenessSubtext')}
                  </p>
                </article>

                <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
                  <span className="font-label text-label-md text-on-surface-subtle">
                    {t('missingConflictHandling')}
                  </span>
                  <span className="font-headline text-headline-lg text-emerald tabular-nums">
                    {benchmark.uncertain_handling_rate_pct}%
                  </span>
                  <p className="font-body text-body-sm text-on-surface-subtle">
                    {t('missingConflictSubtext')}
                  </p>
                </article>
              </div>

              <div className="bg-surface-card border border-outline-subtle rounded-lg shadow-sm overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-outline-subtle bg-surface-subtle">
                      <th className="px-lg py-md font-label text-label-md text-on-surface">
                        {t('sampleProfileCol')}
                      </th>
                      <th className="px-lg py-md font-label text-label-md text-on-surface">
                        {t('whatCheckedCol')}
                      </th>
                      <th className="px-lg py-md font-label text-label-md text-on-surface whitespace-nowrap">
                        {t('expectedOutcomeCol')}
                      </th>
                      <th className="px-lg py-md font-label text-label-md text-on-surface whitespace-nowrap">
                        {t('auditResultCol')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-subtle font-body text-body-md">
                    {benchmark.persona_results.map((row) => {
                      const outcome = outcomePill(getScenarioOutcome(row));
                      return (
                        <tr key={row.persona_id}>
                          <td className="px-lg py-md text-on-surface font-label text-label-md whitespace-nowrap align-top">
                            {formatSampleProfileId(row.persona_id, i18n.language)}
                          </td>
                          <td className="px-lg py-md text-on-surface-subtle align-top">
                            <div>{row.description}</div>
                            {!row.passed && row.notes && (
                              <div className="mt-xs p-sm rounded-sm bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm">
                                {row.notes}
                              </div>
                            )}
                          </td>
                          <td className="px-lg py-md align-top whitespace-nowrap">
                            <span
                              className={`inline-flex px-sm py-0.5 rounded-full border font-label text-label-sm ${outcome.cls}`}
                            >
                              {outcome.label}
                            </span>
                          </td>
                          <td className="px-lg py-md align-top whitespace-nowrap">
                            <span
                              className={
                                row.passed
                                  ? 'inline-flex px-sm py-0.5 rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm'
                                  : 'inline-flex px-sm py-0.5 rounded-full bg-coral-surface text-on-coral-surface border border-coral-border font-label text-label-sm'
                              }
                            >
                              {row.passed ? t('auditPassLabel') : t('auditFailLabel')}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </main>
  );
};
