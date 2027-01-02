import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  buildReadinessDag,
  evaluateSchemes,
  extractIntake,
  getReadinessSession,
  getSessionDetail,
  updateReadinessDoc,
} from './api/client';
import { FooterBanner, TopBar, type ActiveTab } from './components/Layout';
import type {
  CitizenProfile,
  DocStatus,
  IntakeContradiction,
  LanguageCode,
  ReadinessDagResponse,
  RiskWarning,
  SchemeEvaluation,
  SessionDetailResponse,
} from './types/api';
import { HelperConsole } from './views/HelperConsole';
import { QualityScorecard } from './views/QualityScorecard';
import { Step1TellUs } from './views/Step1TellUs';
import { Step2ConfirmDetails } from './views/Step2ConfirmDetails';
import { Step3SchemeMatches } from './views/Step3SchemeMatches';
import { Step4VisitPlan } from './views/Step4VisitPlan';

type WizardStep = 1 | 2 | 3 | 4;

const STORAGE_KEYS = {
  SESSION_ID: 'sahayata_session_id',
  STEP: 'sahayata_step',
  TAB: 'sahayata_active_tab',
  LANG: 'sahayata_language',
} as const;

const SESSION_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

function isValidSessionId(val: string | null): val is string {
  return Boolean(val && SESSION_ID_RE.test(val));
}

function isLanguageCode(val: string | null): val is LanguageCode {
  return val === 'en' || val === 'hi' || val === 'mr';
}

