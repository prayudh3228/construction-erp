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

/** Pick the option whose text matches (Playwright's selectOption takes exact labels only). */
async function selectByText(select: ReturnType<Page['getByLabel']>, text: RegExp) {
  const options = await select.locator('option').allTextContents();
  const label = options.find((o) => text.test(o.trim()));
  expect(label, `an option matching ${text}`).toBeTruthy();
  await select.selectOption({ label: label!.trim() });
}

const indiaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const plus = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The site engineer raises an indent on PRJ-001 (seeded with a budget baseline), adds a line and
 * submits it within budget; Planning sees the budget check and approves it. Against the real API.
 */
test.describe.serial('indents against the real API', () => {
  const purpose = `E2E slab ${Date.now().toString(36)}`;
  let indentUrl = '';

  test('the site engineer raises and submits an indent', async ({ browser }) => {
    const site = await demoPage(browser, 'demo.site', 'Demo Site Engineer');
    await site.goto('/indents');
    await expect(site.getByRole('heading', { level: 1, name: 'Indents' })).toBeVisible(SLOW);
    await site.getByRole('button', { name: 'New indent' }).click();
    const dialog = site.getByRole('dialog', { name: 'New indent' });
    await selectByText(dialog.getByLabel('Project'), /^PRJ-001 /);
    await dialog.getByLabel('Required by').fill(plus(indiaToday(), 10));
    await dialog.getByLabel('Purpose').fill(purpose);
    await dialog.getByRole('button', { name: 'Start indent' }).click();
    await expect(site).toHaveURL(/\/indents\/[0-9a-f-]{36}$/, SLOW);
    indentUrl = new URL(site.url()).pathname;

    await site.getByRole('button', { name: 'Add line' }).first().click();
    const line = site.getByRole('dialog');
    await line.getByLabel('Material').fill('Cement OPC 53 grade');
    await selectByText(line.getByLabel('Cost code'), /^03\.02 /);
    await line.getByRole('textbox', { name: 'Unit', exact: true }).fill('bag');
    await line.getByLabel('Quantity').fill('200');
    await line.getByLabel(/Estimated rate/).fill('385');
    await line.getByRole('button', { name: 'Add line' }).click();
    await expect(line).toBeHidden(SLOW);
    // 200 bags x ₹385 = ₹77,000.
    await expect(site.getByText('₹77,000.00').first()).toBeVisible(SLOW);
    await expect(site.getByRole('region', { name: 'Budget check', exact: true })).toContainText(
      'Within budget',
    );
    await expectNoA11yViolations(site);
    await shot(site, 'phase10-indent-draft', true);

    await site.getByRole('button', { name: 'Submit', exact: true }).click();
    await site.getByRole('dialog').getByRole('button', { name: 'Submit indent' }).click();
    await expect(site.getByText(/IND\/PRJ-001\/\d{4}-\d{2}\/\d{4}/).first()).toBeVisible(SLOW);
    await expect(site.getByText('Waiting for approval').first()).toBeVisible();
    await site.context().close();
  });

  test('Planning sees the budget check and approves it', async ({ browser }) => {
    const planning = await demoPage(browser, 'demo.planning', 'Demo Planning');
    await planning.goto('/indents');
    await expect(planning.getByText(purpose)).toBeVisible(SLOW);
    await planning.goto(indentUrl);
    await expect(planning.getByRole('region', { name: 'Budget check', exact: true })).toContainText(
      '03.02',
    );
    await expectNoA11yViolations(planning);
    await shot(planning, 'phase10-indent-approval', true);
    await planning.getByRole('button', { name: 'Approve', exact: true }).click();
    await planning.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(planning.getByText('Approved', { exact: true }).first()).toBeVisible(SLOW);
    await planning.context().close();
  });
});
