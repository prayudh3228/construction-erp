import { type APIRequestContext, expect, test } from '@playwright/test';

/**
 * Phone sign-in against the real stack (through nginx, as a phone would reach it). The phone's
 * screens are covered by the mobile Jest tests with a fake server; this checks the contract those
 * fakes stand in for: a mobile client gets a Bearer token in the body, never a cookie.
 */
const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? 'local-demo-only-2026';
const SLOW = { timeout: 15_000 };
const MOBILE = { 'x-erp-client': 'mobile' };

async function phoneLogin(request: APIRequestContext, username: string) {
  const res = await request.post('/api/auth/login', {
    headers: MOBILE,
    data: { username, password: DEMO_PASSWORD },
    ...SLOW,
  });
  expect(res.status()).toBe(200);
  return res;
}

const bearer = (token: string) => ({ ...MOBILE, Authorization: `Bearer ${token}` });

test.describe('phone sign-in against the real API', () => {
  test('a Bearer token in the body, no cookie; signing out makes the token worthless', async ({
    playwright,
  }) => {
    // A fresh context without a cookie jar, like a phone.
    const request = await playwright.request.newContext();
    const res = await phoneLogin(request, 'demo.hr');
    expect(res.headers()['set-cookie']).toBeUndefined();
    const body = await res.json();
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.session.stage).toBe('full');

    const me = await request.get('/api/auth/me', { headers: bearer(body.token) });
    expect(me.status()).toBe(200);
    expect((await me.json()).user.username).toBe('demo.hr');
    expect(me.headers()['cache-control']).toContain('no-store');

    const sessions = await (
      await request.get('/api/auth/sessions', { headers: bearer(body.token) })
    ).json();
    expect(sessions.some((s: { client: string }) => s.client === 'mobile')).toBe(true);

    expect(
      (await request.post('/api/auth/logout', { headers: bearer(body.token) })).status(),
    ).toBeLessThan(300);
    expect((await request.get('/api/auth/me', { headers: bearer(body.token) })).status()).toBe(401);
    await request.dispose();
  });

  test('a role that must set up two-factor is held at that step on the phone too', async ({
    playwright,
  }) => {
    const request = await playwright.request.newContext();
    const body = await (await phoneLogin(request, 'demo.director')).json();
    expect(body.session.stage).toBe('mfa_setup');
    const blocked = await request.get('/api/auth/sessions', { headers: bearer(body.token) });
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).code).toBe('MFA_REQUIRED');
    await request.post('/api/auth/logout', { headers: bearer(body.token) });
    await request.dispose();
  });

  test('a made-up token is refused', async ({ playwright }) => {
    const request = await playwright.request.newContext();
    const res = await request.get('/api/auth/me', {
      headers: bearer('A'.repeat(43)),
    });
    expect(res.status()).toBe(401);
    await request.dispose();
  });
});
