import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ReadinessDagResponse, RiskWarning } from '../types/api';

interface Step4VisitPlanProps {
  dag: ReadinessDagResponse;
  riskWarnings: RiskWarning[];
  completedMap: Record<string, boolean>;
  onToggleDoc: (docId: string, nextVal: boolean) => void;
  onBack: () => void;
  error?: string | null;
}

export const Step4VisitPlan: React.FC<Step4VisitPlanProps> = ({
  dag,
  riskWarnings,
  completedMap,
  onToggleDoc,
  onBack,
  error,
}) => {
  const { t } = useTranslation();

  const sharedCertCount = dag.office_groups.reduce(
    (acc, g) => acc + g.docs.filter((d) => d.required_by_schemes.length > 1).length,
    0
  );

  const docNameMap = new Map<string, string>(
    dag.dag_nodes.map((node) => [node.doc_id, node.name])
  );

  return (
    <main className="flex-1 max-w-5xl w-full mx-auto px-lg py-2xl flex flex-col gap-xl">
      <div className="flex flex-wrap items-center justify-between gap-md no-print">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-xs text-primary font-label text-label-md hover:underline"
        >
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            arrow_back
          </span>
          <span>{t('backToMatches')}</span>
        </button>
        <span className="inline-flex items-center gap-xs text-on-surface-subtle font-body text-body-sm">
          <span className="material-symbols-outlined text-body-md text-emerald" aria-hidden="true">
            check_circle
          </span>
          {t('progressSaved')}
        </span>
      </div>

      <section className="flex flex-col gap-md">
        <h1 className="font-headline text-display-lg text-primary text-balance">
          {t('visitPlanHeadline')}
        </h1>
        <div className="p-lg rounded-lg bg-primary text-on-primary print:bg-white print:text-black print:border print:border-black flex flex-wrap items-center justify-between gap-md">
          <span className="font-title text-title-lg tabular-nums">
            {t('visitPlanSummary', {
              count: dag.total_unique_docs,
              days: dag.critical_path_days,
              shared: sharedCertCount,
            })}
          </span>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm no-print"
        >
          {error}
        </div>
      )}

      {riskWarnings.length > 0 && (
        <section
          role="alert"
          className="bg-coral-surface text-on-coral-surface border border-coral-border rounded-lg p-lg flex flex-col gap-md print-break-inside-avoid"
        >
          <div className="flex items-center gap-sm">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              warning
            </span>
            <h2 className="font-title text-title-lg">{t('fixBeforeApply')}</h2>
          </div>
          <ul className="flex flex-col gap-sm pl-lg list-disc font-body text-body-md">
            {riskWarnings.map((rw) => (
              <li key={rw.risk_code}>{rw.message}</li>
            ))}
          </ul>
        </section>
      )}

      {dag.office_groups.map((group, groupIdx) => (
        <section
          key={`${group.issuing_office}-${groupIdx}`}
          className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-lg print-break-inside-avoid"
        >
          <header className="flex flex-wrap items-center justify-between gap-md border-b border-outline-subtle pb-md">
            <div className="flex items-center gap-sm">
              <span className="material-symbols-outlined text-headline-md text-primary" aria-hidden="true">
                account_balance
              </span>
              <h2 className="font-headline text-headline-md text-on-surface">
                {group.issuing_office}
              </h2>
            </div>
            <span className="font-body text-body-sm text-on-surface-subtle">
              {t('officeDocsCount', { count: group.docs.length })}
            </span>
          </header>

          <div className="flex flex-col gap-md">
            {group.docs.map((doc) => {
              const checked =
                completedMap[doc.doc_id] ?? doc.status === 'OBTAINED';
              const readablePrereqs = doc.prerequisites
                .map((pid) => docNameMap.get(pid) ?? pid)
                .join(', ');
              return (
                <label
                  key={doc.doc_id}
                  className="flex items-center justify-between gap-md p-md rounded-DEFAULT border border-outline-subtle hover:bg-surface-subtle cursor-pointer transition-colors duration-150"
                >
                  <div className="flex items-center gap-md">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => onToggleDoc(doc.doc_id, e.target.checked)}
                      className="w-5 h-5 rounded-sm border-outline text-primary focus:ring-primary"
                    />
                    <div className="flex flex-col gap-xs">
                      <div className="flex flex-wrap items-center gap-sm">
                        <span className="font-title text-title-md text-on-surface">
                          {doc.name}
                        </span>
                        <span className="font-body text-body-sm text-on-surface-subtle tabular-nums">
                          {t('waitAndFees', { days: doc.avg_wait_days, fees: doc.fees_inr })}
                        </span>
                      </div>
                      {doc.prerequisites.length > 0 && (
                        <span className="font-body text-body-sm text-on-surface-subtle">
                          {t('requiresFirst', { prereqs: readablePrereqs })}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm">
                    {t('usedForSchemes', { count: doc.required_by_schemes.length })}
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      ))}

      <section className="bg-surface-card border border-outline-subtle rounded-lg p-lg flex flex-wrap items-center justify-between gap-md no-print">
        <div className="flex items-center gap-md">
          <span className="material-symbols-outlined text-headline-md text-primary" aria-hidden="true">
            description
          </span>
          <div className="flex flex-col">
            <span className="font-title text-title-md text-on-surface">
              {t('takePlanTitle')}
            </span>
            <span className="font-body text-body-sm text-on-surface-subtle">
              {t('takePlanSubtext')}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center justify-center gap-sm px-lg py-md rounded-md bg-surface-card text-primary border border-outline font-label text-label-lg hover:bg-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-colors duration-150"
        >
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            print
          </span>
          <span>{t('printChecklistBtn')}</span>
        </button>
      </section>
    </main>
  );
};
