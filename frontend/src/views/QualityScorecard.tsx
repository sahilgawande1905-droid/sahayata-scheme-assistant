import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, getBenchmark, runBenchmark } from '../api/client';
import type { BenchmarkResponse, PersonaResult } from '../types/api';
import { formatSampleProfileId } from '../utils/labels';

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

export const QualityScorecard: React.FC<QualityScorecardProps> = ({ onAuthExpired }) => {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<BenchmarkResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await getBenchmark(false);
        if (!cancelled) setData(res);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          onAuthExpired?.();
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to load benchmark');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRerun = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await runBenchmark();
      setData(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onAuthExpired?.();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to run benchmark');
    } finally {
      setLoading(false);
    }
  };

  const totalCount = data?.total_personas ?? 12;
  const schemesPerProfile =
    data && data.persona_results.length > 0
      ? Object.keys(data.persona_results[0].expected_statuses ?? {}).length || 7
      : 7;
  const totalChecks = data?.total_checks ?? totalCount * schemesPerProfile;
  const matchedChecks =
    data?.matched_checks ??
    (data ? Math.round((data.eligibility_accuracy_pct / 100) * totalChecks) : totalChecks);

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

  return (
    <main className="flex-1 max-w-6xl w-full mx-auto px-lg py-2xl flex flex-col gap-lg">
      <div className="flex flex-wrap items-center justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-display-lg text-primary">{t('scorecardTitle')}</h1>
          <p className="font-body text-body-md text-on-surface-subtle">
            {t('scorecardSubtext', { count: totalCount })}
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void handleRerun()}
          className="inline-flex items-center justify-center gap-sm px-lg py-sm rounded-md bg-surface-card text-primary border border-outline font-label text-label-md hover:bg-surface-subtle disabled:opacity-50 transition-colors duration-150"
        >
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            refresh
          </span>
          <span>{loading ? t('runningBtn') : t('runCheckAgainBtn')}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm"
        >
          {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-lg items-stretch">
            <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
              <span className="font-label text-label-md text-on-surface-subtle">
                {t('schemeMatchAccuracy')}
              </span>
              <span className="font-headline text-headline-lg text-emerald tabular-nums">
                {data.eligibility_accuracy_pct}%
              </span>
              <p className="font-body text-body-sm text-on-surface-subtle">
                {t('accuracyChecksSubtext', {
                  matched: matchedChecks,
                  total: totalChecks,
                  count: data.total_personas,
                })}
              </p>
            </article>

            <article className="h-full bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-xs">
              <span className="font-label text-label-md text-on-surface-subtle">
                {t('checklistCompleteness')}
              </span>
              <span className="font-headline text-headline-lg text-emerald tabular-nums">
                {data.checklist_completeness_pct}%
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
                {data.uncertain_handling_rate_pct}%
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
                {data.persona_results.map((row) => {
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
    </main>
  );
};
