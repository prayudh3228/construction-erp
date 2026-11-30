import { CLIENT_HEADER, apiErrorSchema } from '@erp/shared';

/**
 * Where the API lives. EXPO_PUBLIC_API_URL is inlined at bundle time; a phone cannot reach the
 * developer's "localhost", so for a real phone set it to the computer's address on the same Wi-Fi
 * (see docs/guides/phase-02d.md). The default suits the browser export and simulators.
 */
export function apiBaseUrl(): string {
  return (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8080/api').replace(/\/+$/, '');
}

/** The server answered with an error (wrong password, session ended, ...). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The server could not be reached at all (no signal, server down, wrong address). */
export class NetworkError extends Error {
  constructor(cause?: unknown) {
    super('Cannot reach the server.', { cause });
    this.name = 'NetworkError';
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;
export const isNetworkError = (e: unknown): e is NetworkError => e instanceof NetworkError;

interface FetchOptions<T> {
  method?: 'GET' | 'POST';
  body?: unknown;
  token?: string | null;
  schema?: { parse(value: unknown): T };
  /** Give up after this long and treat it as unreachable (site networks can hang). */
  timeoutMs?: number;
}

/**
 * Every phone request: the mobile client header (the API refuses writes without it), the session
 * token as a Bearer token, JSON in and out, and the answer checked against the shared schema.
 */
export async function apiFetch<T = void>(path: string, options: FetchOptions<T> = {}): Promise<T> {
  const { method = 'GET', body, token, schema, timeoutMs = 20_000 } = options;
  const headers: Record<string, string> = { Accept: 'application/json', [CLIENT_HEADER]: 'mobile' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (e) {
    throw new NetworkError(e);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(await response.json().catch(() => null));
    if (parsed.success) {
      throw new ApiError(response.status, parsed.data.code, parsed.data.message);
    }
    // A proxy or gateway answering instead of the API: as good as unreachable.
    if (response.status >= 502 && response.status <= 504) throw new NetworkError();
    throw new ApiError(response.status, 'UNKNOWN', 'Something went wrong. Please try again.');
  }
  if (response.status === 204 || !schema) return undefined as T;
  return schema.parse(await response.json());
}

export const OFFLINE_MESSAGE =
  'Cannot reach the server. Check your signal and try again; this step needs a connection.';

/** What to tell the person: the server's own message, the no-signal message, or a fallback. */
export function errorMessage(e: unknown, fallback = 'Something went wrong. Please try again.') {
  if (isApiError(e)) return e.message;
  if (isNetworkError(e)) return OFFLINE_MESSAGE;
  return fallback;
}
