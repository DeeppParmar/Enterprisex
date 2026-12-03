const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

let inMemoryToken: string | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryToken;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  requestId: string;
  currentVersion?: number;
  current?: Record<string, unknown>;
  existingId?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly payload: ApiErrorPayload;
  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.status = status;
    this.payload = payload;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (options.idempotencyKey) {
    headers.set('Idempotency-Key', options.idempotencyKey);
  }

  let res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && path !== '/api/v1/auth/login' && path !== '/api/v1/auth/refresh') {
    const refreshRes = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'EnterpriseX' },
      credentials: 'include',
    });
    if (refreshRes.ok) {
      const data = (await refreshRes.json()) as { accessToken: string };
      setAccessToken(data.accessToken);
      headers.set('Authorization', `Bearer ${data.accessToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include' });
    }
  }

  if (!res.ok) {
    let payload: ApiErrorPayload = { code: 'HTTP_ERROR', message: res.statusText, requestId: 'unknown' };
    try {
      const json = (await res.json()) as { error?: ApiErrorPayload };
      if (json.error) payload = json.error;
    } catch {}
    throw new ApiError(res.status, payload);
  }

  return (await res.json()) as T;
}
