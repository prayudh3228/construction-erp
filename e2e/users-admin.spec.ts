import { type Browser, expect, test } from '@playwright/test';

const SLOW = { timeout: 15_000 };

async function demoAdminPage(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByRole('combobox', { name: 'Other demo account' }).selectOption('demo.admin');
  await page.getByRole('button', { name: /as the selected demo account/ }).click();
  // Admin's only department since Phase 3.
  await expect(page).toHaveURL('/admin', SLOW);
  return { context, page };
}

test.describe('user administration against the real API', () => {
  test('an admin adds a user, who signs in with the temporary password; deactivating them ends their session', async ({
    browser,
  }) => {
    const { page: admin } = await demoAdminPage(browser);
    await admin.goto('/admin');
    await admin.getByRole('link', { name: 'Manage users' }).click();
    await expect(admin.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible();

    // Add a user (unique name per run; demo data only).
    const username = `e2e.${Date.now().toString(36)}`;
    await admin.getByRole('button', { name: 'Add user' }).click();
    const add = admin.getByRole('dialog', { name: 'Add user' });
    await add.getByLabel(/Username/).fill(username);
    await add.getByLabel(/Display name/).fill('E2E Starter');
    // Creating an account grants access: the admin confirms with their own (demo) password.
    await add
      .getByLabel(/Your password/)
      .fill(process.env.E2E_DEMO_PASSWORD ?? 'local-demo-only-2026');
    await add.getByRole('button', { name: /^Add/ }).click();
    // Two production-cost password hashes (check the admin's, hash the temporary one) while other
    // tests sign in too: on a small CI runner this takes seconds.
    const shown = admin.getByRole('dialog', { name: 'Temporary password for E2E Starter' });
    await expect(shown).toBeVisible(SLOW);
    const temporary = (await shown.locator('code').textContent())!.trim();
    expect(temporary).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
    await shown.getByRole('button', { name: 'Done' }).click();

    // The new person signs in with it (in their own browser) and must choose their own password.
    const starterContext = await browser.newContext();
    const starter = await starterContext.newPage();
    await starter.goto('/login');
    await starter.getByLabel(/Username or email/).fill(username);
    await starter.getByLabel(/^Password/).fill(temporary);
    await starter.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(starter).toHaveURL(/\/change-password/, SLOW);

    // They leave: the admin deactivates them; their open session stops working at once.
    await admin.getByRole('searchbox').fill(username);
    await admin.getByRole('button', { name: 'Actions for E2E Starter' }).click();
    await admin.getByRole('menuitem', { name: 'Deactivate' }).click();
    const confirm = admin.getByRole('dialog', { name: 'Deactivate E2E Starter?' });
    await confirm.getByRole('button', { name: 'Deactivate' }).click();
    await expect(
      admin.getByRole('row', { name: /E2E Starter/ }).getByText('Deactivated', { exact: true }),
    ).toBeVisible(SLOW);

    const me = await starter.request.get('/api/auth/me');
    expect(me.status()).toBe(401);
    await starterContext.close();
  });

  test('other roles cannot manage users: the page says so and the API refuses', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByRole('combobox', { name: 'Other demo account' }).selectOption('demo.hr');
    await page.getByRole('button', { name: /as the selected demo account/ }).click();
    await expect(page).toHaveURL('/hr', SLOW);
    await page.goto('/admin/users');
    await expect(page.getByText('You do not have access to Users')).toBeVisible();
    const res = await page.request.get('/api/admin/users');
    expect(res.status()).toBe(403);
  });
});
