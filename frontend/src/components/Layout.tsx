import React from 'react';
import { useTranslation } from 'react-i18next';
import type { LanguageCode } from '../types/api';

export type ActiveTab = 'wizard' | 'helper' | 'scorecard';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  language: LanguageCode;
  onChangeLanguage: (lang: LanguageCode) => void;
  onStartNewCheck: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  language,
  onChangeLanguage,
  onStartNewCheck,
}) => {
  const { t } = useTranslation();

  const navBtn = (tab: ActiveTab, label: string) => {
    const active = activeTab === tab;
    return (
      <button
        type="button"
        onClick={() => onSelectTab(tab)}
        aria-current={active ? 'page' : undefined}
        className={
          active
            ? 'px-md py-sm rounded-md bg-primary-container text-on-primary-container font-label text-label-md'
            : 'px-md py-sm rounded-md text-on-surface-subtle hover:bg-surface-subtle font-label text-label-md transition-colors duration-150'
        }
      >
        {label}
      </button>
    );
  };

  const langBtn = (code: LanguageCode, label: string) => {
    const active = language === code;
    return (
      <button
        type="button"
        onClick={() => onChangeLanguage(code)}
        className={
          active
            ? 'px-sm py-xs rounded-sm bg-surface-card text-primary font-label text-label-sm shadow-sm'
            : 'px-sm py-xs rounded-sm text-on-surface-subtle hover:text-on-surface font-label text-label-sm'
        }
      >
        {label}
      </button>
    );
  };

  return (
    <header className="bg-surface-card border-b border-outline-subtle sticky top-0 z-20 no-print">
      <div className="max-w-6xl mx-auto px-lg py-md flex flex-wrap items-center justify-between gap-md">
        <button
          type="button"
          onClick={() => onSelectTab('wizard')}
          className="flex items-center gap-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded-md"
        >
          <div className="w-10 h-10 rounded-md bg-primary text-on-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              handshake
            </span>
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-title-lg text-primary leading-tight">
              {t('brandName')}
            </span>
            <span className="font-body text-label-sm text-on-surface-subtle">
              {t('brandTagline')}
            </span>
          </div>
        </button>

        <nav aria-label="Primary navigation" className="flex items-center gap-sm">
          {navBtn('wizard', t('navCheck'))}
          {navBtn('helper', t('navHelper'))}
          {navBtn('scorecard', t('navScorecard'))}
        </nav>

        <div className="flex flex-wrap items-center gap-sm">
          <button
            type="button"
            onClick={onStartNewCheck}
            className="inline-flex items-center gap-xs px-md py-xs rounded-md bg-surface-card text-primary border border-outline font-label text-label-sm hover:bg-surface-subtle transition-colors duration-150"
          >
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">
              restart_alt
            </span>
            <span>{t('startNewCheck')}</span>
          </button>

          <div
            className="flex items-center gap-xs bg-surface-subtle p-xs rounded-md border border-outline-subtle"
            role="group"
            aria-label="Language switcher"
          >
            {langBtn('en', 'EN')}
            {langBtn('hi', 'हिंदी')}
            {langBtn('mr', 'मराठी')}
          </div>
        </div>
      </div>
    </header>
  );
};

export const FooterBanner: React.FC<{ disclaimer?: string }> = ({ disclaimer }) => {
  const { t, i18n } = useTranslation();
  const displayDisclaimer =
    i18n.language === 'en' ? disclaimer || t('disclaimer') : t('disclaimer');
  return (
    <footer className="bg-surface-card border-t border-outline-subtle mt-auto">
      <div className="max-w-6xl mx-auto px-lg py-md flex flex-wrap items-center justify-between gap-md">
        <p className="font-body text-body-sm text-on-surface-subtle">{displayDisclaimer}</p>
        <p className="font-body text-body-sm text-on-surface-muted">{t('practiceMode')}</p>
      </div>
    </footer>
  );
};
