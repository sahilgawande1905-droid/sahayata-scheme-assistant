import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getBenchmark, runBenchmark } from '../api/client';
import type { BenchmarkResponse } from '../types/api';
import { formatSampleProfileId } from '../utils/labels';

export const QualityScorecard: React.FC = () => {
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
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load benchmark');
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
      setError(err instanceof Error ? err.message : 'Failed to run benchmark');
    } finally {
      setLoading(false);
    }
  };

  const totalCount = data?.total_personas ?? 12;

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
                {data.eligibility_accuracy_pct}%{' '}
                {t('profilesCount', {
                  passed: data.passed_personas,
                  total: data.total_personas,
                })}
              </span>
              <p className="font-body text-body-sm text-on-surface-subtle">
                {t('accuracySubtext', { count: data.total_personas })}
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
                  <th className="px-lg py-md font-label text-label-md text-on-surface">
                    {t('statusCol')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-subtle font-body text-body-md">
                {data.persona_results.map((row) => (
                  <tr key={row.persona_id}>
                    <td className="px-lg py-md text-on-surface font-label text-label-md">
                      {formatSampleProfileId(row.persona_id, i18n.language)}
                    </td>
                    <td className="px-lg py-md text-on-surface-subtle">{row.description}</td>
                    <td className="px-lg py-md">
                      <span
                        className={
                          row.passed
                            ? 'px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm'
                            : 'px-md py-xs rounded-full bg-coral-surface text-on-coral-surface border border-coral-border font-label text-label-sm'
                        }
                      >
                        {row.passed ? t('passedLabel') : t('failedLabel')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
};
