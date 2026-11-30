import { type Branding, defaultBranding } from '@erp/shared';
import { vi } from 'vitest';
import { type BrandingClient, setBrandingClient } from '@/app/branding';

/** The public GET /branding. Set `branding` to what the company has saved. */
export class FakeBranding implements BrandingClient {
  branding: Branding = { ...defaultBranding };
  get = vi.fn(async () => this.branding);
}

export let fakeBranding = new FakeBranding();

/** Fresh fake before each test: the placeholders, so existing screens show the defaults. */
export function resetFakeBranding(): void {
  fakeBranding = new FakeBranding();
  setBrandingClient(fakeBranding);
}
