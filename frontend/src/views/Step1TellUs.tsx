import React from 'react';
import { useTranslation } from 'react-i18next';
import type { LanguageCode } from '../types/api';
import { getDocLabel, normalizeLang } from '../utils/labels';

const COUNTER_DESK_DOC_IDS: readonly string[] = [
  'DOC_AADHAAR',
  'DOC_BPL_CARD',
  'DOC_INCOME_CERT',
  'DOC_CASTE_CERT',
  'DOC_LAND_RECORD',
  'DOC_BANK_SEED',
  'DOC_DOMICILE',
  'DOC_DEATH_CERT',
];

const STARTER_STORIES: Array<{
  icon: string;
  labelKey: string;
  story: Record<LanguageCode, string>;
}> = [
  {
    icon: 'person',
    labelKey: 'preset1Label',
    story: {
      en: 'I am a 62-year-old widow living in a village in Maharashtra. My family earns about ₹45,000 a year, I hold a BPL card, I do not own a pucca house and I am on the Gram Sabha priority list, and my Aadhaar is not linked to my bank account.',
      hi: 'मैं महाराष्ट्र के एक गाँव में रहने वाली 62 साल की विधवा हूँ। मेरे परिवार की सालाना आय ₹45,000 है, मेरे पास बीपीएल कार्ड है, मेरा पक्का मकान नहीं है और मेरा नाम ग्राम सभा प्राथमिकता सूची में है, तथा मेरा आधार बैंक खाते से लिंक नहीं है।',
      mr: 'मी महाराष्ट्रातील एका गावात राहणारी विधवा आहे आणि माझे वय 62 आहे. माझ्या कुटुंबाचे वार्षिक उत्पन्न ₹45,000 आहे, माझ्याकडे बीपीएल कार्ड आहे, माझे पक्के घर नाही आणि माझे नाव ग्रामसभा प्राथमिकता यादीत आहे, तसेच माझे आधार बँक खात्याशी जोडलेले नाही.',
    },
  },
  {
    icon: 'school',
    labelKey: 'preset2Label',
    story: {
      en: 'I am a 19-year-old OBC college student in Maharashtra with annual family income 1.2 lakh, unsure which attendance details are needed.',
      hi: 'मैं महाराष्ट्र का 19 साल का OBC कॉलेज छात्र हूँ और मेरे परिवार की सालाना आय 1.2 लाख रुपये है, लेकिन मुझे यह नहीं पता कि कितनी उपस्थिति की जानकारी ज़रूरी है।',
      mr: 'मी महाराष्ट्रातील OBC महाविद्यालयीन विद्यार्थी आहे, माझे वय 19 आहे आणि आमच्या कुटुंबाचे वार्षिक उत्पन्न 1.2 लाख रुपये आहे, परंतु कोणती हजेरी माहिती आवश्यक आहे हे मला माहीत नाही.',
    },
  },
  {
    icon: 'compare_arrows',
    labelKey: 'preset3Label',
    story: {
      en: 'I am a 65 year old farmer with a BPL card and I also pay income tax.',
      hi: 'मेरी उम्र 65 साल है, मैं एक किसान हूँ, मेरे पास बीपीएल कार्ड है और मैं आयकर दाता भी हूँ।',
      mr: 'माझे वय 65 आहे, मी एक शेतकरी आहे, माझ्याकडे बीपीएल कार्ड आहे आणि मी आयकर दाता देखील आहे.',
    },
  },
  {
    icon: 'account_balance',
    labelKey: 'preset4Label',
    story: {
      en: 'I am a 48 year old farmer in Maharashtra. My Aadhaar is not linked to my bank account yet.',
      hi: 'मैं महाराष्ट्र का 48 साल का किसान हूँ। मेरा आधार अभी बैंक खाते से लिंक नहीं है।',
      mr: 'मी महाराष्ट्रातील शेतकरी आहे आणि माझे वय 48 आहे. माझे आधार अजून बँक खात्याशी जोडलेले नाही.',
    },
  },
  {
    icon: 'location_on',
    labelKey: 'preset5Label',
    story: {
      en: 'I am a 20 year old OBC student from Karnataka with annual income 100000.',
      hi: 'मैं कर्नाटक से 20 साल का OBC छात्र हूँ और मेरी सालाना आय 100000 रुपये है।',
      mr: 'मी कर्नाटकातील OBC विद्यार्थी आहे, माझे वय 20 आहे आणि माझे वार्षिक उत्पन्न 100000 रुपये आहे.',
    },
  },
];

interface Step1TellUsProps {
  rawText: string;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
  loading: boolean;
  error: string | null;
  operatorId?: string | null;
  deskDocIds?: string[];
  onToggleDeskDoc?: (docId: string) => void;
}

export const Step1TellUs: React.FC<Step1TellUsProps> = ({
  rawText,
  onChangeText,
  onSubmit,
  loading,
  error,
  operatorId = null,
  deskDocIds = [],
  onToggleDeskDoc,
}) => {
  const { t, i18n } = useTranslation();
  const currentLang = normalizeLang(i18n.language);
  const deskDocSet = new Set(deskDocIds);

  return (
    <main className="flex-1 max-w-4xl w-full mx-auto px-lg py-2xl flex flex-col gap-xl">
      {operatorId && (
        <section
          role="region"
          aria-label={t('walkInCounterBanner', { id: operatorId })}
          className="bg-amber-surface text-on-amber-surface border border-amber-border rounded-lg px-lg py-md flex flex-wrap items-center justify-between gap-sm"
        >
          <div className="flex items-center gap-sm">
            <span className="material-symbols-outlined text-title-lg shrink-0" aria-hidden="true">
              support_agent
            </span>
            <div className="flex flex-col">
              <span className="font-title text-title-md">
                {t('walkInCounterBanner', { id: operatorId })}
              </span>
              <span className="font-body text-body-sm">{t('walkInCounterNote')}</span>
            </div>
          </div>
        </section>
      )}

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
                onClick={() => onChangeText(item.story[currentLang])}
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

        {operatorId && onToggleDeskDoc && (
          <div className="pt-md border-t border-outline-subtle flex flex-col gap-sm">
            <div className="flex flex-col gap-0.5">
              <span className="font-label text-label-md text-on-surface">
                {t('deskDocsTitle')}
              </span>
              <span className="font-body text-body-sm text-on-surface-subtle">
                {t('deskDocsHint')}
              </span>
            </div>
            <div className="flex flex-wrap gap-sm" role="group" aria-label={t('deskDocsTitle')}>
              {COUNTER_DESK_DOC_IDS.map((docId) => {
                const selected = deskDocSet.has(docId);
                return (
                  <button
                    key={docId}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onToggleDeskDoc(docId)}
                    className={
                      selected
                        ? 'inline-flex items-center gap-xs px-md py-xs rounded-full bg-emerald-surface text-on-emerald-surface border border-emerald-border font-label text-label-sm transition-colors duration-150'
                        : 'inline-flex items-center gap-xs px-md py-xs rounded-full bg-surface-subtle text-on-surface-subtle border border-outline-subtle hover:border-primary font-label text-label-sm transition-colors duration-150'
                    }
                  >
                    <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                      {selected ? 'check_circle' : 'add_circle_outline'}
                    </span>
                    <span>{getDocLabel(docId, i18n.language)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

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
