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
  // Toasts fade in; scanning mid-fade measures a half-transparent colour. Wait until settled.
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
  await page.getByRole('combobox', { name: 'Other demo account' }).selectOption(username);
  await page.getByRole('button', { name: /as the selected demo account/ }).click();
  // Signed in once the shell shows this person's account menu.
  await expect(page.getByRole('button', { name: `Account menu for ${person}` })).toBeVisible(SLOW);
  return page;
}

/**
 * Party master against the real API. Finance may see and change parties and their bank details.
 * Other runs and other specs add parties too, so nothing here counts rows: the party is found
 * by its own unique name. All data is fake (no PAN, a zero-filled account number, made-up IFSC).
 */
test.describe.serial('party master against the real API', () => {
  const stamp = Date.now().toString(36);
  const tallyName = `E2E Supplier ${stamp}`;
  // 4 zeros, then digits from the clock: never a real account number.
  const accountNumber = `0000${Date.now()}`;
  const masked = `${'X'.repeat(accountNumber.length - 4)}${accountNumber.slice(-4)}`;
  let finance: Page;

  test('Finance opens the Party master from Accounts and finance and creates a party', async ({
    browser,
  }) => {
    finance = await demoPage(browser, 'demo.finance', 'Demo Finance');
    await finance.goto('/finance');
    await expect(
      finance.getByRole('heading', { level: 1, name: 'Accounts and finance' }),
    ).toBeVisible(SLOW);
    await finance.getByRole('link', { name: 'Open party master' }).click();
    await expect(finance.getByRole('heading', { level: 1, name: 'Party master' })).toBeVisible(
      SLOW,
    );
    await expect(finance.getByRole('table', { name: 'Parties' })).toBeVisible(SLOW);
    await shot(finance, 'phase-06-party-master', true);
    await expectNoA11yViolations(finance);

    await finance.getByRole('button', { name: 'New party' }).click();
    const form = finance.getByRole('form', { name: 'New party' });
    await form.getByLabel(/^Tally ledger name/).fill(tallyName);
    await form.getByLabel(/^Legal name/).fill(`${tallyName} Private Limited`);
    await form.getByLabel(/^Group/).selectOption({ label: 'Sundry Creditors' });
    await form.getByLabel(/^City/).fill('Pune');
    await form.getByRole('button', { name: 'Create party' }).click();
    await expect(finance.getByRole('heading', { level: 1, name: tallyName })).toBeVisible(SLOW);
  });

  test('the new party is in the list and opens from it', async () => {
    test.skip(!finance, 'the party was not created');
    await finance.goto('/parties');
    await expect(finance.getByRole('table', { name: 'Parties' })).toBeVisible(SLOW);
    await finance.getByRole('searchbox').fill(tallyName);
    const open = finance.getByRole('button', { name: `Open ${tallyName}` });
    await expect(open).toBeVisible(SLOW);
    await open.click();
    await expect(finance.getByRole('heading', { level: 1, name: tallyName })).toBeVisible(SLOW);
    await expect(finance.getByText('Pune', { exact: true }).first()).toBeVisible();
  });

  test('Finance edits the city', async () => {
    test.skip(!finance, 'the party was not created');
    await finance.getByRole('button', { name: 'Edit details' }).click();
    const city = finance.getByLabel(/^City/);
    await city.fill('Nashik');
    await finance.getByRole('button', { name: 'Save changes' }).click();
    await expect(finance.getByText('Party details saved.')).toBeVisible(SLOW);
    await expect(finance.getByRole('button', { name: 'Edit details' })).toBeVisible();
    await expect(finance.getByText('Nashik', { exact: true }).first()).toBeVisible();
    await shot(finance, 'phase-06-party-details', true);
    await expectNoA11yViolations(finance);
  });

  test('Finance adds a bank account, sees it masked, and reveals it', async () => {
    test.skip(!finance, 'the party was not created');
    await finance.getByRole('tab', { name: 'Bank accounts' }).click();
    await finance.getByRole('button', { name: 'Add bank account' }).first().click();
    const form = finance.getByRole('form', { name: 'Bank account' });
    await form.getByLabel(/^Account holder name/).fill(`${tallyName} Pvt Ltd`);
    await form.getByLabel(/^Account number/).fill(accountNumber);
    await form.getByLabel(/^IFSC/).fill('DEMO0000099');
    await form.getByLabel(/^Bank name/).fill('Demo Bank');
    await form.getByRole('button', { name: 'Add account' }).click();

    const list = finance.getByRole('list', { name: 'Bank accounts' });
    await expect(list.getByText(masked)).toBeVisible(SLOW);
    await expect(list.getByText(accountNumber)).toHaveCount(0);
    await expect(list.getByText('Primary')).toBeVisible();

    await list.getByRole('button', { name: /^Show number for/ }).click();
    await expect(list.getByText(accountNumber)).toBeVisible(SLOW);
    await expect(list.getByText(masked)).toHaveCount(0);
    await expect(finance.getByText(/recorded in the audit log/)).toBeVisible();
    await shot(finance, 'phase-06-party-bank-accounts', true);
    await expectNoA11yViolations(finance);
  });

  test('a role without bank details permission sees no Bank accounts tab', async ({ browser }) => {
    test.skip(!finance, 'the party was not created');
    const partyUrl = new URL(finance.url()).pathname;
    // Purchase maintains vendors in the Party master but may not see bank details.
    const purchase = await demoPage(browser, 'demo.purchase', 'Demo Purchase');
    await purchase.goto(partyUrl);
    await expect(purchase.getByRole('heading', { level: 1, name: tallyName })).toBeVisible(SLOW);
    await expect(purchase.getByRole('tab', { name: 'Details' })).toBeVisible();
    await expect(purchase.getByRole('tab', { name: 'Bank accounts' })).toHaveCount(0);
    // The API refuses too, not only the screen.
    const direct = await purchase.request.get(`/api${partyUrl}/bank-accounts`);
    expect(direct.status()).toBe(403);
  });
});
