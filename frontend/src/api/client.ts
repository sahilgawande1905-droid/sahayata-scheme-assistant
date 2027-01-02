import type {
  AppMode,
  BenchmarkResponse,
  CitizenProfile,
  DocStatus,
  DraftSessionUpdateRequest,
  EvaluateRequest,
  EvaluateResponse,
  IntakeExtractResponse,
  LanguageCode,
  OperatorAuditLogResponse,
  OperatorInsightsResponse,
  OperatorLoginResponse,
  OperatorMeResponse,
  OperatorRulebookResponse,
  ReadinessDagResponse,
  ReadinessSessionResponse,
  ReadinessUpdateResponse,
  SessionDetailResponse,
  SessionSummary,
} from '../types/api';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';
const TOKEN_PREFIX = 'sahayata_token_';
const OPERATOR_TOKEN_KEY = 'sahayata_operator_token';
const OPERATOR_WIZARD_SESSIONS_KEY = 'sahayata_operator_wizard_sessions';
const REQUEST_TIMEOUT_MS = 20_000;

export function getOperatorToken(): string | null {
  try {
    return sessionStorage.getItem(OPERATOR_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setOperatorToken(token: string): void {
  try {
    sessionStorage.setItem(OPERATOR_TOKEN_KEY, token);
  } catch {
    // ignore storage restrictions
  }
}

export function clearOperatorToken(): void {
  try {
    sessionStorage.removeItem(OPERATOR_TOKEN_KEY);
  } catch {
    // ignore storage restrictions
  }
}

function recordOperatorWizardSession(sessionId: string): void {
  try {
    const raw = sessionStorage.getItem(OPERATOR_WIZARD_SESSIONS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const list = Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : [];
    if (!list.includes(sessionId)) {
      list.push(sessionId);
      sessionStorage.setItem(OPERATOR_WIZARD_SESSIONS_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore storage restrictions
  }
}

export function clearOperatorSessionTokens(): void {
  try {
    const raw = sessionStorage.getItem(OPERATOR_WIZARD_SESSIONS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(parsed)) {
      parsed.forEach((sid) => {
        if (typeof sid === 'string' && sid) {
          sessionStorage.removeItem(`${TOKEN_PREFIX}${sid}`);
          localStorage.removeItem(`${TOKEN_PREFIX}${sid}`);
        }
      });
    }
    sessionStorage.removeItem(OPERATOR_WIZARD_SESSIONS_KEY);
  } catch {
    // ignore storage restrictions
  }
}

function getSessionToken(sessionId?: string | null): string | null {
  if (!sessionId) return null;
  const key = `${TOKEN_PREFIX}${sessionId}`;
  const isOperator = Boolean(getOperatorToken());
  try {
    if (isOperator) {
      return sessionStorage.getItem(key);
    }
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
  } catch {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }
}

function saveSessionToken(sessionId: string | undefined, token: string | null): void {
  if (!sessionId || !token) return;
  const key = `${TOKEN_PREFIX}${sessionId}`;
  try {
    if (getOperatorToken()) {
      sessionStorage.setItem(key, token);
      recordOperatorWizardSession(sessionId);
    } else {
      localStorage.setItem(key, token);
    }
  } catch {
    // ignore storage quota/privacy restrictions
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  sessionIdForToken?: string | null
): Promise<T> {
  const token = getSessionToken(sessionIdForToken);
  const operatorToken = path === '/api/operator/login' ? null : getOperatorToken();
  const controller = new AbortController();
  const externalSignal = init?.signal;
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  let resp: Response;
  try {
    resp = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(operatorToken ? { Authorization: `Bearer ${operatorToken}` } : {}),
        ...(token ? { 'X-Session-Token': token } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    if (
      timedOut ||
      (err instanceof DOMException && err.name === 'AbortError' && !externalSignal?.aborted)
    ) {
      throw new ApiError(
        'The request timed out after 20 seconds. Please try again.',
        408
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
  if (!resp.ok) {
    let detail = `Request failed (${resp.status})`;
    try {
      const err = (await resp.json()) as { detail?: string };
      if (err.detail) detail = typeof err.detail === 'string' ? err.detail : JSON.stringify(err.detail);
    } catch {
      // keep default detail
    }
    throw new ApiError(detail, resp.status);
  }
  const data = (await resp.json()) as T & { session_id?: string };
  saveSessionToken(data.session_id ?? sessionIdForToken ?? undefined, resp.headers.get('X-Session-Token'));
  return data;
}

export function extractIntake(payload: {
  session_id?: string | null;
  raw_text: string;
  language: LanguageCode;
  mode: AppMode;
  existing_profile?: Partial<CitizenProfile>;
  already_held_doc_ids?: string[];
}): Promise<IntakeExtractResponse> {
  return requestJson<IntakeExtractResponse>(
    '/api/intake/extract',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    payload.session_id
  );
}

export function evaluateSchemes(payload: EvaluateRequest): Promise<EvaluateResponse> {
  return requestJson<EvaluateResponse>(
    '/api/evaluate',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    payload.session_id
  );
}

export function buildReadinessDag(payload: {
  session_id: string;
  scheme_ids: string[];
  already_held_doc_ids?: string[];
}): Promise<ReadinessDagResponse> {
  return requestJson<ReadinessDagResponse>(
    '/api/readiness/dag',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    payload.session_id
  );
}

export function getReadinessSession(sessionId: string): Promise<ReadinessSessionResponse> {
  return requestJson<ReadinessSessionResponse>(
    `/api/readiness/${encodeURIComponent(sessionId)}`,
    undefined,
    sessionId
  );
}

export function updateReadinessDoc(
  sessionId: string,
  docId: string,
  isCompleted: boolean,
  status?: DocStatus
): Promise<ReadinessUpdateResponse> {
  return requestJson<ReadinessUpdateResponse>(
    `/api/readiness/${encodeURIComponent(sessionId)}/${encodeURIComponent(docId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(
        status ? { is_completed: isCompleted, status } : { is_completed: isCompleted }
      ),
    },
    sessionId
  );
}

export function listSessions(limit = 25): Promise<{ sessions: SessionSummary[]; disclaimer: string }> {
  return requestJson(`/api/sessions?limit=${limit}`);
}

export function getSessionDetail(sessionId: string): Promise<SessionDetailResponse> {
  return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}`, undefined, sessionId);
}

export function patchSessionDraft(
  sessionId: string,
  payload: DraftSessionUpdateRequest
): Promise<SessionDetailResponse> {
  return requestJson<SessionDetailResponse>(
    `/api/sessions/${encodeURIComponent(sessionId)}/draft`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    sessionId
  );
}

export async function operatorLogin(
  operatorId: string,
  passcode: string
): Promise<OperatorLoginResponse> {
  const res = await requestJson<OperatorLoginResponse>('/api/operator/login', {
    method: 'POST',
    body: JSON.stringify({ operator_id: operatorId, passcode }),
  });
  setOperatorToken(res.access_token);
  return res;
}

export function operatorMe(): Promise<OperatorMeResponse> {
  return requestJson<OperatorMeResponse>('/api/operator/me');
}

export function getBenchmark(run = false): Promise<BenchmarkResponse> {
  return requestJson(`/api/eval/benchmark?run=${run}`);
}

export function runBenchmark(): Promise<BenchmarkResponse> {
  return requestJson('/api/eval/benchmark/run', { method: 'POST' });
}

export function getOperatorAuditLog(limit = 50): Promise<OperatorAuditLogResponse> {
  return requestJson<OperatorAuditLogResponse>(`/api/operator/audit-log?limit=${limit}`);
}

export function getOperatorInsights(): Promise<OperatorInsightsResponse> {
  return requestJson<OperatorInsightsResponse>('/api/operator/insights');
}

export function getOperatorRulebook(): Promise<OperatorRulebookResponse> {
  return requestJson<OperatorRulebookResponse>('/api/operator/rulebook');
}
