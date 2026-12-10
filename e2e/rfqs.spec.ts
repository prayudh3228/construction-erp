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
  // Several toasts stack (some faded), so wait for them to go before scanning. A pointer resting
  // on the stack keeps it open, so move it away first.
  await page.mouse.move(0, 0);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 20_000 });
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
 * Purchase asks vendors to quote for an approved indent line, enters two quotes, compares landed
 * cost and awards the line; the Director looks at the seeded awarded RFQ. Against the real API.
 * The indent is raised and approved here so the spec can run again on the same database.
 */
test.describe.serial('RFQs and quotes against the real API', () => {
  const tag = Date.now().toString(36);
  const purpose = `E2E RFQ ${tag}`;
  const material = `Cement PPC E2E ${tag}`;
  let indentUrl = '';
  let rfqUrl = '';

  test('an approved indent line is ready for an RFQ', async ({ browser }) => {
    const site = await demoPage(browser, 'demo.site', 'Demo Site Engineer');
    await site.goto('/indents');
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
    await line.getByLabel('Material').fill(material);
    await selectByText(line.getByLabel('Cost code'), /^03\.02 /);
    await line.getByRole('textbox', { name: 'Unit', exact: true }).fill('bag');
    await line.getByLabel('Quantity').fill('50');
    await line.getByLabel(/Estimated rate/).fill('380');
    await line.getByRole('button', { name: 'Add line' }).click();
    await expect(line).toBeHidden(SLOW);
    await site.getByRole('button', { name: 'Submit', exact: true }).click();
    await site.getByRole('dialog').getByRole('button', { name: 'Submit indent' }).click();
    await expect(site.getByText('Waiting for approval').first()).toBeVisible(SLOW);
    await site.context().close();

    const planning = await demoPage(browser, 'demo.planning', 'Demo Planning');
    await planning.goto(indentUrl);
    await planning.getByRole('button', { name: 'Approve', exact: true }).click(SLOW);
    await planning.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect(planning.getByText('Approved', { exact: true }).first()).toBeVisible(SLOW);
    await planning.context().close();
  });

  test('Purchase sends an RFQ, enters quotes and awards the line', async ({ browser }) => {
    const purchase = await demoPage(browser, 'demo.purchase', 'Demo Purchase');
    await purchase.goto('/rfqs');
    await expect(purchase.getByRole('heading', { level: 1, name: 'RFQs and quotes' })).toBeVisible(
      SLOW,
    );
    await purchase.getByRole('button', { name: 'New RFQ' }).click();
    const dialog = purchase.getByRole('dialog', { name: 'New RFQ' });
    await selectByText(dialog.getByLabel('Project'), /^PRJ-001 /);
    await dialog.getByLabel('Title').fill(purpose);
    await dialog.getByRole('checkbox', { name: new RegExp(material) }).check(SLOW);
    await dialog.getByRole('checkbox', { name: /Demo Cement Traders/ }).check();
    await dialog.getByRole('checkbox', { name: /Demo Hardware Store/ }).check();
    await dialog.getByRole('button', { name: 'Start RFQ' }).click();
    await expect(purchase).toHaveURL(/\/rfqs\/[0-9a-f-]{36}$/, SLOW);
    rfqUrl = new URL(purchase.url()).pathname;

    await purchase.getByRole('button', { name: 'Send for quotes' }).click();
    await purchase.getByRole('dialog').getByRole('button', { name: 'Send for quotes' }).click();
    await expect(
      purchase.getByRole('heading', { level: 1, name: /^RFQ\/\d{4}-\d{2}\/\d{4}$/ }),
    ).toBeVisible(SLOW);

    const quote = async (vendor: string, rate: string, freight: string) => {
      await purchase.getByRole('button', { name: `Enter quote of ${vendor}` }).click();
      const q = purchase.getByRole('dialog', { name: new RegExp(`quote of ${vendor}`) });
      await q.getByLabel('Valid until').fill(plus(indiaToday(), 15));
      await q.getByLabel('Rate for line 1').fill(rate);
      await q.getByLabel(/^Freight/).fill(freight);
      await q.getByRole('button', { name: 'Enter quote' }).click();
      await expect(q).toBeHidden(SLOW);
    };
    // Cement Traders: 50 x ₹370 + ₹1,000 freight = ₹19,500 before GST.
    // Hardware Store: 50 x ₹360 + ₹2,000 freight = ₹20,000 before GST. Lower rate, higher landed.
    await quote('Demo Cement Traders', '370', '1000');
    await quote('Demo Hardware Store', '360', '2000');
    const table = purchase.getByRole('region', { name: 'Quotes compared' });
    await expect(
      table.getByRole('row', { name: new RegExp(material) }).getByText('Lowest', { exact: true }),
    ).toHaveCount(1);
    await expect(table.getByRole('row', { name: new RegExp(material) })).toContainText(
      '₹19,500.00',
    );
    await expectNoA11yViolations(purchase);
    await shot(purchase, 'phase11-comparison-entered', true);

    await purchase.getByRole('button', { name: 'Award', exact: true }).click();
    const award = purchase.getByRole('dialog', { name: /^Award RFQ/ });
    await expect(award.getByText(/Only 2 valid quotes came in/)).toBeVisible();
    await award.getByLabel(/^Award note/).fill('Only two stockists deliver to the site this week.');
    await award.getByRole('button', { name: 'Award' }).click();
    await expect(award).toBeHidden(SLOW);
    await expect(purchase.getByText('Awarded', { exact: true }).first()).toBeVisible(SLOW);
    await expect(
      purchase.getByText(/to Demo Cement Traders, ₹19,500.00 landed \(lowest\)/),
    ).toBeVisible();
    await shot(purchase, 'phase11-awarded', true);
    await purchase.context().close();
  });

  test('the Director sees the seeded award that was not the lowest', async ({ browser }) => {
    const director = await demoPage(browser, 'demo.director', 'Demo Director');
    await director.goto('/rfqs');
    await director
      .getByRole('row', { name: /AAC blocks and jointing mortar, block A1/ })
      .click(SLOW);
    await expect(director.getByRole('heading', { level: 2, name: 'Award' })).toBeVisible(SLOW);
    await expect(director.getByText(/not the lowest:/)).toBeVisible();
    await expect(director.getByRole('button', { name: /Enter quote/ })).toHaveCount(0);
    await expectNoA11yViolations(director);
    await shot(director, 'phase11-seeded-award', true);
    // Its own RFQ, awarded just now, is on the list too.
    await director.goto(rfqUrl);
    await expect(director.getByRole('button', { name: 'Revoke award' })).toBeVisible(SLOW);
    await director.goto('/rfqs');
    await expectNoA11yViolations(director);
    await shot(director, 'phase11-rfq-list');
    await director.context().close();
  });
});
