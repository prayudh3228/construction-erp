import { type Branding, brandingSchema, defaultBranding } from '@erp/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { apiFetch } from '@/lib/api';

/**
 * Company and product name from Admin > Company settings > Branding (public GET /api/branding),
 * loaded once per app start. Until it arrives, or without a connection, the neutral placeholders
 * are shown. The phone keeps its placeholder mark for the logo (A73).
 */
export interface BrandingSource {
  load(): Promise<Branding>;
}

export const httpBrandingSource: BrandingSource = {
  load: () => apiFetch('/branding', { schema: brandingSchema, timeoutMs: 8_000 }),
};

/** Tests never call the API. */
export const placeholderBrandingSource: BrandingSource = {
  load: async () => defaultBranding,
};

let source: BrandingSource = httpBrandingSource;
let current: Branding = defaultBranding;
let requested = false;
const listeners = new Set<() => void>();

export function setBrandingSource(next: BrandingSource): void {
  source = next;
  current = defaultBranding;
  requested = false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function request(): void {
  if (requested) return;
  requested = true;
  source
    .load()
    .then((b) => {
      current = b;
      listeners.forEach((l) => l());
    })
    .catch(() => {
      // No connection or an old server: keep the placeholders and try again next app start.
      requested = false;
    });
}

export function useBranding(): Branding {
  useEffect(request, []);
  return useSyncExternalStore(subscribe, () => current);
}
