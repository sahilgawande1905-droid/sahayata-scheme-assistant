import type {
  AppMode,
  BenchmarkResponse,
  CitizenProfile,
  DocStatus,
  EvaluateResponse,
  IntakeExtractResponse,
  LanguageCode,
  ReadinessDagResponse,
  ReadinessSessionResponse,
  SessionDetailResponse,
  SessionSummary,
} from '../types/api';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';
const TOKEN_PREFIX = 'sahayata_token_';
const REQUEST_TIMEOUT_MS = 20_000;

function getSessionToken(sessionId?: string | null): string | null {
  if (!sessionId) return null;
  const key = `${TOKEN_PREFIX}${sessionId}`;
  try {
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
  try {
    localStorage.setItem(`${TOKEN_PREFIX}${sessionId}`, token);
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

export function evaluateSchemes(payload: {
  session_id: string;
  confirmed: boolean;
  confirmed_profile: Partial<CitizenProfile>;
  scheme_ids?: string[] | null;
  language: LanguageCode;
  mode: AppMode;
}): Promise<EvaluateResponse> {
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
): Promise<{ session_id: string; doc_id: string; status: DocStatus; is_completed: boolean; updated_at: string }> {
  return requestJson(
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
  return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}`);
}

export function getBenchmark(run = false): Promise<BenchmarkResponse> {
  return requestJson(`/api/eval/benchmark?run=${run}`);
}

export function runBenchmark(): Promise<BenchmarkResponse> {
  return requestJson('/api/eval/benchmark/run', { method: 'POST' });
}
