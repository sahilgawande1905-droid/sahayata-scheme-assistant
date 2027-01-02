import React from 'react';
import { useTranslation } from 'react-i18next';
import type { LanguageCode, OperatorMeResponse } from '../types/api';

export type PortalMode = 'citizen' | 'operator';
export type OperatorTab = 'queue' | 'intake' | 'audit';

interface TopBarProps {
  portalMode: PortalMode;
  operatorUser: OperatorMeResponse | null;
  operatorTab: OperatorTab;
  onSelectOperatorTab: (tab: OperatorTab) => void;
  onBackToCitizen: () => void;
  onOperatorLogout: () => void;
  language: LanguageCode;
  onChangeLanguage: (lang: LanguageCode) => void;
  onStartNewCheck: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  portalMode,
  operatorUser,
  operatorTab,
  onSelectOperatorTab,
  onBackToCitizen,
  onOperatorLogout,
  language,
  onChangeLanguage,
  onStartNewCheck,
}) => {
  const { t } = useTranslation();

  const opNavBtn = (tab: OperatorTab, label: string) => {
    const active = operatorTab === tab;
    return (
      <button
        type="button"
        onClick={() => onSelectOperatorTab(tab)}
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

  const inOperatorWorkspace = portalMode === 'operator' && Boolean(operatorUser);

  return (
    <header className="bg-surface-card border-b border-outline-subtle sticky top-0 z-20 no-print">
      <div className="max-w-6xl mx-auto px-lg py-md flex flex-wrap items-center justify-between gap-md">
        <div className="flex flex-wrap items-center gap-md">
          <button
            type="button"
            onClick={() => {
              if (inOperatorWorkspace) {
                onSelectOperatorTab('queue');
              } else {
                onBackToCitizen();
              }
            }}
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

          {inOperatorWorkspace && operatorUser && (
            <span className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-sm">
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                admin_panel_settings
              </span>
              <span>{t('operatorWorkspaceBadge', { id: operatorUser.operator_id })}</span>
            </span>
          )}
        </div>

        {inOperatorWorkspace && (
          <nav aria-label="Operator navigation" className="flex items-center gap-sm">
            {opNavBtn('queue', t('navOperatorQueue'))}
            {opNavBtn('intake', t('navOperatorIntake'))}
            {opNavBtn('audit', t('navOperatorAudit'))}
          </nav>
        )}

        <div className="flex flex-wrap items-center gap-sm">
          {(portalMode === 'citizen' || (inOperatorWorkspace && operatorTab === 'intake')) && (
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
          )}

          {portalMode === 'operator' && !operatorUser && (
            <button
              type="button"
              onClick={onBackToCitizen}
              className="inline-flex items-center gap-xs px-md py-xs rounded-md bg-surface-card text-primary border border-outline font-label text-label-sm hover:bg-surface-subtle transition-colors duration-150"
            >
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                arrow_back
              </span>
              <span>{t('backToCitizenPortal')}</span>
            </button>
          )}

          <div
            className="flex items-center gap-xs bg-surface-subtle p-xs rounded-md border border-outline-subtle"
            role="group"
            aria-label="Language switcher"
          >
            {langBtn('en', 'EN')}
            {langBtn('hi', 'हिंदी')}
            {langBtn('mr', 'मराठी')}
          </div>

          {inOperatorWorkspace && (
            <button
              type="button"
              onClick={onOperatorLogout}
              className="inline-flex items-center gap-xs px-md py-xs rounded-md bg-surface-card text-on-surface border border-outline font-label text-label-sm hover:bg-surface-subtle transition-colors duration-150"
            >
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                logout
              </span>
              <span>{t('signOutBtn')}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

interface FooterBannerProps {
  disclaimer?: string;
  portalMode: PortalMode;
  operatorUser: OperatorMeResponse | null;
  onOpenOperatorPortal: () => void;
  onBackToCitizen: () => void;
}

export const FooterBanner: React.FC<FooterBannerProps> = ({
  disclaimer,
  portalMode,
  operatorUser,
  onOpenOperatorPortal,
  onBackToCitizen,
}) => {
  const { t, i18n } = useTranslation();
  const displayDisclaimer =
    i18n.language === 'en' ? disclaimer || t('disclaimer') : t('disclaimer');
  return (
    <footer className="bg-surface-card border-t border-outline-subtle mt-auto">
      <div className="max-w-6xl mx-auto px-lg py-md flex flex-wrap items-center justify-between gap-md">
        <p className="font-body text-body-sm text-on-surface-subtle">{displayDisclaimer}</p>
        <div className="no-print">
          {portalMode === 'citizen' ? (
            <button
              type="button"
              onClick={onOpenOperatorPortal}
              className="inline-flex items-center gap-xs font-label text-label-sm text-on-surface-subtle hover:text-primary hover:underline transition-colors duration-150"
            >
              <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                shield_person
              </span>
              <span>{t('cscPortalLink')}</span>
            </button>
          ) : (
            !operatorUser && (
              <button
                type="button"
                onClick={onBackToCitizen}
                className="font-label text-label-sm text-primary hover:underline"
              >
                {t('backToCitizenPortal')}
              </button>
            )
          )}
        </div>
      </div>
    </footer>
  );
};
