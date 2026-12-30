import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SchemeEvaluation } from '../types/api';
import {
  formatFieldValue,
  formatGapSummary,
  formatPlainLanguageText,
  getFieldLabel,
  getOutcomeLabel,
} from '../utils/labels';

interface Step3SchemeMatchesProps {
  evaluations: SchemeEvaluation[];
  onBackToDetails: () => void;
  onOpenChecklist: (schemeIds: string[]) => void;
  loadingDag: boolean;
  error?: string | null;
}

export const Step3SchemeMatches: React.FC<Step3SchemeMatchesProps> = ({
  evaluations,
  onBackToDetails,
  onOpenChecklist,
  loadingDag,
  error,
}) => {
  const { t, i18n } = useTranslation();
  const [expandedWhy, setExpandedWhy] = useState<Record<string, boolean>>({});

  const eligible = evaluations.filter((e) => e.status === 'ELIGIBLE');
  const ineligible = evaluations.filter((e) => e.status === 'INELIGIBLE');
  const incomplete = evaluations.filter((e) => e.status === 'INCOMPLETE');
  const conflict = evaluations.filter((e) => e.status === 'CONFLICT');

  const checklistTargets = eligible.length > 0 ? eligible : incomplete;
  const checklistSchemeIds = checklistTargets.map((s) => s.scheme_id);
  const usingIncompleteFallback = eligible.length === 0 && incomplete.length > 0;

  const toggleWhy = (id: string) =>
    setExpandedWhy((prev) => ({ ...prev, [id]: !prev[id] }));

  const renderCitationsBlock = (item: SchemeEvaluation) => {
    const isOpen = Boolean(expandedWhy[item.scheme_id]);
    if (item.citations.length === 0 && !item.source_label) return null;
    return (
      <div>
        <button
          type="button"
          onClick={() => toggleWhy(item.scheme_id)}
          className="inline-flex items-center gap-xs text-primary font-label text-label-md hover:underline"
        >
          <span>{t('whyThisResult')}</span>
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            {isOpen ? 'expand_less' : 'expand_more'}
          </span>
        </button>
        {isOpen && (
          <div className="mt-sm p-md rounded-DEFAULT bg-surface-subtle text-on-surface-subtle font-body text-body-sm flex flex-col gap-sm">
            {item.citations.map((c, idx) => (
              <div
                key={`${item.scheme_id}-citation-${idx}`}
                className="flex flex-col gap-0.5"
              >
                <div>
                  <span className="text-on-surface">{c.rule_text}</span> —{' '}
                  <span className="font-label text-on-surface">
                    {getOutcomeLabel(c.outcome, i18n.language)}
                  </span>
                </div>
                <div className="text-label-sm text-on-surface-muted flex flex-wrap items-center gap-sm">
                  <span>{t('effectiveFrom', { date: c.effective_date })}</span>
                  <details className="inline">
                    <summary className="cursor-pointer hover:underline inline">
                      {t('ruleDateAndRef')}
                    </summary>
                    <span className="ml-xs">
                      ({c.effective_date} • {c.clause_id})
                    </span>
                  </details>
                </div>
              </div>
            ))}
            {item.source_label && (
              <div className="text-on-surface-muted pt-xs border-t border-outline-subtle">
                {item.source_label}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <main className="flex-1 max-w-6xl w-full mx-auto px-lg py-2xl flex flex-col gap-xl">
      <div className="flex flex-wrap items-center justify-between gap-md">
        <span className="inline-flex items-center px-md py-xs rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
          {t('step3Badge')}
        </span>
        <button
          type="button"
          onClick={onBackToDetails}
          className="inline-flex items-center gap-xs text-primary font-label text-label-md hover:underline"
        >
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            arrow_back
          </span>
          <span>{t('changeDetails')}</span>
        </button>
      </div>

      <section className="flex flex-col gap-xs">
        <h1 className="font-headline text-display-lg text-primary text-balance">
          {t('step3Headline')}
        </h1>
        <p className="font-body text-body-lg text-on-surface-subtle text-pretty">
          {t('step3Subtext')}
        </p>
      </section>

      {/* 4-Tile Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-md items-stretch">
        <div className="h-full bg-emerald-surface text-on-emerald-surface border border-emerald-border rounded-lg p-lg flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-title text-title-lg tabular-nums">
              {t('mayQualify')} ({eligible.length})
            </span>
            <span className="font-body text-body-sm">{t('matchesProfile')}</span>
          </div>
          <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
            check_circle
          </span>
        </div>

        <div className="h-full bg-slate-surface text-on-slate-surface border border-slate-border rounded-lg p-lg flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-title text-title-lg tabular-nums">
              {t('notEligibleYet')} ({ineligible.length})
            </span>
            <span className="font-body text-body-sm">{t('outsideRules')}</span>
          </div>
          <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
            remove_circle_outline
          </span>
        </div>

        <div className="h-full bg-amber-surface text-on-amber-surface border border-amber-border rounded-lg p-lg flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-title text-title-lg tabular-nums">
              {t('needMoreInfo')} ({incomplete.length})
            </span>
            <span className="font-body text-body-sm">{t('missingDetailsShort')}</span>
          </div>
          <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
            help_outline
          </span>
        </div>

        <div className="h-full bg-coral-surface text-on-coral-surface border border-coral-border rounded-lg p-lg flex items-center justify-between gap-sm">
          <div className="flex flex-col gap-xs">
            <span className="font-title text-title-md tabular-nums text-balance">
              {t('detailsDontMatch')} ({conflict.length})
            </span>
            <span className="font-body text-body-sm">{t('needsCorrection')}</span>
          </div>
          <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
            error_outline
          </span>
        </div>
      </section>

      {/* May Qualify */}
      {eligible.length > 0 && (
        <section className="flex flex-col gap-md">
          <h2 className="font-headline text-headline-md text-on-surface">{t('mayQualify')}</h2>
          <div className="grid grid-cols-1 gap-md">
            {eligible.map((item) => {
              const isOpen = Boolean(expandedWhy[item.scheme_id]);
              return (
                <article
                  key={item.scheme_id}
                  className="bg-surface-card border border-emerald-border rounded-lg p-lg shadow-sm flex flex-col gap-md"
                >
                  <div className="flex flex-wrap items-start justify-between gap-md">
                    <div className="flex flex-col gap-xs">
                      <div className="flex flex-wrap items-center gap-sm">
                        <h3 className="font-title text-title-lg text-on-surface">
                          {item.scheme_name}
                        </h3>
                        <span className="px-sm py-xs rounded-full bg-slate-surface text-on-slate-surface font-label text-label-sm">
                          {item.jurisdiction === 'state'
                            ? t('stateScheme')
                            : t('centralScheme')}
                        </span>
                      </div>
                      <p className="font-body text-body-md text-on-surface-subtle">
                        {formatPlainLanguageText(item.plain_language_summary, i18n.language)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-sm">
                      {item.discretionary && (
                        <span className="px-md py-xs rounded-full bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-sm">
                          {t('discretionaryBadge')}
                        </span>
                      )}
                      <span className="px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm">
                        {t('mayQualify')}
                      </span>
                    </div>
                  </div>
                  {renderCitationsBlock(item)}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {error && (
        <div
          role="alert"
          className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm"
        >
          {error}
        </div>
      )}

      <div className="pt-sm flex flex-col items-end gap-xs">
        <button
          type="button"
          disabled={loadingDag || checklistSchemeIds.length === 0}
          onClick={() => onOpenChecklist(checklistSchemeIds)}
          className="inline-flex items-center justify-center gap-sm px-xl py-md rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-opacity duration-150"
        >
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            checklist
          </span>
          <span>{loadingDag ? t('planningBtn') : t('viewChecklistBtn')}</span>
        </button>
        {checklistSchemeIds.length === 0 ? (
          <p className="font-body text-body-sm text-on-surface-subtle text-right">
            {t('noChecklistSchemesNote')}
          </p>
        ) : (
          usingIncompleteFallback && (
            <p className="font-body text-body-sm text-on-surface-subtle text-right">
              {t('incompleteChecklistNote')}
            </p>
          )
        )}
      </div>

      {/* Need More Info & Details Don't Match */}
      {(incomplete.length > 0 || conflict.length > 0) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-lg items-stretch">
          {incomplete.map((item) => {
            const readableMissing = item.missing_fields
              .map((f) => getFieldLabel(f, i18n.language))
              .join(', ');
            return (
              <article
                key={item.scheme_id}
                className="h-full bg-surface-card border border-amber-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-md"
              >
                <div className="flex flex-col gap-md">
                  <div className="flex flex-wrap items-center justify-between gap-sm">
                    <span className="px-sm py-xs rounded-full bg-slate-surface text-on-slate-surface font-label text-label-sm">
                      {item.jurisdiction === 'state'
                        ? t('stateScheme')
                        : t('centralScheme')}
                    </span>
                    <span className="px-md py-xs rounded-full bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-sm">
                      {t('needMoreInfo')}
                    </span>
                  </div>
                  <h3 className="font-title text-title-lg text-on-surface">{item.scheme_name}</h3>
                  <div className="p-md rounded-DEFAULT bg-amber-surface text-on-amber-surface border border-amber-border font-body text-body-md">
                    {t('missingDetailsLine', { fields: readableMissing })}
                  </div>
                  {renderCitationsBlock(item)}
                </div>
                <footer className="pt-sm border-t border-outline-subtle flex justify-end">
                  <button
                    type="button"
                    onClick={onBackToDetails}
                    className="inline-flex items-center gap-xs px-lg py-sm rounded-md bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-md hover:opacity-90"
                  >
                    {t('answerNow')}
                  </button>
                </footer>
              </article>
            );
          })}

          {conflict.map((item) => (
            <article
              key={item.scheme_id}
              className="h-full bg-surface-card border border-coral-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-md"
            >
              <div className="flex flex-col gap-md">
                <div className="flex flex-wrap items-center justify-between gap-sm">
                  <span className="px-sm py-xs rounded-full bg-slate-surface text-on-slate-surface font-label text-label-sm">
                    {item.jurisdiction === 'state'
                      ? t('stateScheme')
                      : t('centralScheme')}
                  </span>
                  <span className="px-md py-xs rounded-full bg-coral-surface text-on-coral-surface border border-coral-border font-label text-label-sm">
                    {t('detailsDontMatch')}
                  </span>
                </div>
                <h3 className="font-title text-title-lg text-on-surface">{item.scheme_name}</h3>
                {item.conflicts.map((cf, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col gap-sm p-md rounded-DEFAULT bg-coral-surface border border-coral-border text-on-coral-surface"
                  >
                    <div className="grid grid-cols-2 gap-sm">
                      <div className="flex flex-col gap-xs">
                        <span className="font-label text-label-sm">
                          {getFieldLabel(cf.field_a, i18n.language)}
                        </span>
                        <span className="font-title text-title-md">
                          {formatFieldValue(cf.value_a, i18n.language)}
                        </span>
                      </div>
                      <div className="flex flex-col gap-xs border-l border-coral-border pl-md">
                        <span className="font-label text-label-sm">
                          {getFieldLabel(cf.field_b, i18n.language)}
                        </span>
                        <span className="font-title text-title-md">
                          {formatFieldValue(cf.value_b, i18n.language)}
                        </span>
                      </div>
                    </div>
                    {cf.reason && (
                      <p className="font-body text-body-sm border-t border-coral-border pt-xs">
                        {formatPlainLanguageText(cf.reason, i18n.language)}
                      </p>
                    )}
                  </div>
                ))}
                <p className="font-body text-body-sm text-on-surface-subtle">
                  {t('conflictGuidance')}
                </p>
                {renderCitationsBlock(item)}
              </div>
              <footer className="pt-sm border-t border-outline-subtle flex justify-end">
                <button
                  type="button"
                  onClick={onBackToDetails}
                  className="inline-flex items-center gap-xs px-lg py-sm rounded-md bg-coral-surface text-on-coral-surface border border-coral-border font-label text-label-md hover:opacity-90"
                >
                  {t('updateDetail')}
                </button>
              </footer>
            </article>
          ))}
        </section>
      )}

      {/* Not Eligible Yet */}
      {ineligible.length > 0 && (
        <section className="flex flex-col gap-md">
          <h2 className="font-headline text-headline-md text-on-surface">
            {t('notEligibleYet')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-md items-stretch">
            {ineligible.map((item) => (
              <article
                key={item.scheme_id}
                className="h-full bg-surface-card border border-slate-border rounded-lg p-lg shadow-sm flex flex-col justify-between gap-md"
              >
                <div className="flex flex-col gap-xs">
                  <div className="flex flex-wrap items-center justify-between gap-sm">
                    <span className="px-sm py-xs rounded-full bg-slate-surface text-on-slate-surface font-label text-label-sm">
                      {item.jurisdiction === 'state'
                        ? t('stateScheme')
                        : t('centralScheme')}
                    </span>
                    <span className="px-md py-xs rounded-full bg-slate-surface text-on-slate-surface border border-slate-border font-label text-label-sm">
                      {t('notEligibleYet')}
                    </span>
                  </div>
                  <h3 className="font-title text-title-lg text-on-surface">{item.scheme_name}</h3>
                </div>
                <div className="p-md rounded-DEFAULT bg-slate-surface text-on-slate-surface font-body text-body-md tabular-nums flex flex-col gap-xs">
                  {item.near_miss_gaps.length > 0 ? (
                    item.near_miss_gaps.map((g, idx) => (
                      <div key={`${item.scheme_id}-gap-${idx}`}>
                        {formatGapSummary(g.gap_summary, g.field, i18n.language)}
                      </div>
                    ))
                  ) : (
                    <div>{formatPlainLanguageText(item.plain_language_summary, i18n.language)}</div>
                  )}
                </div>
                {renderCitationsBlock(item)}
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  );
};
