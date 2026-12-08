import AxeBuilder from '@axe-core/playwright';
import { type Browser, type Page, expect, test } from '@playwright/test';

const SLOW = { timeout: 15_000 };
/** Set E2E_SCREENSHOT_DIR (e.g. docs/screenshots) to save the key screens for the PR. */
const shotDir = process.env.E2E_SCREENSHOT_DIR;
async function shot(page: Page, name: string, fullPage = false) {
  if (shotDir) await page.screenshot({ path: `${shotDir}/${name}.png`, fullPage });
}

/** WCAG 2.1 AA in a real browser, including colour contrast. */
async function expectNoA11yViolations(page: Page) {
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-sonner-toast]')].every(
      (t) => getComputedStyle(t).opacity === '1',
    ),
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`),
  ).toEqual([]);
}

async function demoPage(browser: Browser, username: string, person: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  if (username === 'demo.director') {
    await page.getByRole('button', { name: 'Continue as demo user' }).click();
  } else {
    await page.getByRole('combobox', { name: 'Other demo account' }).selectOption(username);
    await page.getByRole('button', { name: /as the selected demo account/ }).click();
  }
  await expect(page.getByRole('button', { name: `Account menu for ${person}` })).toBeVisible(SLOW);
  return page;
}

/**
 * Planning prices a new project's estimate and submits it; the Director approves it, and the
 * budget baseline appears by cost code and on the all-projects page. Against the real API, with
 * its own project code per run.
 */
test.describe.serial('estimates and budget against the real API', () => {
  const stamp = Date.now().toString(36).toUpperCase();
  const code = `E8-${stamp.slice(-6)}`;
  let planning: Page;
  let projectUrl = '';

  test('Planning starts an estimate, adds a priced line and submits it', async ({ browser }) => {
    planning = await demoPage(browser, 'demo.planning', 'Demo Planning');
    const res = await planning.request.post('/api/projects', {
      headers: { 'x-erp-client': 'web' },
      data: { code, name: `E2E estimate ${stamp}`, type: 'contract', city: 'Pune' },
    });
    expect(res.status()).toBe(201);
    projectUrl = `/projects/${(await res.json()).id}`;

    await planning.goto(`${projectUrl}?tab=estimates`);
    await planning.getByRole('button', { name: 'New version' }).click();
    const create = planning.getByRole('form', { name: 'New estimate version' });
    await create.getByLabel('Blank').check();
    await create.getByRole('button', { name: 'Start draft' }).click();
    await expect(planning.getByRole('region', { name: 'Estimate V1' })).toBeVisible(SLOW);

    await planning.getByRole('button', { name: 'Add line' }).click();
    const line = planning.getByRole('form', { name: 'Add line' });
    await line.getByLabel('Cost code').selectOption({ label: '03.01 PCC' });
    await line.getByLabel(/^Description/).fill('PCC 1:4:8 below footings');
    await line.getByLabel(/^Unit/).fill('cum');
    await line.getByLabel(/^Quantity/).fill('12.5');
    await line.getByLabel(/^Rate/).fill('5450');
    await line.getByRole('button', { name: 'Add line' }).click();
    // 12.5 x ₹5,450.00 = ₹68,125.00
    const lines = planning.getByRole('region', { name: 'Estimate lines' });
    await expect(lines.getByText('₹68,125.00').first()).toBeVisible(SLOW);
    await shot(planning, 'phase-08-estimate-draft', true);
    await expectNoA11yViolations(planning);

    await planning.getByRole('button', { name: 'Submit V1' }).click();
    await planning.getByRole('dialog').getByRole('button', { name: 'Submit V1' }).click();
    await expect(planning.getByText('Waiting for approval').first()).toBeVisible(SLOW);
    await expect(planning.getByRole('button', { name: 'Approve V1' })).toHaveCount(0);
  });

  test('the Director approves it and the budget baseline appears', async ({ browser }) => {
    const director = await demoPage(browser, 'demo.director', 'Demo Director');
    await director.goto(`${projectUrl}?tab=estimates`);
    await director.getByRole('button', { name: 'Approve V1' }).click();
    await director.getByRole('dialog').getByRole('button', { name: 'Approve V1' }).click();
    await expect(director.getByText('Current budget').first()).toBeVisible(SLOW);

    await director.goto(`${projectUrl}?tab=budget`);
    const budget = director.getByRole('region', { name: 'Budget by cost code' });
    await expect(budget.getByText('03.01', { exact: true })).toBeVisible(SLOW);
    await expect(budget.getByText('₹68,125.00').first()).toBeVisible();
    await shot(director, 'phase-08-budget', true);
    await expectNoA11yViolations(director);

    await director.goto('/budgets');
    await expect(director.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible(SLOW);
    // Earlier runs leave more projects than fit on one page: find this one.
    await director.getByRole('searchbox').fill(code);
    await expect(director.getByRole('link', { name: `${code} budget` })).toBeVisible(SLOW);
    await director.getByRole('searchbox').fill('');
    await shot(director, 'phase-08-budgets-all-projects', true);
    await expectNoA11yViolations(director);
  });
});
