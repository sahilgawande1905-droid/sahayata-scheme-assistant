import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, operatorLogin } from '../api/client';
import type { OperatorMeResponse } from '../types/api';

interface OperatorLoginProps {
  onSuccess: (user: OperatorMeResponse) => void;
  onBackToCitizen: () => void;
}

export const OperatorLogin: React.FC<OperatorLoginProps> = ({
  onSuccess,
  onBackToCitizen,
}) => {
  const { t } = useTranslation();
  const [operatorId, setOperatorId] = useState('');
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorId.trim() || !passcode) return;
    setLoading(true);
    setError(null);
    try {
      const res = await operatorLogin(operatorId.trim(), passcode);
      onSuccess({
        operator_id: res.operator_id,
        role: res.role,
        disclaimer: res.disclaimer,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError(t('operatorInvalidCredentials'));
      } else {
        setError(err instanceof Error ? err.message : t('operatorInvalidCredentials'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex-1 max-w-lg w-full mx-auto px-lg py-2xl flex flex-col justify-center">
      <section className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-lg">
        <div className="flex flex-col gap-sm">
          <span className="self-start inline-flex items-center gap-xs px-md py-xs rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
            <span className="material-symbols-outlined text-body-md" aria-hidden="true">
              verified_user
            </span>
            <span>{t('operatorLoginBadge')}</span>
          </span>
          <h1 className="font-headline text-headline-lg text-primary">
            {t('operatorLoginTitle')}
          </h1>
          <p className="font-body text-body-md text-on-surface-subtle">
            {t('operatorLoginSubtext')}
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-md">
          <label htmlFor="operator-id" className="flex flex-col gap-xs">
            <span className="font-label text-label-md text-on-surface">
              {t('operatorIdLabel')}
            </span>
            <input
              id="operator-id"
              type="text"
              autoComplete="username"
              value={operatorId}
              onChange={(e) => setOperatorId(e.target.value)}
              placeholder={t('operatorIdPlaceholder')}
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            />
          </label>

          <label htmlFor="operator-passcode" className="flex flex-col gap-xs">
            <span className="font-label text-label-md text-on-surface">
              {t('operatorPasscodeLabel')}
            </span>
            <input
              id="operator-passcode"
              type="password"
              autoComplete="current-password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={t('operatorPasscodePlaceholder')}
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            />
          </label>

          {import.meta.env.DEV && (
            <p className="font-body text-body-sm text-on-surface-muted bg-surface-subtle border border-outline-subtle rounded-DEFAULT px-md py-sm">
              {'Local dev credentials: Operator ID CSC-MH-01 • Passcode CSC-2026'}
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="p-md rounded-DEFAULT bg-coral-surface text-on-coral-surface border border-coral-border font-body text-body-sm"
            >
              {error}
            </div>
          )}

          <div className="flex flex-col gap-sm pt-xs">
            <button
              type="submit"
              disabled={loading || !operatorId.trim() || !passcode}
              className="w-full inline-flex items-center justify-center gap-sm px-xl py-md rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-opacity duration-150"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                login
              </span>
              <span>{loading ? t('operatorSigningInBtn') : t('operatorSignInBtn')}</span>
            </button>

            <button
              type="button"
              onClick={onBackToCitizen}
              className="w-full inline-flex items-center justify-center gap-xs px-lg py-sm rounded-md bg-surface-card text-primary border border-outline font-label text-label-md hover:bg-surface-subtle transition-colors duration-150"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                arrow_back
              </span>
              <span>{t('backToCitizenPortal')}</span>
            </button>
          </div>
        </form>
      </section>
    </main>
  );
};
