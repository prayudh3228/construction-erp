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
 * Purchase starts an order on PRJ-001 to a demo vendor, copies an open line of an approved
 * indent, submits it; the Purchase manager approves (Q14); Purchase sends it to the vendor and opens the
 * printable order. Against the real API.
 */
test.describe.serial('purchase orders against the real API', () => {
  let poUrl = '';

  test('Purchase drafts an order from an approved indent and submits it', async ({ browser }) => {
    const purchase = await demoPage(browser, 'demo.purchase', 'Demo Purchase');
    await purchase.goto('/purchase-orders');
    await expect(purchase.getByRole('heading', { level: 1, name: 'Purchase orders' })).toBeVisible(
      SLOW,
    );
    // The seeded orders: one sent and overdue.
    await expect(purchase.getByText('Demo Cement Traders').first()).toBeVisible(SLOW);
    await expectNoA11yViolations(purchase);
    await shot(purchase, 'phase12-po-list', true);

    await purchase.getByRole('button', { name: 'New purchase order' }).click();
    const dialog = purchase.getByRole('dialog', { name: 'New purchase order' });
    await selectByText(dialog.getByLabel('Project'), /^PRJ-001 /);
    await selectByText(dialog.getByLabel('Vendor'), /Demo Hardware Store/);
    await dialog.getByLabel('Expected delivery').fill(plus(indiaToday(), 7));
    await dialog.getByRole('button', { name: 'Start purchase order' }).click();
    await expect(purchase).toHaveURL(/\/purchase-orders\/[0-9a-f-]{36}$/, SLOW);
    poUrl = new URL(purchase.url()).pathname;

    await purchase.getByRole('button', { name: 'Add from indent' }).first().click();
    const pick = purchase.getByRole('dialog', { name: 'Add from indent' });
    await pick.getByRole('checkbox').first().check();
    await selectByText(pick.getByLabel('GST rate for these lines'), /^18%$/);
    await pick.getByRole('button', { name: 'Add lines' }).click();
    await expect(pick).toBeHidden(SLOW);
    await expect(purchase.getByText(/IND\/PRJ-001\/\d{4}-\d{2}\/\d{4}/).first()).toBeVisible(SLOW);
    await expect(purchase.getByText('CGST').first()).toBeVisible();
    await expectNoA11yViolations(purchase);
    await shot(purchase, 'phase12-po-draft', true);

    await purchase.getByRole('button', { name: 'Submit', exact: true }).click();
    const submit = purchase.getByRole('dialog');
    const reason = submit.getByLabel('Reason for going over budget');
    if (await reason.isVisible()) await reason.fill('E2E order');
    await submit.getByRole('button', { name: 'Submit purchase order' }).click();
    await expect(purchase.getByText(/PO\/\d{4}-\d{2}\/\d{4}/).first()).toBeVisible(SLOW);
    await expect(purchase.getByText('Waiting for approval').first()).toBeVisible();
    await purchase.context().close();
  });

  test('the Purchase manager approves (Q14) and Purchase sends it and prints it', async ({
    browser,
  }) => {
    const manager = await demoPage(browser, 'demo.purchasemgr', 'Demo Purchase Manager');
    await manager.goto(poUrl);
    await manager.getByRole('button', { name: 'Approve', exact: true }).click();
    await manager.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(manager.getByText('Approved, not sent').first()).toBeVisible(SLOW);
    await manager.context().close();

    const purchase = await demoPage(browser, 'demo.purchase', 'Demo Purchase');
    await purchase.goto(poUrl);
    await purchase.getByRole('button', { name: 'Send to vendor' }).click();
    await purchase.getByRole('dialog').getByRole('button', { name: 'Mark as sent' }).click();
    await expect(purchase.getByText('Sent to vendor').first()).toBeVisible(SLOW);
    await expectNoA11yViolations(purchase);
    await shot(purchase, 'phase12-po-sent', true);

    await purchase.goto(`${poUrl}/print`);
    await expect(purchase.getByText(/PO\/\d{4}-\d{2}\/\d{4}/).first()).toBeVisible(SLOW);
    await expect(purchase.getByText(/DRAFT/)).toHaveCount(0);
    await shot(purchase, 'phase12-po-print', true);
    await purchase.context().close();
  });
});
