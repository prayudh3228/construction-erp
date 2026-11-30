import { type AuditAction, type AuditArea, type AuditPage, CLIENT_HEADER } from '@erp/shared';
import { z } from 'zod';
import { ApiRequestError, apiFetch, markApiActivity } from '@/api/client';

/** Filters the audit screen sends (all optional; empty ones are left out of the query string). */
export interface AuditFilters {
  from?: string;
  to?: string;
  action?: AuditAction;
  area?: AuditArea;
  q?: string;
}

export interface AuditListQuery extends AuditFilters {
  before?: string;
  limit?: number;
}

/** The audit-log calls the web app makes. Tests swap in a fake with setAuditClient(). */
export interface AuditClient {
  list(query: AuditListQuery): Promise<AuditPage>;
  /** Downloads a CSV of everything the filters match. */
  exportCsv(filters: AuditFilters): Promise<void>;
}

export function auditQueryString(query: AuditListQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Fetch the CSV and hand it to the browser as a file download. */
async function downloadCsv(filters: AuditFilters): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/admin/audit/export${auditQueryString(filters)}`, {
      credentials: 'same-origin',
      headers: { [CLIENT_HEADER]: 'web' },
    });
  } catch {
    throw new ApiRequestError(
      0,
      'NETWORK_ERROR',
      'Could not reach the server. Check your connection and try again.',
    );
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      code?: string;
      message?: string;
      details?: string[];
    } | null;
    throw new ApiRequestError(
      res.status,
      body?.code ?? 'HTTP_ERROR',
      body?.message ?? `The server answered ${res.status}.`,
      body?.details ?? [],
    );
  }
  markApiActivity();
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  // The server names the file with today's date (audit-log-2026-11-30.csv).
  const named = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1];
  link.download = named ?? 'audit-log.csv';
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export const httpAuditClient: AuditClient = {
  list: (query) =>
    apiFetch(`/admin/audit${auditQueryString(query)}`, {
      schema: z.custom<AuditPage>((v) => typeof v === 'object' && v !== null),
    }),
  exportCsv: downloadCsv,
};

let client: AuditClient = httpAuditClient;
export const auditClient = (): AuditClient => client;
export function setAuditClient(next: AuditClient): void {
  client = next;
}