function isActiveTab(val: string | null): val is ActiveTab {
  return val === 'wizard' || val === 'helper' || val === 'scorecard';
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
  const [activeTab, setActiveTab] = useState<ActiveTab>('wizard');
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [step, setStep] = useState<WizardStep>(1);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [rawText, setRawText] = useState('');
  const [profile, setProfile] = useState<Partial<CitizenProfile>>({});
  const [contradictions, setContradictions] = useState<IntakeContradiction[]>([]);
  const [followUpQuestions, setFollowUpQuestions] = useState<string[]>([]);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [aiMode, setAiMode] = useState<'gemini' | 'fallback'>('fallback');
  const [evaluations, setEvaluations] = useState<SchemeEvaluation[]>([]);
  const [riskWarnings, setRiskWarnings] = useState<RiskWarning[]>([]);
  const [dag, setDag] = useState<ReadinessDagResponse | null>(null);
  const [checklistSchemeIds, setChecklistSchemeIds] = useState<string[]>([]);
  const [heldDocIds, setHeldDocIds] = useState<string[]>([]);
  const [completedMap, setCompletedMap] = useState<Record<string, boolean>>({});
  const [docStatusMap, setDocStatusMap] = useState<Record<string, DocStatus>>({});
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
    syncSessionUrlParam(null);
  };

  // Restore session & UI state on initial page load / F5 refresh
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

      const targetSessionId = urlSession || storedSession;

      const savedTab = localStorage.getItem(STORAGE_KEYS.TAB);
      const savedStep = parseStep(localStorage.getItem(STORAGE_KEYS.STEP));
      const savedLang = localStorage.getItem(STORAGE_KEYS.LANG);

      if (isLanguageCode(savedLang)) {
        setLanguage(savedLang);
        void i18n.changeLanguage(savedLang);
      }
      if (isActiveTab(savedTab)) {
        setActiveTab(savedTab);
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
        setRawText(detail.raw_input_text ?? '');
        setProfile(detail.confirmed_profile ?? detail.extracted_profile ?? {});
        setEvaluations(detail.evaluation_results ?? []);
        setRiskWarnings(detail.risk_warnings ?? []);
        setFollowUpQuestions(detail.intake_meta?.follow_up_questions ?? []);
        setMissingFields(detail.intake_meta?.missing_fields ?? []);
        setContradictions(detail.intake_meta?.contradictions ?? []);
        if (detail.intake_meta?.ai_mode === 'gemini' || detail.intake_meta?.ai_mode === 'fallback') {
          setAiMode(detail.intake_meta.ai_mode);
        }
        const restoredHeldIds = detail.already_held_doc_ids ?? [];
        setHeldDocIds(restoredHeldIds);
        setDisclaimer(detail.disclaimer);

        if (!isLanguageCode(savedLang) && isLanguageCode(detail.language)) {
          setLanguage(detail.language);
          void i18n.changeLanguage(detail.language);
        }

        const evals = detail.evaluation_results ?? [];
        const hasProfile = Boolean(detail.confirmed_profile ?? detail.extracted_profile);
        let resolvedStep: WizardStep = savedStep;

        if (urlSession && !storedSession && savedStep === 1) {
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
              if (!(step4Err instanceof ApiError && step4Err.status === 404)) {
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
              if (!cancelled && !(step3Err instanceof ApiError && step3Err.status === 404)) {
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
          if (err instanceof ApiError && err.status === 404) {
            clearPersistedSession();
            setSessionId(null);
            setStep(1);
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

  // Persist active state to localStorage & mirror sessionId in URL query param
  useEffect(() => {
    if (!hydratedRef.current) return;

    if (sessionId) {
      localStorage.setItem(STORAGE_KEYS.SESSION_ID, sessionId);
    } else {
      localStorage.removeItem(STORAGE_KEYS.SESSION_ID);
    }
    syncSessionUrlParam(sessionId);

    localStorage.setItem(STORAGE_KEYS.STEP, String(step));
    localStorage.setItem(STORAGE_KEYS.TAB, activeTab);
    localStorage.setItem(STORAGE_KEYS.LANG, language);
  }, [sessionId, step, activeTab, language]);

  const goToStep = (nextStep: WizardStep) => {
    transitionSeqRef.current += 1;
    setLoading(false);
    setError(null);
    setStep(nextStep);
  };

  const handleLanguageChange = (lang: LanguageCode) => {
    setLanguage(lang);
    void i18n.changeLanguage(lang);
    if (
      sessionId &&
      evaluations.length > 0 &&
      (step === 3 || step === 4) &&
      activeTab === 'wizard'
    ) {
      const seq = ++transitionSeqRef.current;
      void (async () => {
        try {
          const res = await evaluateSchemes({
            session_id: sessionId,
            confirmed: true,
            confirmed_profile: profile,
            language: lang,
            mode: 'citizen',
          });
          if (transitionSeqRef.current !== seq) return;
          setEvaluations(res.evaluations);
          setRiskWarnings(res.risk_warnings);
          setDisclaimer(res.disclaimer);
        } catch (err) {
          if (transitionSeqRef.current !== seq) return;
          if (!(err instanceof ApiError && (err.status === 403 || err.status === 409))) {
            setError(err instanceof Error ? err.message : 'Failed to translate evaluation');
          }
        }
      })();
    }
  };

  const handleStartNewCheck = () => {
    transitionSeqRef.current += 1;
    clearPersistedSession();
    localStorage.setItem(STORAGE_KEYS.TAB, 'wizard');
    setActiveTab('wizard');
    setStep(1);
    setLoading(false);
    setSessionId(null);
    setRawText('');
    setProfile({});
    setContradictions([]);
    setFollowUpQuestions([]);
    setMissingFields([]);
    setAiMode('fallback');
    setEvaluations([]);
    setRiskWarnings([]);
    setDag(null);
    setChecklistSchemeIds([]);
    setHeldDocIds([]);
    setCompletedMap({});
    setDocStatusMap({});
    setDisclaimer(undefined);
    setError(null);
  };

  const handleExtract = async () => {
    const seq = ++transitionSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await extractIntake({
        session_id: sessionId,
        raw_text: rawText,
        language,
        mode: activeTab === 'helper' ? 'csc_operator' : 'citizen',
        existing_profile: profile,
      });
      if (transitionSeqRef.current !== seq) return;
      setSessionId(res.session_id);
      setProfile(res.extracted_profile);
      setContradictions(res.contradictions);
      setFollowUpQuestions(res.follow_up_questions ?? []);
      setMissingFields(res.missing_fields ?? []);
      setAiMode(res.ai_mode);
      setEvaluations([]);
      setRiskWarnings([]);
      setDag(null);
      setChecklistSchemeIds([]);
      setHeldDocIds([]);
      setCompletedMap({});
      setDocStatusMap({});
      setDisclaimer(res.disclaimer);
      setStep(2);
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : 'Failed to extract details');
    } finally {
      if (transitionSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const handleDismissContradiction = (field: string, chosenValue: unknown) => {
    setProfile((prev) => ({ ...prev, [field]: chosenValue }));
    setContradictions((prev) => prev.filter((c) => c.field !== field));
  };

  const handleConfirmEvaluate = async () => {
    const sid = sessionId || `sess_${Date.now()}`;
    const seq = ++transitionSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await evaluateSchemes({
        session_id: sid,
        confirmed: true,
        confirmed_profile: profile,
        language,
        mode: activeTab === 'helper' ? 'csc_operator' : 'citizen',
      });
      if (transitionSeqRef.current !== seq) return;
      setSessionId(res.session_id);
      setEvaluations(res.evaluations);
      setRiskWarnings(res.risk_warnings);
      setDisclaimer(res.disclaimer);
      setStep(3);
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : 'Evaluation failed');
    } finally {
      if (transitionSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const handleOpenChecklist = async (schemeIds: string[]) => {
    if (!sessionId) return;
    const seq = ++transitionSeqRef.current;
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
        if (
          transitionSeqRef.current === seq &&
          !(readErr instanceof ApiError && readErr.status === 404)
        ) {
          setError(
            readErr instanceof Error ? readErr.message : 'Failed to load checklist progress'
          );
        }
      }
      setStep(4);
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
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
    } catch (err) {
      if (transitionSeqRef.current !== seq) return;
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

    const prevStatus = docStatusMap[docId] ?? (completedMap[docId] ? 'OBTAINED' : 'PENDING');
    const prevCompleted = completedMap[docId] ?? prevStatus === 'OBTAINED';
    const nextCompleted = nextStatus === 'OBTAINED';
    setError(null);
    setDocStatusMap((prev) => ({ ...prev, [docId]: nextStatus }));
    setCompletedMap((prev) => ({ ...prev, [docId]: nextCompleted }));
    try {
      await updateReadinessDoc(sessionId, docId, nextCompleted, nextStatus);
    } catch (err) {
      if (docPatchSeqRef.current[docId] === docSeq) {
        setDocStatusMap((prev) => ({ ...prev, [docId]: prevStatus }));
        setCompletedMap((prev) => ({ ...prev, [docId]: prevCompleted }));
        setError(err instanceof Error ? err.message : 'Failed to update document status');
      }
    }
  };

  const handleToggleDoc = async (docId: string, nextVal: boolean) => {
    await handleUpdateDocStatus(docId, nextVal ? 'OBTAINED' : 'PENDING');
  };

  const handleResumeInWizard = (detail: SessionDetailResponse) => {
    transitionSeqRef.current += 1;
    setLoading(false);
    setSessionId(detail.session_id);
    setRawText(detail.raw_input_text ?? '');
    setProfile(detail.confirmed_profile ?? detail.extracted_profile ?? {});
    setEvaluations(detail.evaluation_results ?? []);
    setContradictions(detail.intake_meta?.contradictions ?? []);
    setFollowUpQuestions(detail.intake_meta?.follow_up_questions ?? []);
    setMissingFields(detail.intake_meta?.missing_fields ?? []);
    setDag(null);
    setChecklistSchemeIds([]);
    setHeldDocIds(detail.already_held_doc_ids ?? []);
    setCompletedMap({});
    setDocStatusMap({});
    setRiskWarnings(detail.risk_warnings ?? []);
    setError(null);
    setActiveTab('wizard');
    setStep(2);
  };

  return (
    <div className="min-h-screen flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        language={language}
        onChangeLanguage={handleLanguageChange}
        onStartNewCheck={handleStartNewCheck}
      />

      {restoring ? (
        <main className="flex-1 max-w-4xl w-full mx-auto px-lg py-2xl flex items-center justify-center">
          <p className="font-body text-body-lg text-on-surface-subtle">{t('restoringSession')}</p>
        </main>
      ) : (
        <>
          {activeTab === 'wizard' && step === 1 && (
            <Step1TellUs
              rawText={rawText}
              onChangeText={setRawText}
              onSubmit={() => void handleExtract()}
              loading={loading}
              error={error}
            />
          )}

          {activeTab === 'wizard' && step === 2 && (
            <Step2ConfirmDetails
              profile={profile}
              onChangeProfile={setProfile}
              contradictions={contradictions}
              onDismissContradiction={handleDismissContradiction}
              followUpQuestions={followUpQuestions}
              missingFields={missingFields}
              aiMode={aiMode}
              onBack={() => goToStep(1)}
              onConfirm={() => void handleConfirmEvaluate()}
              loading={loading}
              error={error}
            />
          )}

          {activeTab === 'wizard' && step === 3 && (
            <Step3SchemeMatches
              evaluations={evaluations}
              riskWarnings={riskWarnings}
              onBackToDetails={() => goToStep(2)}
              onOpenChecklist={(ids) => void handleOpenChecklist(ids)}
              loadingDag={loading}
              error={error}
            />
          )}

          {activeTab === 'wizard' && step === 4 && dag && (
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
            />
          )}

          {activeTab === 'helper' && (
            <HelperConsole
              language={language}
              onResumeInWizard={handleResumeInWizard}
            />
          )}

          {activeTab === 'scorecard' && <QualityScorecard />}
        </>
      )}

      <FooterBanner disclaimer={disclaimer} />
    </div>
  );
};

export default App;
