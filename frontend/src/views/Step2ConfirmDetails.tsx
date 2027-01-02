import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TriToggle } from '../components/TriToggle';
import type {
  CitizenProfile,
  Gender,
  IntakeContradiction,
  MaritalStatus,
  Occupation,
  OverrideReasonCode,
  SocialCategory,
} from '../types/api';
import {
  formatFieldValue,
  formatPlainLanguageText,
  getDocLabel,
  getFieldLabel,
  getOverrideReasonLabel,
  OVERRIDE_REASON_OPTIONS,
} from '../utils/labels';

const INDIAN_STATES = [
  '',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Delhi',
  'Jammu and Kashmir',
  'Ladakh',
  'Puducherry',
  'Chandigarh',
];

interface Step2ConfirmDetailsProps {
  profile: Partial<CitizenProfile>;
  onChangeProfile: (updated: Partial<CitizenProfile>) => void;
  contradictions: IntakeContradiction[];
  onDismissContradiction: (field: string, chosenValue: unknown) => void;
  followUpQuestions: string[];
  missingFields: string[];
  extractedFieldNames?: string[];
  heldDocIds?: string[];
  onRemoveHeldDoc?: (docId: string) => void;
  isOperatorAmendment?: boolean;
  initialConfirmedProfile?: Partial<CitizenProfile> | null;
  overrideReasonCode?: OverrideReasonCode | '';
  onChangeOverrideReasonCode?: (code: OverrideReasonCode | '') => void;
  overrideReasonNote?: string;
  onChangeOverrideReasonNote?: (note: string) => void;
  onBack: () => void;
  onConfirm: () => void;
  loading: boolean;
  error: string | null;
}

function parseAttendanceOrNull(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return null;
  if (!/^\d*(?:\.\d*)?$/.test(trimmed)) return null;
  const n = Number.parseFloat(trimmed);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, n));
}

function hasAnyProfileDifference(
  baseline: Partial<CitizenProfile> | null | undefined,
  current: Partial<CitizenProfile>
): boolean {
  const keys = new Set([
    ...Object.keys(baseline ?? {}),
    ...Object.keys(current),
  ]) as Set<keyof CitizenProfile>;
  for (const key of keys) {
    const a = baseline?.[key] ?? null;
    const b = current[key] ?? null;
    if (Array.isArray(a) || Array.isArray(b)) {
      const arrA = Array.isArray(a) ? a : [];
      const arrB = Array.isArray(b) ? b : [];
      if (arrA.length !== arrB.length || arrA.some((v, idx) => v !== arrB[idx])) {
        return true;
      }
    } else if (a !== b) {
      return true;
    }
  }
  return false;
}

