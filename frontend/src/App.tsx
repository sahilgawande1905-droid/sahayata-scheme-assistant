import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  buildReadinessDag,
  clearOperatorSessionTokens,
  clearOperatorToken,
  evaluateSchemes,
  extractIntake,
  getOperatorToken,
  getReadinessSession,
  getSessionDetail,
  operatorMe,
  patchSessionDraft,
  updateReadinessDoc,
} from './api/client';
import {
  FooterBanner,
  TopBar,
  type OperatorTab,
  type PortalMode,
} from './components/Layout';
import type {
  CitizenProfile,
  DocStatus,
  IntakeContradiction,
  LanguageCode,
  OperatorMeResponse,
  OverrideReasonCode,
  ReadinessDagResponse,
  RiskWarning,
  SchemeEvaluation,
  SessionDetailResponse,
} from './types/api';
import { HelperConsole } from './views/HelperConsole';
import { OperatorLogin } from './views/OperatorLogin';
import { QualityScorecard } from './views/QualityScorecard';
import { Step1TellUs } from './views/Step1TellUs';
import { Step2ConfirmDetails } from './views/Step2ConfirmDetails';
import { Step3SchemeMatches } from './views/Step3SchemeMatches';
import { Step4VisitPlan } from './views/Step4VisitPlan';

type WizardStep = 1 | 2 | 3 | 4;

const STORAGE_KEYS = {
  SESSION_ID: 'sahayata_session_id',
  STEP: 'sahayata_step',
  OP_SESSION_ID: 'sahayata_operator_session_id',
  OP_STEP: 'sahayata_operator_step',
  LANG: 'sahayata_language',
  PORTAL_MODE: 'sahayata_portal_mode',
  OPERATOR_TAB: 'sahayata_operator_tab',
} as const;

const SESSION_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

function isValidSessionId(val: string | null): val is string {
  return Boolean(val && SESSION_ID_RE.test(val));
}

function isLanguageCode(val: string | null): val is LanguageCode {
  return val === 'en' || val === 'hi' || val === 'mr';
}

function isPortalMode(val: string | null): val is PortalMode {
  return val === 'citizen' || val === 'operator';
}

function isOperatorTab(val: string | null): val is OperatorTab {
  return val === 'queue' || val === 'intake' || val === 'audit';
}

function parseStep(val: string | null): WizardStep {
  if (val === '2') return 2;
  if (val === '3') return 3;
  if (val === '4') return 4;
  return 1;
}

function syncSessionUrlParam(sessionId: string | null): void {
  const url = new URL(window.location.href);
  if (sessionId) {
    url.searchParams.set('session', sessionId);
  } else {
    url.searchParams.delete('session');
  }
  window.history.replaceState(null, '', url.toString());
}

