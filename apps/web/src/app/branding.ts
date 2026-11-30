import { type Branding, brandingSchema, defaultBranding } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/api/client';

/** Loads the company's branding. Tests swap in a fake with setBrandingClient(). */
export interface BrandingClient {
  get(): Promise<Branding>;
}

/** GET /api/branding is public: the sign-in page shows the company's name and logo too. */
export const httpBrandingClient: BrandingClient = {
  get: () => apiFetch('/branding', { schema: brandingSchema }),
};

let client: BrandingClient = httpBrandingClient;
export const brandingClient = (): BrandingClient => client;
export function setBrandingClient(next: BrandingClient): void {
  client = next;
}

export const brandingQueryKey = ['branding'] as const;

/**
 * Branding source for every screen (sign-in, sidebar, page titles). Shows the shared placeholders
 * while loading and when the server cannot be reached (demo mode without an API), so a screen
 * never waits on it.
 */
export function useBranding(): Branding {
  const { data } = useQuery({
    queryKey: brandingQueryKey,
    queryFn: () => brandingClient().get(),
    staleTime: 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return data ?? defaultBranding;
}
