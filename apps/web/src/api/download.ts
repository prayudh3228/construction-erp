import { CLIENT_HEADER } from '@erp/shared';
import { ApiRequestError, markApiActivity } from './client';

/** Fetch a CSV and hand it to the browser as a file download (same approach as the audit log). */
export async function downloadCsv(path: string, fallbackName: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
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
  const named = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1];
  saveBlob(await res.blob(), named ?? fallbackName);
}

/** Hand a blob to the browser as a file download. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start the download after click() returns; free the URL a moment later.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
