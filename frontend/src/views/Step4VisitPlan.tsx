import React from 'react';
import { useTranslation } from 'react-i18next';
import type { DocStatus, ReadinessDagResponse, RiskWarning } from '../types/api';
import { formatPlainLanguageText } from '../utils/labels';

interface Step4VisitPlanProps {
  dag: ReadinessDagResponse;
  riskWarnings: RiskWarning[];
  completedMap: Record<string, boolean>;
  docStatusMap: Record<string, DocStatus>;
  heldDocIds: string[];
  loadingDag?: boolean;
  onToggleHeldDoc: (docId: string) => void;
  onToggleDoc: (docId: string, nextVal: boolean) => void;
  onChangeDocStatus: (docId: string, status: DocStatus) => void;
  onBack: () => void;
  error?: string | null;
  showOpenHandoutCta?: boolean;
  onOpenHandout?: () => void;
}

export const Step4VisitPlan: React.FC<Step4VisitPlanProps> = ({
  dag,
  riskWarnings,
  completedMap,
  docStatusMap,
  heldDocIds,
  loadingDag = false,
  onToggleHeldDoc,
  onToggleDoc,
  onChangeDocStatus,
  onBack,
  error,
  showOpenHandoutCta = false,
  onOpenHandout,
}) => {
  const { t, i18n } = useTranslation();

  const criticalPathSet = new Set(dag.critical_path_doc_ids);
  const heldSet = new Set(heldDocIds);
  const dagNodeStatusMap = new Map<string, string>(
    dag.dag_nodes.map((node) => [node.doc_id, node.status ?? (node.held ? 'OBTAINED' : 'PENDING')])
  );

  const isDocSatisfied = (docId: string): boolean => {
    if (heldSet.has(docId)) return true;
    const status =
      docStatusMap[docId] ??
      (completedMap[docId] ? 'OBTAINED' : dagNodeStatusMap.get(docId));
    return status === 'OBTAINED';
  };

  const sharedCertCount = dag.office_groups.reduce(
    (acc, g) =>
      acc +
      g.docs.filter((d) => d.required_by_schemes.length > 1 && !isDocSatisfied(d.doc_id)).length,
    0
  );

  const docNameMap = new Map<string, string>(
    dag.dag_nodes.map((node) => [node.doc_id, node.name])
  );

  const incomingPrereqsByDoc = new Map<string, string[]>();
  dag.dag_edges.forEach((edge) => {
    const list = incomingPrereqsByDoc.get(edge.to) ?? [];
    if (!list.includes(edge.from)) {
      list.push(edge.from);
    }
    incomingPrereqsByDoc.set(edge.to, list);
  });

  return (
    <main className="flex-1 max-w-5xl w-full mx-auto px-lg py-2xl flex flex-col gap-xl">
      <div className="flex flex-wrap items-center justify-between gap-md no-print">
        <div className="flex flex-wrap items-center gap-md">
          <span className="inline-flex items-center px-md py-xs rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
            {t('step4Badge')}
          </span>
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
        </div>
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
              count: dag.remaining_docs ?? dag.total_unique_docs,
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
              <li key={rw.risk_code}>{formatPlainLanguageText(rw.message, i18n.language)}</li>
            ))}
          </ul>
        </section>
      )}

      {dag.dag_nodes.length > 0 && (
        <section className="bg-surface-card border border-outline-subtle rounded-lg p-lg shadow-sm flex flex-col gap-sm no-print">
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-title text-title-md text-on-surface">
                {t('alreadyHeldTitle')}
              </h2>
              <p className="font-body text-body-sm text-on-surface-subtle">
                {t('alreadyHeldHint')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-sm pt-xs">
            {dag.dag_nodes.map((node) => {
              const active = heldSet.has(node.doc_id) || node.held;
              return (
                <button
                  key={node.doc_id}
                  type="button"
                  disabled={loadingDag}
                  aria-pressed={active}
                  onClick={() => onToggleHeldDoc(node.doc_id)}
                  className={
                    active
                      ? 'inline-flex items-center gap-xs px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm transition-colors duration-150'
                      : 'inline-flex items-center gap-xs px-md py-xs rounded-full bg-surface-subtle text-on-surface-subtle border border-outline-subtle hover:border-primary font-label text-label-sm transition-colors duration-150'
                  }
                >
                  <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                    {active ? 'check_circle' : 'add_circle_outline'}
                  </span>
                  <span>{node.name}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {dag.office_groups.length === 0 ? (
        <section className="bg-emerald-surface text-on-emerald-surface border border-emerald-border rounded-lg p-xl flex items-center gap-md">
          <span className="material-symbols-outlined text-headline-md shrink-0" aria-hidden="true">
            task_alt
          </span>
          <div className="flex flex-col gap-xs">
            <h2 className="font-title text-title-lg">{t('allDocsHeldTitle')}</h2>
            <p className="font-body text-body-md">{t('allDocsHeldSubtext')}</p>
          </div>
        </section>
      ) : (
        dag.office_groups.map((group, groupIdx) => (
          <section
            key={`${group.issuing_office}-${groupIdx}`}
            className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-lg print-break-inside-avoid"
          >
            <header className="flex flex-wrap items-center justify-between gap-md border-b border-outline-subtle pb-md">
              <div className="flex flex-wrap items-center gap-sm">
                <span className="px-md py-xs rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
                  {t('visitOrderLabel', { num: groupIdx + 1 })}
                </span>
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
                const resolvedStatus: DocStatus =
                  docStatusMap[doc.doc_id] ??
                  (completedMap[doc.doc_id]
                    ? 'OBTAINED'
                    : ((doc.status as DocStatus) || 'PENDING'));
                const checked = resolvedStatus === 'OBTAINED';
                const allPrereqIds =
                  incomingPrereqsByDoc.get(doc.doc_id) ?? doc.prerequisites;
                const pendingPrereqIds = allPrereqIds.filter((pid) => !isDocSatisfied(pid));
                const readablePrereqs = pendingPrereqIds
                  .map((pid) => docNameMap.get(pid) ?? pid)
                  .join(', ');
                const onCriticalPath = criticalPathSet.has(doc.doc_id) && !isDocSatisfied(doc.doc_id);

                const statusBadgeStyle =
                  resolvedStatus === 'OBTAINED'
                    ? 'bg-emerald-surface text-on-emerald-surface border-emerald-border'
                    : resolvedStatus === 'IN_PROGRESS'
                      ? 'bg-amber-surface text-on-amber-surface border-amber-border'
                      : resolvedStatus === 'BLOCKED'
                        ? 'bg-coral-surface text-on-coral-surface border-coral-border'
                        : 'bg-surface-subtle text-on-surface-subtle border-outline-subtle';

                return (
                  <div
                    key={doc.doc_id}
                    className="flex flex-wrap items-center justify-between gap-md p-md rounded-DEFAULT border border-outline-subtle hover:bg-surface-subtle transition-colors duration-150"
                  >
                    <label className="flex items-start gap-md cursor-pointer flex-1 min-w-[220px]">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => onToggleDoc(doc.doc_id, e.target.checked)}
                        className="mt-1 w-5 h-5 rounded-sm border-outline text-primary focus:ring-primary"
                      />
                      <div className="flex flex-col gap-xs">
                        <div className="flex flex-wrap items-center gap-sm">
                          <span className="font-title text-title-md text-on-surface">
                            {doc.name}
                          </span>
                          <span className="font-body text-body-sm text-on-surface-subtle tabular-nums">
                            {t('waitAndFees', { days: doc.avg_wait_days, fees: doc.fees_inr })}
                          </span>
                          {onCriticalPath && (
                            <span className="inline-flex items-center px-sm py-0.5 rounded-full bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-sm">
                              {t('criticalWaitPathBadge')}
                            </span>
                          )}
                        </div>
                        {pendingPrereqIds.length > 0 && (
                          <div className="flex flex-wrap items-center gap-xs">
                            <span className="inline-flex items-center gap-xs px-sm py-0.5 rounded-sm bg-surface-subtle text-on-surface-subtle border border-outline-subtle font-body text-body-sm">
                              {t('requiresFirst', { prereqs: readablePrereqs })}
                            </span>
                          </div>
                        )}
                      </div>
                    </label>

                    <div className="flex flex-wrap items-center gap-sm shrink-0">
                      <select
                        aria-label={`${doc.name} ${t('docStatusLabel')}`}
                        value={resolvedStatus}
                        onChange={(e) =>
                          onChangeDocStatus(doc.doc_id, e.target.value as DocStatus)
                        }
                        className={`no-print px-sm py-xs rounded-full border font-label text-label-sm focus:outline-none focus:ring-2 focus:ring-primary-container ${statusBadgeStyle}`}
                      >
                        <option value="PENDING">{t('docStatusPending')}</option>
                        <option value="IN_PROGRESS">{t('docStatusInProgress')}</option>
                        <option value="OBTAINED">{t('docStatusObtained')}</option>
                        <option value="BLOCKED">{t('docStatusBlocked')}</option>
                      </select>

                      <span
                        className={`hidden print:inline-flex px-sm py-xs rounded-full border font-label text-label-sm ${statusBadgeStyle}`}
                      >
                        {resolvedStatus === 'OBTAINED'
                          ? t('docStatusObtained')
                          : resolvedStatus === 'IN_PROGRESS'
                            ? t('docStatusInProgress')
                            : resolvedStatus === 'BLOCKED'
                              ? t('docStatusBlocked')
                              : t('docStatusPending')}
                      </span>

                      <span className="px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm">
                        {t('usedForSchemes', { count: doc.required_by_schemes.length })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}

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
        <div className="flex flex-wrap items-center gap-sm">
          {showOpenHandoutCta && onOpenHandout && (
            <button
              type="button"
              onClick={onOpenHandout}
              className="inline-flex items-center justify-center gap-sm px-lg py-md rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-opacity duration-150"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                assignment_ind
              </span>
              <span>{t('openPrintableHandoutBtn')}</span>
            </button>
          )}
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
        </div>
      </section>
    </main>
  );
};