export const App: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [portalMode, setPortalMode] = useState<PortalMode>('citizen');
  const [operatorTab, setOperatorTab] = useState<OperatorTab>('queue');
  const [operatorUser, setOperatorUser] = useState<OperatorMeResponse | null>(null);
  const [checkingOperatorAuth, setCheckingOperatorAuth] = useState(false);

  const [language, setLanguage] = useState<LanguageCode>('en');
  const [step, setStep] = useState<WizardStep>(1);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isProfileConfirmed, setIsProfileConfirmed] = useState(false);
  const [rawText, setRawText] = useState('');
  const [profile, setProfile] = useState<Partial<CitizenProfile>>({});
  const [initialConfirmedProfile, setInitialConfirmedProfile] =
    useState<Partial<CitizenProfile> | null>(null);
  const [extractedFieldNames, setExtractedFieldNames] = useState<string[]>([]);
  const [contradictions, setContradictions] = useState<IntakeContradiction[]>([]);
  const [followUpQuestions, setFollowUpQuestions] = useState<string[]>([]);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [evaluations, setEvaluations] = useState<SchemeEvaluation[]>([]);
  const [riskWarnings, setRiskWarnings] = useState<RiskWarning[]>([]);
  const [dag, setDag] = useState<ReadinessDagResponse | null>(null);
  const [checklistSchemeIds, setChecklistSchemeIds] = useState<string[]>([]);
  const [heldDocIds, setHeldDocIds] = useState<string[]>([]);
  const [completedMap, setCompletedMap] = useState<Record<string, boolean>>({});
  const [docStatusMap, setDocStatusMap] = useState<Record<string, DocStatus>>({});
  const [overrideReasonCode, setOverrideReasonCode] = useState<OverrideReasonCode | ''>('');
  const [overrideReasonNote, setOverrideReasonNote] = useState('');
  const [preferredQueueSessionId, setPreferredQueueSessionId] = useState<string | null>(null);
  const [disclaimer, setDisclaimer] = useState<string | undefined>(undefined);

  const [restoring, setRestoring] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hydratedRef = useRef(false);
  const transitionSeqRef = useRef(0);
  const docPatchSeqRef = useRef<Record<string, number>>({});

  const clearPersistedSession = () => {
    localStorage.removeItem(STORAGE_KEYS.SESSION_ID);
    localStorage.setItem(STORAGE_KEYS.STEP, '1');
    sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
    sessionStorage.removeItem(STORAGE_KEYS.OP_STEP);
    syncSessionUrlParam(null);
  };

  const resetWizardState = () => {
    setStep(1);
    setLoading(false);
    setSessionId(null);
    setIsProfileConfirmed(false);
    setRawText('');
    setProfile({});
    setInitialConfirmedProfile(null);
    setExtractedFieldNames([]);
    setContradictions([]);
    setFollowUpQuestions([]);
    setMissingFields([]);
    setEvaluations([]);
    setRiskWarnings([]);
    setDag(null);
    setChecklistSchemeIds([]);
    setHeldDocIds([]);
    setCompletedMap({});
    setDocStatusMap({});
    setOverrideReasonCode('');
    setOverrideReasonNote('');
    setDisclaimer(undefined);
    setError(null);
  };

  // Restore session & operator workspace state on initial page load / F5 refresh
  useEffect(() => {
    let cancelled = false;

    const restore = async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const rawUrlSession = urlParams.get('session');
      const urlSession = isValidSessionId(rawUrlSession) ? rawUrlSession : null;
      if (rawUrlSession && !urlSession) {
        syncSessionUrlParam(null);
      }

      const rawStoredSession = localStorage.getItem(STORAGE_KEYS.SESSION_ID);
      const storedSession = isValidSessionId(rawStoredSession) ? rawStoredSession : null;
      if (rawStoredSession && !storedSession) {
        localStorage.removeItem(STORAGE_KEYS.SESSION_ID);
      }

      const savedStep = parseStep(localStorage.getItem(STORAGE_KEYS.STEP));
      const savedLang = localStorage.getItem(STORAGE_KEYS.LANG);
      const savedPortal = sessionStorage.getItem(STORAGE_KEYS.PORTAL_MODE);
      const savedOpTab = sessionStorage.getItem(STORAGE_KEYS.OPERATOR_TAB);
      const restoredPortalMode: PortalMode = isPortalMode(savedPortal) ? savedPortal : 'citizen';

      if (isLanguageCode(savedLang)) {
        setLanguage(savedLang);
        void i18n.changeLanguage(savedLang);
      }
      if (isPortalMode(savedPortal)) {
        setPortalMode(savedPortal);
      }
      if (isOperatorTab(savedOpTab)) {
        setOperatorTab(savedOpTab);
      }

      let verifiedOpUser: OperatorMeResponse | null = null;
      const existingOpToken = getOperatorToken();
      if (existingOpToken) {
        try {
          const me = await operatorMe();
          if (!cancelled) {
            verifiedOpUser = me;
            setOperatorUser(me);
          }
        } catch (authErr) {
          if (!cancelled) {
            if (authErr instanceof ApiError && authErr.status === 401) {
              clearOperatorToken();
              clearOperatorSessionTokens();
              setOperatorUser(null);
            }
          }
        }
      }

      if (restoredPortalMode === 'operator' && !verifiedOpUser) {
        syncSessionUrlParam(null);
        if (!cancelled) {
          hydratedRef.current = true;
          setRestoring(false);
        }
        return;
      }

      const rawOpStoredSession = sessionStorage.getItem(STORAGE_KEYS.OP_SESSION_ID);
      const opStoredSession = isValidSessionId(rawOpStoredSession) ? rawOpStoredSession : null;
      if (rawOpStoredSession && !opStoredSession) {
        sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
      }

      const targetSessionId =
        restoredPortalMode === 'operator' ? opStoredSession : urlSession || storedSession;
      const effectiveSavedStep =
        restoredPortalMode === 'operator'
          ? parseStep(sessionStorage.getItem(STORAGE_KEYS.OP_STEP))
          : savedStep;

      if (restoredPortalMode === 'operator') {
        syncSessionUrlParam(null);
      }

      if (!targetSessionId) {
        if (!cancelled) {
          hydratedRef.current = true;
          setRestoring(false);
        }
        return;
      }

      try {
        const detail = await getSessionDetail(targetSessionId);
        if (cancelled) return;

        setSessionId(detail.session_id);
        setIsProfileConfirmed(detail.is_profile_confirmed);
        setRawText(detail.raw_input_text ?? '');
        setProfile(detail.confirmed_profile ?? detail.extracted_profile ?? {});
        setInitialConfirmedProfile(
          detail.is_profile_confirmed ? detail.confirmed_profile ?? null : null
        );
        setExtractedFieldNames(detail.intake_meta?.extracted_field_names ?? []);
        setEvaluations(detail.evaluation_results ?? []);
        setRiskWarnings(detail.risk_warnings ?? []);
        setFollowUpQuestions(detail.intake_meta?.follow_up_questions ?? []);
        setMissingFields(detail.intake_meta?.missing_fields ?? []);
        setContradictions(detail.intake_meta?.contradictions ?? []);
        const restoredHeldIds = detail.already_held_doc_ids ?? [];
        setHeldDocIds(restoredHeldIds);
        setDisclaimer(detail.disclaimer);

        if (!isLanguageCode(savedLang) && isLanguageCode(detail.language)) {
          setLanguage(detail.language);
          void i18n.changeLanguage(detail.language);
        }

        const evals = detail.evaluation_results ?? [];
        const hasProfile = Boolean(detail.confirmed_profile ?? detail.extracted_profile);
        let resolvedStep: WizardStep = effectiveSavedStep;

        if (restoredPortalMode === 'citizen' && urlSession && !storedSession && effectiveSavedStep === 1) {
          resolvedStep = evals.length > 0 ? 3 : hasProfile ? 2 : 1;
        }

        if (resolvedStep === 4) {
          try {
            const persisted = await getReadinessSession(detail.session_id);
            if (cancelled) return;

            const map: Record<string, boolean> = {};
            const statusMap: Record<string, DocStatus> = {};
            const schemeIdSet = new Set<string>();
            persisted.documents.forEach((d) => {
              map[d.doc_id] = d.is_completed;
              statusMap[d.doc_id] = d.status;
              d.selected_scheme_ids.forEach((sid) => schemeIdSet.add(sid));
            });

            const fallbackSchemeIds = evals
              .filter((e) => e.status === 'ELIGIBLE')
              .map((e) => e.scheme_id);
            const incompleteFallbackIds = evals
              .filter((e) => e.status === 'INCOMPLETE')
              .map((e) => e.scheme_id);
            const schemeIds =
              schemeIdSet.size > 0
                ? Array.from(schemeIdSet)
                : fallbackSchemeIds.length > 0
                  ? fallbackSchemeIds
                  : incompleteFallbackIds;

            if (schemeIds.length > 0) {
              const dagRes = await buildReadinessDag({
                session_id: detail.session_id,
                scheme_ids: schemeIds,
                already_held_doc_ids: restoredHeldIds,
              });
              if (cancelled) return;
              setChecklistSchemeIds(schemeIds);
              setHeldDocIds(restoredHeldIds);
              setDag(dagRes);
              setCompletedMap(map);
              setDocStatusMap(statusMap);
              setRiskWarnings(detail.risk_warnings ?? persisted.risk_warnings ?? []);
              setStep(4);
            } else {
              setStep(evals.length > 0 ? 3 : hasProfile ? 2 : 1);
            }
          } catch (step4Err) {
            if (!cancelled) {
              if (
                !(
                  step4Err instanceof ApiError &&
                  (step4Err.status === 401 || step4Err.status === 403 || step4Err.status === 404)
                )
              ) {
                setError(
                  step4Err instanceof Error
                    ? step4Err.message
                    : t('restoreSessionError')
                );
              }
              setStep(evals.length > 0 ? 3 : hasProfile ? 2 : 1);
            }
          }
        } else if (resolvedStep === 3) {
          if (evals.length > 0 && !detail.risk_warnings) {
            try {
              const persisted = await getReadinessSession(detail.session_id);
              if (!cancelled) {
                setRiskWarnings(persisted.risk_warnings ?? []);
              }
            } catch (step3Err) {
              if (
                !cancelled &&
                !(
                  step3Err instanceof ApiError &&
                  (step3Err.status === 401 || step3Err.status === 403 || step3Err.status === 404)
                )
              ) {
                setError(
                  step3Err instanceof Error ? step3Err.message : t('restoreSessionError')
                );
              }
            }
          }
          setStep(evals.length > 0 ? 3 : hasProfile ? 2 : 1);
        } else if (resolvedStep === 2) {
          setStep(hasProfile || detail.raw_input_text ? 2 : 1);
        } else {
          setStep(1);
        }
      } catch (err) {
        if (!cancelled) {
          if (
            err instanceof ApiError &&
            (err.status === 401 || err.status === 403 || err.status === 404)
          ) {
            if (restoredPortalMode === 'operator') {
              sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
              sessionStorage.removeItem(STORAGE_KEYS.OP_STEP);
              resetWizardState();
              if (err.status === 401) {
                clearOperatorToken();
                clearOperatorSessionTokens();
                setOperatorUser(null);
              }
            } else {
              clearPersistedSession();
              setSessionId(null);
              setIsProfileConfirmed(false);
              setStep(1);
            }
          } else {
            setSessionId(targetSessionId);
            setError(err instanceof Error && err.message ? err.message : t('restoreSessionError'));
          }
        }
      } finally {
        if (!cancelled) {
          hydratedRef.current = true;
          setRestoring(false);
        }
      }
    };

    void restore();
    return () => {
      cancelled = true;
    };
  }, [i18n]);

  // Persist active state to localStorage/sessionStorage & mirror citizen sessionId in URL query param
  useEffect(() => {
    if (!hydratedRef.current) return;

    if (portalMode === 'citizen') {
      if (sessionId) {
        localStorage.setItem(STORAGE_KEYS.SESSION_ID, sessionId);
      } else {
        localStorage.removeItem(STORAGE_KEYS.SESSION_ID);
      }
      syncSessionUrlParam(sessionId);
      localStorage.setItem(STORAGE_KEYS.STEP, String(step));
    } else if (operatorUser) {
      if (sessionId) {
        sessionStorage.setItem(STORAGE_KEYS.OP_SESSION_ID, sessionId);
      } else {
        sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
      }
      sessionStorage.setItem(STORAGE_KEYS.OP_STEP, String(step));
      syncSessionUrlParam(null);
    } else {
      syncSessionUrlParam(null);
    }

    localStorage.setItem(STORAGE_KEYS.LANG, language);
    sessionStorage.setItem(STORAGE_KEYS.PORTAL_MODE, portalMode);
    sessionStorage.setItem(STORAGE_KEYS.OPERATOR_TAB, operatorTab);
  }, [sessionId, step, portalMode, operatorUser, operatorTab, language]);

  const goToStep = (nextStep: WizardStep) => {
    transitionSeqRef.current += 1;
    setLoading(false);
    setError(null);
    setStep(nextStep);
  };

  const handleOpenOperatorPortal = async () => {
    setPortalMode('operator');
    setError(null);
    syncSessionUrlParam(null);
    const token = getOperatorToken();
    if (!token) {
      setOperatorUser(null);
      return;
    }
    if (operatorUser) {
      sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
      sessionStorage.removeItem(STORAGE_KEYS.OP_STEP);
      resetWizardState();
      return;
    }
    setCheckingOperatorAuth(true);
    try {
      const me = await operatorMe();
      sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
      sessionStorage.removeItem(STORAGE_KEYS.OP_STEP);
      resetWizardState();
      setOperatorUser(me);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearOperatorToken();
        clearOperatorSessionTokens();
        setOperatorUser(null);
      }
    } finally {
      setCheckingOperatorAuth(false);
    }
  };

  const handleBackToCitizen = () => {
    transitionSeqRef.current += 1;
    setError(null);
    if (operatorUser) {
      resetWizardState();
      syncSessionUrlParam(null);
    }
    setPortalMode('citizen');
  };

  const handleOperatorLogout = () => {
    transitionSeqRef.current += 1;
    clearOperatorToken();
    clearOperatorSessionTokens();
    setOperatorUser(null);
    setPreferredQueueSessionId(null);
    setPortalMode('citizen');
    setOperatorTab('queue');
    clearPersistedSession();
    resetWizardState();
  };

  const handleOperatorAuthExpired = () => {
    transitionSeqRef.current += 1;
    clearOperatorToken();
    clearOperatorSessionTokens();
    setOperatorUser(null);
    setPortalMode('operator');
    setLoading(false);
    setError(null);
  };

  const handleLanguageChange = (lang: LanguageCode) => {
    setLanguage(lang);
    void i18n.changeLanguage(lang);
    const wizardVisible =
      portalMode === 'citizen' ||
      (portalMode === 'operator' && Boolean(operatorUser) && operatorTab === 'intake');
    if (sessionId && evaluations.length > 0 && (step === 3 || step === 4) && wizardVisible) {
      const seq = ++transitionSeqRef.current;
      const isOperator = portalMode === 'operator' && Boolean(operatorUser);
      void (async () => {
        try {
          const res = await evaluateSchemes({
            session_id: sessionId,
            confirmed: true,
            confirmed_profile: profile,
            language: lang,
            mode: isOperator ? 'csc_operator' : 'citizen',
            ...(isOperator ? { operator_override: true } : {}),
          });
          if (transitionSeqRef.current !== seq) return;
          setEvaluations(res.evaluations);
          setRiskWarnings(res.risk_warnings);
          setDisclaimer(res.disclaimer);
        } catch (err) {
          if (transitionSeqRef.current !== seq) return;
          if (isOperator && err instanceof ApiError && err.status === 401) {
            handleOperatorAuthExpired();
            return;
          }
          if (!(err instanceof ApiError && (err.status === 403 || err.status === 409))) {
            setError(err instanceof Error ? err.message : 'Failed to translate evaluation');
          }
        }
      })();
    }
  };

  const handleStartNewCheck = () => {
    transitionSeqRef.current += 1;
    setPreferredQueueSessionId(null);
    if (portalMode === 'operator' && operatorUser) {
      sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
      sessionStorage.removeItem(STORAGE_KEYS.OP_STEP);
      resetWizardState();
      setOperatorTab('intake');
    } else {
      clearPersistedSession();
      resetWizardState();
      setPortalMode('citizen');
    }
  };

  const handleExtract = async () => {
    const seq = ++transitionSeqRef.current;
    const isOperator = portalMode === 'operator' && Boolean(operatorUser);
    const startFreshSession = isProfileConfirmed;
    const preSelectedHeld = startFreshSession ? [] : heldDocIds;
    setLoading(true);
    setError(null);
    try {
      const res = await extractIntake({
        session_id: startFreshSession ? null : sessionId,
        raw_text: rawText,
        language,
        mode: isOperator ? 'csc_operator' : 'citizen',
        existing_profile: startFreshSession ? {} : profile,
        ...(preSelectedHeld.length > 0 ? { already_held_doc_ids: preSelectedHeld } : {}),
      });
      if (transitionSeqRef.current !== seq) return;
      let nextHeld = res.detected_held_doc_ids ?? [];
      if (preSelectedHeld.length > 0) {
        try {
          const synced = await getSessionDetail(res.session_id);
          if (transitionSeqRef.current !== seq) return;
          nextHeld = synced.already_held_doc_ids ?? nextHeld;
        } catch {
          nextHeld = Array.from(new Set([...preSelectedHeld, ...nextHeld]));
        }
      }
      setSessionId(res.session_id);
      setIsProfileConfirmed(false);
      setInitialConfirmedProfile(null);
      setProfile(res.extracted_profile);
      setExtractedFieldNames(res.extracted_field_names ?? []);
      setContradictions(res.contradictions);
      setFollowUpQuestions(res.follow_up_questions ?? []);
      setMissingFields(res.missing_fields ?? []);
      setEvaluations([]);
      setRiskWarnings([]);
      setDag(null);
      setChecklistSchemeIds([]);
      setHeldDocIds(nextHeld);
      setCompletedMap({});
      setDocStatusMap({});
      setOverrideReasonCode('');
      setOverrideReasonNote('');
      setDisclaimer(res.disclaimer);
      setStep(2);
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
      if (isOperator && err instanceof ApiError && err.status === 401) {
        handleOperatorAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to extract details');
    } finally {
      if (transitionSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const handleToggleDeskDoc = (docId: string) => {
    setHeldDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const handleRemoveHeldDocStep2 = (docId: string) => {
    const nextHeld = heldDocIds.filter((id) => id !== docId);
    const isOperator = portalMode === 'operator' && Boolean(operatorUser);
    setHeldDocIds(nextHeld);
    if (sessionId && !isProfileConfirmed) {
      void patchSessionDraft(sessionId, { already_held_doc_ids: nextHeld }).catch((err) => {
        if (isOperator && err instanceof ApiError && err.status === 401) {
          handleOperatorAuthExpired();
        }
      });
    }
  };

  const handleDismissContradiction = (field: string, chosenValue: unknown) => {
    const nextProfile = { ...profile, [field]: chosenValue };
    const nextContradictions = contradictions.filter((c) => c.field !== field);
    const isOperator = portalMode === 'operator' && Boolean(operatorUser);
    setProfile(nextProfile);
    setContradictions(nextContradictions);
    if (sessionId) {
      void patchSessionDraft(sessionId, {
        extracted_profile: nextProfile,
        contradictions: nextContradictions,
      }).catch((err) => {
        if (isOperator && err instanceof ApiError && err.status === 401) {
          handleOperatorAuthExpired();
        }
        // Non-blocking otherwise: local state already updated if session is confirmed or offline
      });
    }
  };

  const handleConfirmEvaluate = async () => {
    const sid = sessionId || `sess_${Date.now()}`;
    const seq = ++transitionSeqRef.current;
    const isOperator = portalMode === 'operator' && Boolean(operatorUser);
    const isAmendment = isOperator && isProfileConfirmed;
    if (isAmendment && !overrideReasonCode) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const trimmedNote = overrideReasonNote.trim();
      const res = await evaluateSchemes({
        session_id: sid,
        confirmed: true,
        confirmed_profile: profile,
        language,
        mode: isOperator ? 'csc_operator' : 'citizen',
        ...(isAmendment
          ? {
              operator_override: true,
              override_reason_code: overrideReasonCode as OverrideReasonCode,
              ...(trimmedNote ? { override_reason_note: trimmedNote } : {}),
            }
          : {}),
      });
      if (transitionSeqRef.current !== seq) return;
      setSessionId(res.session_id);
      setIsProfileConfirmed(true);
      setInitialConfirmedProfile(profile);
      setOverrideReasonCode('');
      setOverrideReasonNote('');
      setEvaluations(res.evaluations);
      setRiskWarnings(res.risk_warnings);
      setChecklistSchemeIds([]);
      setDisclaimer(res.disclaimer);
      setStep(3);
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
      if (isOperator && err instanceof ApiError && err.status === 401) {
        handleOperatorAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      if (transitionSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const syncDocMapsFromDag = (dagRes: ReadinessDagResponse) => {
    const nextCompleted: Record<string, boolean> = {};
    const nextStatuses: Record<string, DocStatus> = {};
    dagRes.dag_nodes.forEach((node) => {
      const st = (node.status ?? (node.held ? 'OBTAINED' : 'PENDING')) as DocStatus;
      nextStatuses[node.doc_id] = st;
      nextCompleted[node.doc_id] = st === 'OBTAINED';
    });
    setDocStatusMap(nextStatuses);
    setCompletedMap(nextCompleted);
  };

  const handleBuildDag = async (schemeIds: string[]) => {
    if (!sessionId) return;
    const seq = ++transitionSeqRef.current;
    const isOperator = portalMode === 'operator' && Boolean(operatorUser);
    setLoading(true);
    setError(null);
    try {
      const res = await buildReadinessDag({
        session_id: sessionId,
        scheme_ids: schemeIds,
        already_held_doc_ids: heldDocIds,
      });
      if (transitionSeqRef.current !== seq) return;
      setChecklistSchemeIds(schemeIds);
      setDag(res);
      setDisclaimer(res.disclaimer);
      syncDocMapsFromDag(res);

      try {
        const persisted = await getReadinessSession(sessionId);
        if (transitionSeqRef.current !== seq) return;
        const map: Record<string, boolean> = {};
        const statusMap: Record<string, DocStatus> = {};
        persisted.documents.forEach((d) => {
          map[d.doc_id] = d.is_completed;
          statusMap[d.doc_id] = d.status;
        });
        setCompletedMap(map);
        setDocStatusMap(statusMap);
      } catch (readErr) {
        if (transitionSeqRef.current !== seq) return;
        if (isOperator && readErr instanceof ApiError && readErr.status === 401) {
          handleOperatorAuthExpired();
          return;
        }
        if (!(readErr instanceof ApiError && readErr.status === 404)) {
          setError(
            readErr instanceof Error ? readErr.message : 'Failed to load checklist progress'
          );
        }
      }
      setStep(4);
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
      if (isOperator && err instanceof ApiError && err.status === 401) {
        handleOperatorAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to build document checklist');
    } finally {
      if (transitionSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const handleToggleHeldDoc = async (docId: string) => {
    if (!sessionId || checklistSchemeIds.length === 0) return;
    const seq = ++transitionSeqRef.current;
    const isOperator = portalMode === 'operator' && Boolean(operatorUser);
    const nextHeld = heldDocIds.includes(docId)
      ? heldDocIds.filter((id) => id !== docId)
      : [...heldDocIds, docId];
    setLoading(true);
    setError(null);
    try {
      const res = await buildReadinessDag({
        session_id: sessionId,
        scheme_ids: checklistSchemeIds,
        already_held_doc_ids: nextHeld,
      });
      if (transitionSeqRef.current !== seq) return;
      setHeldDocIds(nextHeld);
      setDag(res);
      setDisclaimer(res.disclaimer);
      syncDocMapsFromDag(res);
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
      if (isOperator && err instanceof ApiError && err.status === 401) {
        handleOperatorAuthExpired();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to update held documents');
    } finally {
      if (transitionSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const handleUpdateDocStatus = async (docId: string, nextStatus: DocStatus) => {
    if (!sessionId) return;
    const docSeq = (docPatchSeqRef.current[docId] ?? 0) + 1;
    docPatchSeqRef.current[docId] = docSeq;
    const isOperator = portalMode === 'operator' && Boolean(operatorUser);

    const prevStatus = docStatusMap[docId] ?? (completedMap[docId] ? 'OBTAINED' : 'PENDING');
    const prevCompleted = completedMap[docId] ?? prevStatus === 'OBTAINED';
    const nextCompleted = nextStatus === 'OBTAINED';
    setError(null);
    setDocStatusMap((prev) => ({ ...prev, [docId]: nextStatus }));
    setCompletedMap((prev) => ({ ...prev, [docId]: nextCompleted }));
    try {
      const res = await updateReadinessDoc(sessionId, docId, nextCompleted, nextStatus);
      if (docPatchSeqRef.current[docId] !== docSeq) return;
      if (res.already_held_doc_ids) {
        setHeldDocIds(res.already_held_doc_ids);
      } else {
        setHeldDocIds((prev) =>
          nextStatus === 'OBTAINED'
            ? prev.includes(docId)
              ? prev
              : [...prev, docId]
            : prev.filter((id) => id !== docId)
        );
      }
      setDag((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          remaining_docs: res.remaining_docs ?? prev.remaining_docs,
          critical_path_days: res.critical_path_days ?? prev.critical_path_days,
          dag_nodes: prev.dag_nodes.map((node) =>
            node.doc_id === docId
              ? { ...node, status: res.status, held: res.status === 'OBTAINED' }
              : node
          ),
        };
      });
    } catch (err) {
      if (docPatchSeqRef.current[docId] === docSeq) {
        setDocStatusMap((prev) => ({ ...prev, [docId]: prevStatus }));
        setCompletedMap((prev) => ({ ...prev, [docId]: prevCompleted }));
        if (isOperator && err instanceof ApiError && err.status === 401) {
          handleOperatorAuthExpired();
          return;
        }
        setError(err instanceof Error ? err.message : 'Failed to update document status');
      }
    }
  };

  const handleToggleDoc = async (docId: string, nextVal: boolean) => {
    await handleUpdateDocStatus(docId, nextVal ? 'OBTAINED' : 'PENDING');
  };

  const handleResumeInWizard = (detail: SessionDetailResponse) => {
    transitionSeqRef.current += 1;
    setPreferredQueueSessionId(null);
    setLoading(false);
    setSessionId(detail.session_id);
    setIsProfileConfirmed(detail.is_profile_confirmed);
    setRawText(detail.raw_input_text ?? '');
    setProfile(detail.confirmed_profile ?? detail.extracted_profile ?? {});
    setInitialConfirmedProfile(
      detail.is_profile_confirmed ? detail.confirmed_profile ?? null : null
    );
    setExtractedFieldNames(detail.intake_meta?.extracted_field_names ?? []);
    setEvaluations(detail.evaluation_results ?? []);
    setContradictions(detail.intake_meta?.contradictions ?? []);
    setFollowUpQuestions(detail.intake_meta?.follow_up_questions ?? []);
    setMissingFields(detail.intake_meta?.missing_fields ?? []);
    setDag(null);
    setChecklistSchemeIds([]);
    setHeldDocIds(detail.already_held_doc_ids ?? []);
    setCompletedMap({});
    setDocStatusMap({});
    setOverrideReasonCode('');
    setOverrideReasonNote('');
    setRiskWarnings(detail.risk_warnings ?? []);
    setError(null);
    setPortalMode('operator');
    setOperatorTab('intake');
    setStep(2);
  };

  const handleOpenOperatorHandout = () => {
    if (!sessionId) return;
    setPreferredQueueSessionId(sessionId);
    setPortalMode('operator');
    setOperatorTab('queue');
  };

  const isOperatorIntake =
    portalMode === 'operator' && Boolean(operatorUser) && operatorTab === 'intake';
  const showWizard = portalMode === 'citizen' || isOperatorIntake;

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar
        portalMode={portalMode}
        operatorUser={operatorUser}
        operatorTab={operatorTab}
        onSelectOperatorTab={setOperatorTab}
        onBackToCitizen={handleBackToCitizen}
        onOperatorLogout={handleOperatorLogout}
        language={language}
        onChangeLanguage={handleLanguageChange}
        onStartNewCheck={handleStartNewCheck}
      />

      {restoring || checkingOperatorAuth ? (
        <main className="flex-1 max-w-4xl w-full mx-auto px-lg py-2xl flex items-center justify-center">
          <p className="font-body text-body-lg text-on-surface-subtle">
            {checkingOperatorAuth ? t('checkingOperatorSession') : t('restoringSession')}
          </p>
        </main>
      ) : portalMode === 'operator' && !operatorUser ? (
        <OperatorLogin
          onSuccess={(user) => {
            sessionStorage.removeItem(STORAGE_KEYS.OP_SESSION_ID);
            sessionStorage.removeItem(STORAGE_KEYS.OP_STEP);
            resetWizardState();
            syncSessionUrlParam(null);
            setOperatorUser(user);
            setOperatorTab('queue');
          }}
          onBackToCitizen={handleBackToCitizen}
        />
      ) : (
        <>
          {showWizard && step === 1 && (
            <Step1TellUs
              rawText={rawText}
              onChangeText={setRawText}
              onSubmit={() => void handleExtract()}
              loading={loading}
              error={error}
              operatorId={isOperatorIntake ? operatorUser?.operator_id ?? null : null}
              deskDocIds={isOperatorIntake ? heldDocIds : []}
              onToggleDeskDoc={isOperatorIntake ? handleToggleDeskDoc : undefined}
            />
          )}

          {showWizard && step === 2 && (
            <Step2ConfirmDetails
              profile={profile}
              onChangeProfile={setProfile}
              contradictions={contradictions}
              onDismissContradiction={handleDismissContradiction}
              followUpQuestions={followUpQuestions}
              missingFields={missingFields}
              extractedFieldNames={extractedFieldNames}
              heldDocIds={heldDocIds}
              onRemoveHeldDoc={handleRemoveHeldDocStep2}
              isOperatorAmendment={isOperatorIntake && isProfileConfirmed}
              initialConfirmedProfile={initialConfirmedProfile}
              overrideReasonCode={overrideReasonCode}
              onChangeOverrideReasonCode={setOverrideReasonCode}
              overrideReasonNote={overrideReasonNote}
              onChangeOverrideReasonNote={setOverrideReasonNote}
              onBack={() => goToStep(1)}
              onConfirm={() => void handleConfirmEvaluate()}
              loading={loading}
              error={error}
            />
          )}

          {showWizard && step === 3 && (
            <Step3SchemeMatches
              evaluations={evaluations}
              riskWarnings={riskWarnings}
              initialSelectedSchemeIds={checklistSchemeIds}
              onBackToDetails={() => goToStep(2)}
              onOpenChecklist={(ids) => void handleBuildDag(ids)}
              loadingDag={loading}
              error={error}
              showOpenHandoutCta={isOperatorIntake && Boolean(sessionId)}
              onOpenHandout={handleOpenOperatorHandout}
            />
          )}

          {showWizard && step === 4 && dag && (
            <Step4VisitPlan
              dag={dag}
              riskWarnings={riskWarnings}
              completedMap={completedMap}
              docStatusMap={docStatusMap}
              heldDocIds={heldDocIds}
              loadingDag={loading}
              onToggleHeldDoc={(docId) => void handleToggleHeldDoc(docId)}
              onToggleDoc={(docId, val) => void handleToggleDoc(docId, val)}
              onChangeDocStatus={(docId, status) => void handleUpdateDocStatus(docId, status)}
              onBack={() => goToStep(3)}
              error={error}
              showOpenHandoutCta={isOperatorIntake && Boolean(sessionId)}
              onOpenHandout={handleOpenOperatorHandout}
            />
          )}

          {portalMode === 'operator' && operatorUser && operatorTab === 'queue' && (
            <HelperConsole
              language={language}
              initialSelectedSessionId={preferredQueueSessionId}
              onResumeInWizard={handleResumeInWizard}
              onAuthExpired={handleOperatorAuthExpired}
            />
          )}

          {portalMode === 'operator' && operatorUser && operatorTab === 'audit' && (
            <QualityScorecard onAuthExpired={handleOperatorAuthExpired} />
          )}
        </>
      )}

      <FooterBanner
        disclaimer={disclaimer}
        portalMode={portalMode}
        operatorUser={operatorUser}
        onOpenOperatorPortal={() => void handleOpenOperatorPortal()}
        onBackToCitizen={handleBackToCitizen}
      />
    </div>
  );
};

export default App;
