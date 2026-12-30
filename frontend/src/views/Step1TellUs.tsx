import React from 'react';
import { useTranslation } from 'react-i18next';

const STARTER_STORIES = [
  {
    icon: 'person',
    labelKey: 'preset1Label',
    story:
      'I am a 62-year-old widow living in a village in Maharashtra. My family earns about ₹45,000 a year, I hold a BPL card, I do not own a pucca house and I am on the Gram Sabha priority list, and my Aadhaar is not linked to my bank account.',
  },
  {
    icon: 'school',
    labelKey: 'preset2Label',
    story:
      'I am a 19-year-old OBC college student in Maharashtra with annual family income 1.2 lakh, unsure which attendance details are needed.',
  },
  {
    icon: 'compare_arrows',
    labelKey: 'preset3Label',
    story:
      'I am a 65 year old farmer with a BPL card and I also pay income tax.',
  },
  {
    icon: 'account_balance',
    labelKey: 'preset4Label',
    story:
      'I am a 48 year old farmer in Maharashtra. My Aadhaar is not linked to my bank account yet.',
  },
  {
    icon: 'location_on',
    labelKey: 'preset5Label',
    story:
      'I am a 20 year old OBC student from Karnataka with annual income 100000.',
  },
];

interface Step1TellUsProps {
  rawText: string;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
  loading: boolean;
  error: string | null;
}

export const Step1TellUs: React.FC<Step1TellUsProps> = ({
  rawText,
  onChangeText,
  onSubmit,
  loading,
  error,
}) => {
  const { t } = useTranslation();

  return (
    <main className="flex-1 max-w-4xl w-full mx-auto px-lg py-2xl flex flex-col gap-xl">
      <div className="flex flex-wrap items-center justify-between gap-md">
        <span className="inline-flex items-center px-md py-xs rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
          {t('step1Badge')}
        </span>
        <div
          className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm"
          role="status"
        >
          <span className="material-symbols-outlined text-body-md" aria-hidden="true">
            shield
          </span>
          <span>{t('privacyBadge')}</span>
        </div>
      </div>

      <section className="flex flex-col gap-md">
        <h1 className="font-headline text-display-lg text-primary text-balance">
          {t('step1Headline')}
        </h1>
        <p className="font-body text-body-lg text-on-surface-subtle text-pretty max-w-prose">
          {t('step1Subtext')}
        </p>
      </section>

      <section className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-lg">
        <label htmlFor="citizen-story" className="flex flex-col gap-sm">
          <span className="font-label text-label-lg text-on-surface">{t('storyLabel')}</span>
          <textarea
            id="citizen-story"
            rows={5}
            value={rawText}
            onChange={(e) => onChangeText(e.target.value)}
            placeholder={t('storyPlaceholder')}
            className="w-full p-md rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-lg leading-relaxed placeholder:text-on-surface-muted focus:border-primary focus:ring-2 focus:ring-primary-container"
          />
        </label>

        <div className="flex flex-col gap-sm">
          <span className="font-label text-label-md text-on-surface-subtle">
            {t('starterLabel')}
          </span>
          <div className="flex flex-wrap gap-sm">
            {STARTER_STORIES.map((item) => (
              <button
                key={item.labelKey}
                type="button"
                onClick={() => onChangeText(item.story)}
                className="inline-flex items-center gap-xs px-md py-sm rounded-full bg-surface-subtle text-on-surface border border-outline-subtle hover:border-primary hover:bg-primary-container font-body text-body-sm transition-colors duration-150"
              >
                <span className="material-symbols-outlined text-body-md text-primary" aria-hidden="true">
                  {item.icon}
                </span>
                <span>{t(item.labelKey)}</span>
              </button>
            ))}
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

        <div className="pt-md border-t border-outline-subtle flex flex-wrap items-center justify-between gap-md">
          <span className="font-body text-body-sm text-on-surface-subtle">{t('step1Hint')}</span>
          <button
            type="button"
            disabled={loading || !rawText.trim()}
            onClick={onSubmit}
            className="inline-flex items-center justify-center gap-sm px-xl py-md rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-opacity duration-150"
          >
            <span>{loading ? t('checkingBtn') : t('continueBtn')}</span>
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              arrow_forward
            </span>
          </button>
        </div>
      </section>
    </main>
  );
};