export const Step2ConfirmDetails: React.FC<Step2ConfirmDetailsProps> = ({
  profile,
  onChangeProfile,
  contradictions,
  onDismissContradiction,
  followUpQuestions,
  missingFields,
  extractedFieldNames = [],
  heldDocIds = [],
  onRemoveHeldDoc,
  isOperatorAmendment = false,
  initialConfirmedProfile = null,
  overrideReasonCode = '',
  onChangeOverrideReasonCode,
  overrideReasonNote = '',
  onChangeOverrideReasonNote,
  onBack,
  onConfirm,
  loading,
  error,
}) => {
  const { t, i18n } = useTranslation();
  const [attendanceText, setAttendanceText] = useState<string>(
    profile.attendance_pct != null ? String(profile.attendance_pct) : ''
  );
  const hasPreSubValues = Boolean(
    profile.aadhaar_bank_seeded != null ||
      profile.bank_account_status ||
      (profile.expired_certificates && profile.expired_certificates.length > 0) ||
      profile.name_dob_mismatch != null ||
      missingFields.includes('aadhaar_bank_seeded')
  );
  const [riskPanelOpen, setRiskPanelOpen] = useState<boolean>(hasPreSubValues);

  useEffect(() => {
    if (hasPreSubValues) {
      setRiskPanelOpen(true);
    }
  }, [hasPreSubValues]);

  useEffect(() => {
    const currentParsed = parseAttendanceOrNull(attendanceText);
    if (profile.attendance_pct !== currentParsed) {
      setAttendanceText(profile.attendance_pct != null ? String(profile.attendance_pct) : '');
    }
  }, [profile.attendance_pct]);

  const toggleExpiredCert = (docId: string) => {
    const current = profile.expired_certificates ?? [];
    const next = current.includes(docId)
      ? current.filter((id) => id !== docId)
      : [...current, docId];
    updateField('expired_certificates', next.length > 0 ? next : null);
  };

  const updateField = <K extends keyof CitizenProfile>(key: K, val: CitizenProfile[K]) => {
    onChangeProfile({ ...profile, [key]: val });
  };

  const parseIntOrNull = (raw: string, minVal = 0, maxVal?: number): number | null => {
    const cleaned = raw.replace(/[^0-9]/g, '');
    if (!cleaned) return null;
    const n = Number.parseInt(cleaned, 10);
    if (!Number.isFinite(n)) return null;
    const clampedMin = Math.max(minVal, n);
    return maxVal !== undefined ? Math.min(maxVal, clampedMin) : clampedMin;
  };

  const extractedSet = new Set(extractedFieldNames);

  const isFieldMissing = (field: keyof CitizenProfile): boolean =>
    missingFields.includes(field) && profile[field] == null;

  const missingBadge = (field: keyof CitizenProfile) => {
    if (isFieldMissing(field)) {
      return (
        <span
          role="status"
          className="inline-flex items-center px-sm py-0.5 rounded-full bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-sm"
        >
          {t('notAnsweredYet')}
        </span>
      );
    }
    if (extractedSet.has(field) && profile[field] != null) {
      return (
        <span className="inline-flex items-center px-sm py-0.5 rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
          {t('fromYourStoryBadge')}
        </span>
      );
    }
    return null;
  };

  const hasAmendmentChanges = isOperatorAmendment
    ? hasAnyProfileDifference(initialConfirmedProfile, profile)
    : true;
  const amendmentSubmitDisabled =
    loading || (isOperatorAmendment && (!overrideReasonCode || !hasAmendmentChanges));

  const fieldHighlightClass = (field: keyof CitizenProfile) =>
    isFieldMissing(field)
      ? 'p-md rounded-DEFAULT bg-amber-surface border border-amber-border'
      : '';

  const residenceMissing = isFieldMissing('residence_type');

  return (
    <main className="flex-1 max-w-5xl w-full mx-auto px-lg py-2xl flex flex-col gap-xl">
      <div className="flex flex-wrap items-center justify-between gap-md">
        <span className="inline-flex items-center px-md py-xs rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
          {t('step2Badge')}
        </span>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-xs text-primary font-label text-label-md hover:underline"
        >
          <span className="material-symbols-outlined text-title-md" aria-hidden="true">
            arrow_back
          </span>
          <span>{t('editStory')}</span>
        </button>
      </div>

      <section className="flex flex-col gap-xs">
        <h1 className="font-headline text-display-lg text-primary text-balance">
          {t('step2Headline')}
        </h1>
        <p className="font-body text-body-lg text-on-surface-subtle text-pretty">
          {t('step2Subtext')}
        </p>
      </section>

      {followUpQuestions.length > 0 && (
        <section
          role="region"
          aria-label={t('followUpTitle')}
          className="bg-amber-surface text-on-amber-surface border border-amber-border rounded-lg p-lg flex flex-col gap-sm"
        >
          <div className="flex items-center gap-sm">
            <span className="material-symbols-outlined text-title-lg shrink-0" aria-hidden="true">
              help_outline
            </span>
            <h2 className="font-title text-title-md">{t('followUpTitle')}</h2>
          </div>
          <ul className="list-disc pl-lg flex flex-col gap-xs font-body text-body-md">
            {followUpQuestions.map((q, idx) => (
              <li key={idx}>{formatPlainLanguageText(q, i18n.language)}</li>
            ))}
          </ul>
        </section>
      )}

      {contradictions.map((c) => {
        const fieldLabel = getFieldLabel(c.field, i18n.language);
        const prevDisplay = formatFieldValue(c.previous_value, i18n.language);
        const nextDisplay = formatFieldValue(c.new_value, i18n.language);
        const cleanReason = formatPlainLanguageText(c.reason, i18n.language);
        return (
          <section
            key={c.field}
            role="alert"
            className="bg-coral-surface text-on-coral-surface border border-coral-border rounded-lg p-lg flex flex-wrap items-center justify-between gap-md"
          >
            <div className="flex items-center gap-md max-w-2xl">
              <span className="material-symbols-outlined text-title-lg shrink-0" aria-hidden="true">
                error
              </span>
              <div className="flex flex-col gap-xs">
                <span className="font-title text-title-md">
                  {t('quickCheckOnField', { field: fieldLabel })}
                </span>
                <p className="font-body text-body-md">
                  {t('pickRightValue', { reason: cleanReason })}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-sm">
              <button
                type="button"
                onClick={() => onDismissContradiction(c.field, c.previous_value)}
                className="px-md py-sm rounded-md bg-surface-card text-on-coral-surface border border-coral-border font-label text-label-md hover:bg-coral hover:text-on-coral transition-colors duration-150"
              >
                {t('useValue', { value: prevDisplay })}
              </button>
              <button
                type="button"
                onClick={() => onDismissContradiction(c.field, c.new_value)}
                className="px-md py-sm rounded-md bg-surface-card text-on-coral-surface border border-coral-border font-label text-label-md hover:bg-coral hover:text-on-coral transition-colors duration-150"
              >
                {t('useValue', { value: nextDisplay })}
              </button>
            </div>
          </section>
        );
      })}

      {/* Group 1: About You */}
      <section className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-lg">
        <header className="border-b border-outline-subtle pb-md">
          <h2 className="font-headline text-headline-md text-on-surface">{t('aboutYou')}</h2>
        </header>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-lg">
          <label className={`flex flex-col gap-xs ${fieldHighlightClass('age')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">{t('ageLabel')}</span>
              {missingBadge('age')}
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={profile.age ?? ''}
              onChange={(e) => updateField('age', parseIntOrNull(e.target.value, 0, 120))}
              onBlur={() => {
                if (profile.age != null) {
                  updateField('age', Math.min(120, Math.max(0, profile.age)));
                }
              }}
              placeholder={t('notSpecified')}
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md tabular-nums focus:border-primary focus:ring-2 focus:ring-primary-container"
            />
          </label>

          <label className={`flex flex-col gap-xs ${fieldHighlightClass('gender')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">{t('genderLabel')}</span>
              {missingBadge('gender')}
            </div>
            <select
              value={profile.gender ?? ''}
              onChange={(e) => {
                const nextGender = (e.target.value || null) as Gender | null;
                if (nextGender === 'male') {
                  onChangeProfile({
                    ...profile,
                    gender: nextGender,
                    is_pregnant_or_lactating: false,
                  });
                } else if (profile.gender === 'male') {
                  onChangeProfile({
                    ...profile,
                    gender: nextGender,
                    is_pregnant_or_lactating: null,
                  });
                } else {
                  updateField('gender', nextGender);
                }
              }}
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="">{t('notSpecified')}</option>
              <option value="female">{t('female')}</option>
              <option value="male">{t('male')}</option>
              <option value="other">{t('other')}</option>
            </select>
          </label>

          <label className={`flex flex-col gap-xs ${fieldHighlightClass('marital_status')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('maritalStatusLabel')}
              </span>
              {missingBadge('marital_status')}
            </div>
            <select
              value={profile.marital_status ?? ''}
              onChange={(e) =>
                updateField('marital_status', (e.target.value || null) as MaritalStatus | null)
              }
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="">{t('notSpecified')}</option>
              <option value="widow">{t('widow')}</option>
              <option value="married">{t('married')}</option>
              <option value="single">{t('single')}</option>
              <option value="divorced">{t('divorced')}</option>
            </select>
          </label>

          <label className={`flex flex-col gap-xs ${fieldHighlightClass('occupation')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('occupationLabel')}
              </span>
              {missingBadge('occupation')}
            </div>
            <select
              value={profile.occupation ?? ''}
              onChange={(e) =>
                updateField('occupation', (e.target.value || null) as Occupation | null)
              }
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="">{t('notSpecified')}</option>
              <option value="unemployed">{t('unemployed')}</option>
              <option value="farmer">{t('farmer')}</option>
              <option value="student">{t('student')}</option>
              <option value="self_employed">{t('selfEmployed')}</option>
              <option value="salaried">{t('salaried')}</option>
            </select>
          </label>

          <label className={`flex flex-col gap-xs ${fieldHighlightClass('social_category')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('socialCategoryLabel')}
              </span>
              {missingBadge('social_category')}
            </div>
            <select
              value={profile.social_category ?? ''}
              onChange={(e) =>
                updateField('social_category', (e.target.value || null) as SocialCategory | null)
              }
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="">{t('notSpecified')}</option>
              <option value="SC">SC</option>
              <option value="ST">ST</option>
              <option value="OBC">OBC</option>
              <option value="EWS">EWS</option>
              <option value="GENERAL">{t('general')}</option>
            </select>
          </label>

          <div className={`flex flex-col gap-xs ${fieldHighlightClass('bpl_card_holder')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">{t('bplQuestion')}</span>
              {missingBadge('bpl_card_holder')}
            </div>
            <TriToggle
              label={t('bplCardAria')}
              value={profile.bpl_card_holder}
              onChange={(v) => updateField('bpl_card_holder', v)}
              yesLabel={t('yes')}
              noLabel={t('no')}
              unsureLabel={t('notSure')}
            />
          </div>
        </div>
      </section>

      {/* Group 2: Location & Income */}
      <section className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-lg">
        <header className="border-b border-outline-subtle pb-md">
          <h2 className="font-headline text-headline-md text-on-surface">
            {t('locationAndIncome')}
          </h2>
        </header>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-lg">
          <label className={`flex flex-col gap-xs ${fieldHighlightClass('state')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">{t('stateLabel')}</span>
              {missingBadge('state')}
            </div>
            <select
              value={profile.state ?? ''}
              onChange={(e) => updateField('state', e.target.value || null)}
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
            >
              <option value="">{t('notSpecified')}</option>
              {INDIAN_STATES.filter(Boolean).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </label>

          <label className={`flex flex-col gap-xs ${fieldHighlightClass('annual_income_inr')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('annualIncomeLabel')}
              </span>
              {missingBadge('annual_income_inr')}
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={profile.annual_income_inr ?? ''}
              onChange={(e) => updateField('annual_income_inr', parseIntOrNull(e.target.value, 0))}
              onBlur={() => {
                if (profile.annual_income_inr != null) {
                  updateField('annual_income_inr', Math.max(0, profile.annual_income_inr));
                }
              }}
              placeholder={t('notSpecified')}
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md tabular-nums focus:border-primary focus:ring-2 focus:ring-primary-container"
            />
          </label>

          <div
            className={`md:col-span-2 p-lg rounded-lg border flex flex-col gap-sm ${
              residenceMissing
                ? 'bg-amber-surface border-amber-border'
                : 'bg-surface-subtle border-outline-subtle'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <span
                className={`font-title text-title-md ${
                  residenceMissing ? 'text-on-amber-surface' : 'text-on-surface'
                }`}
              >
                {t('homeAreaLabel')}
              </span>
              {residenceMissing ? (
                <span
                  role="status"
                  className="inline-flex items-center px-md py-xs rounded-full bg-amber-surface text-on-amber-surface border border-amber-border font-label text-label-sm"
                >
                  {t('notAnsweredYet')}
                </span>
              ) : (
                extractedSet.has('residence_type') &&
                profile.residence_type != null && (
                  <span className="inline-flex items-center px-sm py-0.5 rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
                    {t('fromYourStoryBadge')}
                  </span>
                )
              )}
            </div>
            <p
              className={`font-body text-body-md ${
                residenceMissing ? 'text-on-amber-surface' : 'text-on-surface-subtle'
              }`}
            >
              {t('homeAreaQuestion')}
            </p>
            <div
              className="grid grid-cols-3 gap-sm max-w-md"
              role="group"
              aria-label={t('homeAreaLabel')}
            >
              {[
                { label: t('village'), val: 'rural' as const },
                { label: t('city'), val: 'urban' as const },
                { label: t('notSure'), val: null },
              ].map((opt) => {
                const active = (profile.residence_type ?? null) === opt.val;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => updateField('residence_type', opt.val)}
                    className={
                      active
                        ? 'px-md py-sm rounded-DEFAULT bg-primary text-on-primary font-label text-label-md border border-primary'
                        : 'px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface font-label text-label-md border border-outline hover:bg-primary hover:text-on-primary'
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={`flex flex-col gap-xs ${fieldHighlightClass('income_tax_payer')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('incomeTaxQuestion')}
              </span>
              {missingBadge('income_tax_payer')}
            </div>
            <TriToggle
              label={t('incomeTaxAria')}
              value={profile.income_tax_payer}
              onChange={(v) => updateField('income_tax_payer', v)}
              yesLabel={t('yes')}
              noLabel={t('no')}
              unsureLabel={t('notSure')}
            />
          </div>

          <div className={`flex flex-col gap-xs ${fieldHighlightClass('owns_pucca_house')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('puccaHouseQuestion')}
              </span>
              {missingBadge('owns_pucca_house')}
            </div>
            <TriToggle
              label={t('puccaHouseAria')}
              value={profile.owns_pucca_house}
              onChange={(v) => updateField('owns_pucca_house', v)}
              yesLabel={t('yes')}
              noLabel={t('no')}
              unsureLabel={t('notSure')}
            />
          </div>

          <div className={`flex flex-col gap-xs md:col-span-2 ${fieldHighlightClass('gram_sabha_priority')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('gramSabhaQuestion')}
              </span>
              {missingBadge('gram_sabha_priority')}
            </div>
            <div className="max-w-md">
              <TriToggle
                label={t('gramSabhaAria')}
                value={profile.gram_sabha_priority}
                onChange={(v) => updateField('gram_sabha_priority', v)}
                yesLabel={t('yes')}
                noLabel={t('no')}
                unsureLabel={t('notSure')}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Group 3: Bank & Documents */}
      <section className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-lg">
        <header className="border-b border-outline-subtle pb-md">
          <h2 className="font-headline text-headline-md text-on-surface">{t('bankAndDocs')}</h2>
        </header>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-lg">
          <div className={`flex flex-col gap-xs ${fieldHighlightClass('owns_cultivable_land')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('cultivableLandQuestion')}
              </span>
              {missingBadge('owns_cultivable_land')}
            </div>
            <TriToggle
              label={t('cultivableLandAria')}
              value={profile.owns_cultivable_land}
              onChange={(v) => updateField('owns_cultivable_land', v)}
              yesLabel={t('yes')}
              noLabel={t('no')}
              unsureLabel={t('notSure')}
            />
          </div>

          {profile.gender !== 'male' && (
            <div className={`flex flex-col gap-xs ${fieldHighlightClass('is_pregnant_or_lactating')}`}>
              <div className="flex items-center justify-between gap-xs">
                <span className="font-label text-label-md text-on-surface">
                  {t('pregnantQuestion')}
                </span>
                {missingBadge('is_pregnant_or_lactating')}
              </div>
              <TriToggle
                label={t('pregnantAria')}
                value={profile.is_pregnant_or_lactating}
                onChange={(v) => updateField('is_pregnant_or_lactating', v)}
                yesLabel={t('yes')}
                noLabel={t('no')}
                unsureLabel={t('notSure')}
              />
            </div>
          )}

          <div className={`flex flex-col gap-xs ${fieldHighlightClass('skill_center_enrolled')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('skillCenterQuestion')}
              </span>
              {missingBadge('skill_center_enrolled')}
            </div>
            <TriToggle
              label={t('skillCenterAria')}
              value={profile.skill_center_enrolled}
              onChange={(v) => updateField('skill_center_enrolled', v)}
              yesLabel={t('yes')}
              noLabel={t('no')}
              unsureLabel={t('notSure')}
            />
          </div>

          <label className={`flex flex-col gap-xs ${fieldHighlightClass('attendance_pct')}`}>
            <div className="flex items-center justify-between gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('attendanceLabel')}
              </span>
              {missingBadge('attendance_pct')}
            </div>
            <input
              type="text"
              inputMode="decimal"
              value={attendanceText}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '' || /^\d*(?:\.\d*)?$/.test(raw)) {
                  const parsed = parseAttendanceOrNull(raw);
                  if (parsed !== null && Number.parseFloat(raw) > 100) {
                    setAttendanceText('100');
                  } else {
                    setAttendanceText(raw);
                  }
                  updateField('attendance_pct', parsed);
                }
              }}
              onBlur={() =>
                setAttendanceText(profile.attendance_pct != null ? String(profile.attendance_pct) : '')
              }
              placeholder={t('notSpecified')}
              className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md tabular-nums focus:border-primary focus:ring-2 focus:ring-primary-container"
            />
          </label>
        </div>
      </section>

      {/* Collapsible Pre-Submission Bank & Document Check (Optional) */}
      <section className="bg-surface-card border border-outline-subtle rounded-lg p-xl shadow-sm flex flex-col gap-md">
        <button
          type="button"
          aria-expanded={riskPanelOpen}
          onClick={() => setRiskPanelOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded-md"
        >
          <div className="flex flex-col gap-0.5">
            <span className="font-headline text-headline-md text-on-surface">
              {t('preSubCheckTitle')}
            </span>
            <span className="font-body text-body-sm text-on-surface-subtle">
              {t('preSubCheckSubtitle')}
            </span>
          </div>
          <span
            className="material-symbols-outlined text-headline-md text-primary shrink-0"
            aria-hidden="true"
          >
            {riskPanelOpen ? 'expand_less' : 'expand_more'}
          </span>
        </button>

        {riskPanelOpen && (
          <div className="pt-md border-t border-outline-subtle grid grid-cols-1 md:grid-cols-2 gap-lg">
            <div className={`flex flex-col gap-xs ${fieldHighlightClass('aadhaar_bank_seeded')}`}>
              <div className="flex items-center justify-between gap-xs">
                <span className="font-label text-label-md text-on-surface">
                  {t('aadhaarBankQuestion')}
                </span>
                {missingBadge('aadhaar_bank_seeded')}
              </div>
              <TriToggle
                label={t('aadhaarBankAria')}
                value={profile.aadhaar_bank_seeded}
                onChange={(v) => updateField('aadhaar_bank_seeded', v)}
                yesLabel={t('yes')}
                noLabel={t('no')}
                unsureLabel={t('notSure')}
              />
            </div>

            <div className="flex flex-col gap-xs">
              <div className="flex items-center justify-between gap-xs">
                <span className="font-label text-label-md text-on-surface">
                  {t('bankStatusLabel')}
                </span>
                {missingBadge('bank_account_status')}
              </div>
              <div className="grid grid-cols-3 gap-sm" role="group" aria-label={t('bankStatusLabel')}>
                {[
                  { label: t('bankStatusActive'), val: 'active' as string | null },
                  { label: t('bankStatusDormant'), val: 'dormant' as string | null },
                  { label: t('notSure'), val: null },
                ].map((opt) => {
                  const current = profile.bank_account_status
                    ? ['dormant', 'blocked', 'frozen'].includes(profile.bank_account_status.toLowerCase())
                      ? 'dormant'
                      : profile.bank_account_status.toLowerCase()
                    : null;
                  const active = current === opt.val;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => updateField('bank_account_status', opt.val)}
                      className={
                        active
                          ? 'px-sm py-sm rounded-DEFAULT bg-primary text-on-primary font-label text-label-sm border border-primary transition-colors duration-150'
                          : 'px-sm py-sm rounded-DEFAULT bg-surface-card text-on-surface-subtle font-label text-label-sm border border-outline hover:bg-surface-subtle transition-colors duration-150'
                      }
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-xs md:col-span-2">
              <div className="flex items-center justify-between gap-xs">
                <span className="font-label text-label-md text-on-surface">
                  {t('demographicMismatchLabel')}
                </span>
                {missingBadge('name_dob_mismatch')}
              </div>
              <div
                className="grid grid-cols-1 sm:grid-cols-3 gap-sm max-w-2xl"
                role="group"
                aria-label={t('demographicMismatchLabel')}
              >
                {[
                  { label: t('demographicMatch'), val: false as boolean | null },
                  { label: t('demographicMismatchFound'), val: true as boolean | null },
                  { label: t('notSure'), val: null },
                ].map((opt) => {
                  const current = profile.name_dob_mismatch ?? null;
                  const active = current === opt.val;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => updateField('name_dob_mismatch', opt.val)}
                      className={
                        active
                          ? 'px-sm py-sm rounded-DEFAULT bg-primary text-on-primary font-label text-label-sm border border-primary transition-colors duration-150'
                          : 'px-sm py-sm rounded-DEFAULT bg-surface-card text-on-surface-subtle font-label text-label-sm border border-outline hover:bg-surface-subtle transition-colors duration-150'
                      }
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-xs md:col-span-2">
              <div className="flex items-center justify-between gap-xs">
                <span className="font-label text-label-md text-on-surface">
                  {t('expiredCertsLabel')}
                </span>
                {missingBadge('expired_certificates')}
              </div>
              <div className="flex flex-wrap gap-md pt-xs">
                {[
                  { id: 'DOC_INCOME_CERT', label: t('certIncome') },
                  { id: 'DOC_CASTE_CERT', label: t('certCaste') },
                  { id: 'DOC_DOMICILE', label: t('certDomicile') },
                ].map((cert) => {
                  const checked = (profile.expired_certificates ?? []).includes(cert.id);
                  return (
                    <label
                      key={cert.id}
                      className="inline-flex items-center gap-xs font-body text-body-sm text-on-surface cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleExpiredCert(cert.id)}
                        className="w-4 h-4 rounded-sm border-outline text-primary focus:ring-primary"
                      />
                      <span>{cert.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {heldDocIds.length > 0 && (
        <section
          aria-label={t('detectedHeldDocsTitle')}
          className="bg-emerald-surface text-on-emerald-surface border border-emerald-border rounded-lg p-lg flex flex-col gap-sm"
        >
          <div className="flex flex-col gap-0.5">
            <h2 className="font-title text-title-md">{t('detectedHeldDocsTitle')}</h2>
            <p className="font-body text-body-sm">{t('detectedHeldDocsHint')}</p>
          </div>
          <div className="flex flex-wrap gap-sm">
            {heldDocIds.map((docId) => {
              const docLabel = getDocLabel(docId, i18n.language);
              return (
                <span
                  key={docId}
                  className="inline-flex items-center gap-xs px-md py-xs rounded-full bg-surface-card text-on-emerald-surface border border-emerald-border font-label text-label-sm"
                >
                  <span className="material-symbols-outlined text-body-md" aria-hidden="true">
                    task_alt
                  </span>
                  <span>{docLabel}</span>
                  {onRemoveHeldDoc && (
                    <button
                      type="button"
                      onClick={() => onRemoveHeldDoc(docId)}
                      aria-label={t('removeDocAria', { doc: docLabel })}
                      className="ml-xs inline-flex items-center justify-center rounded-full hover:bg-emerald-surface p-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    >
                      <span className="material-symbols-outlined text-body-sm" aria-hidden="true">
                        close
                      </span>
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        </section>
      )}

      {isOperatorAmendment && (
        <section className="bg-amber-surface text-on-amber-surface border border-amber-border rounded-lg p-xl flex flex-col gap-md">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-title text-title-md">{t('auditedAmendmentSectionTitle')}</h2>
            <p className="font-body text-body-sm">{t('auditedAmendmentSectionHint')}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-md">
            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('reasonForCorrectionLabel')}
              </span>
              <select
                value={overrideReasonCode}
                onChange={(e) =>
                  onChangeOverrideReasonCode?.(e.target.value as OverrideReasonCode | '')
                }
                className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
              >
                <option value="">{t('selectReasonPlaceholder')}</option>
                {OVERRIDE_REASON_OPTIONS.map((code) => (
                  <option key={code} value={code}>
                    {getOverrideReasonLabel(code, i18n.language)}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-md text-on-surface">
                {t('amendmentNoteLabel')}
              </span>
              <input
                type="text"
                maxLength={240}
                value={overrideReasonNote}
                onChange={(e) => onChangeOverrideReasonNote?.(e.target.value)}
                placeholder={t('amendmentNotePlaceholder')}
                className="w-full px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface border border-outline font-body text-body-md focus:border-primary focus:ring-2 focus:ring-primary-container"
              />
            </label>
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

      <div className="flex items-center justify-end gap-md pt-sm">
        <button
          type="button"
          disabled={amendmentSubmitDisabled}
          onClick={onConfirm}
          className="inline-flex items-center justify-center gap-sm px-xl py-md rounded-md bg-primary text-on-primary font-label text-label-lg hover:opacity-95 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-opacity duration-150"
        >
          <span>
            {loading
              ? isOperatorAmendment
                ? t('savingCorrectionBtn')
                : t('evaluatingBtn')
              : isOperatorAmendment
                ? t('saveAuditedCorrectionBtn')
                : t('confirmBtn')}
          </span>
          <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
            arrow_forward
          </span>
        </button>
      </div>
    </main>
  );
};
