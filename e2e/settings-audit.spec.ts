import { type Browser, type Page, expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const SLOW = { timeout: 15_000 };
/** Set E2E_SCREENSHOT_DIR (e.g. docs/screenshots) to save the key screens for the PR. */
const shotDir = process.env.E2E_SCREENSHOT_DIR;

async function demoAdmin(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.getByRole('combobox', { name: 'Other demo account' }).selectOption('demo.admin');
  await page.getByRole('button', { name: /as the selected demo account/ }).click();
  await expect(page).toHaveURL('/admin', SLOW);
  return page;
}

async function noAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`),
  ).toEqual([]);
}

test.describe.serial('company settings and audit log against the real API', () => {
  test('branding saved in settings shows on the sign-in page, and the change is in the audit log', async ({
    browser,
  }) => {
    const admin = await demoAdmin(browser);
    await admin.getByRole('link', { name: /Company settings/ }).click();
    await expect(admin.getByRole('heading', { level: 1, name: 'Company settings' })).toBeVisible();
    await expect(admin.getByLabel(/Legal name/)).toHaveValue(/Demo Construction Company/, SLOW);
    if (shotDir)
      await admin.screenshot({ path: `${shotDir}/phase-04-company-profile.png`, fullPage: true });
    await noAxeViolations(admin);

    await admin.getByRole('tab', { name: 'Branding' }).click();
    const name = `E2E Builders ${Date.now().toString(36)}`;
    const companyName = admin.getByLabel(/Company name/);
    await expect(companyName).toBeVisible(SLOW);
    const original = await companyName.inputValue();
    await companyName.fill(name);
    await admin.getByRole('button', { name: 'Save branding' }).click();
    await expect(admin.getByText(/saved/i).first()).toBeVisible(SLOW);

    const visitor = await (await browser.newContext()).newPage();
    await visitor.goto('/login');
    await expect(visitor.getByText(name).first()).toBeVisible(SLOW);

    await admin.getByRole('tab', { name: 'Numbering' }).click();
    // Demo POs (seed 0016) have used the first numbers, so any next PO number will do.
    await expect(admin.getByText(/PO\/\d{4}-\d{2}\/\d{4}/).first()).toBeVisible(SLOW);
    if (shotDir)
      await admin.screenshot({ path: `${shotDir}/phase-04-numbering.png`, fullPage: true });

    await admin.getByRole('tab', { name: 'Approval limits' }).click();
    await expect(admin.getByText(/Finance up to ₹2,00,000/).first()).toBeVisible(SLOW);
    if (shotDir)
      await admin.screenshot({ path: `${shotDir}/phase-04-approval-limits.png`, fullPage: true });

    // Put the name back.
    await admin.getByRole('tab', { name: 'Branding' }).click();
    await admin.getByLabel(/Company name/).fill(original);
    await admin.getByRole('button', { name: 'Save branding' }).click();
    await expect(admin.getByText(/saved/i).first()).toBeVisible(SLOW);

    await admin.goto('/admin');
    await admin.getByRole('link', { name: /Audit log/ }).click();
    await expect(admin.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    await expect(admin.getByText('Changed the branding').first()).toBeVisible(SLOW);
    if (shotDir)
      await admin.screenshot({ path: `${shotDir}/phase-04-audit-log.png`, fullPage: true });
    await noAxeViolations(admin);

    const download = admin.waitForEvent('download');
    await admin.getByRole('button', { name: 'Export CSV' }).click();
    expect((await download).suggestedFilename()).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  test('the server refuses settings to roles without the permission', async ({ request }) => {
    const res = await request.get('/api/admin/settings/company');
    expect(res.status()).toBe(401);
    const branding = await request.get('/api/branding');
    expect(branding.status()).toBe(200);
    expect(Object.keys(await branding.json()).sort()).toEqual([
      'companyName',
      'logoUrl',
      'productName',
    ]);
  });
});
