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

/** A tiny, fake PDF: the server checks the first bytes, not the content. */
const FAKE_PDF = Buffer.from('%PDF-1.4\n% E2E demo drawing, not a real document\n%%EOF\n');
const FAKE_PLAN = Buffer.from('%PDF-1.4\n% E2E demo GA plan, not a real document\n%%EOF\n');
const BOQ_CSV = Buffer.from(
  [
    'Item no,Description,Unit,Quantity,Rate',
    '1,Earthwork,,,',
    '1.1,Excavation in ordinary soil,cum,120.5,450',
    '1.2,Backfilling with excavated earth,cum,80,180',
    '2,PCC 1:4:8 below footings,cu.m,12,5200',
  ].join('\n'),
);

/**
 * Intake → Director's decision → planned project → papers in its folders → BOQ import and
 * approval, against the real API. Each run uses its own intake title and project code.
 */
test.describe.serial('project intake, documents and BOQ against the real API', () => {
  const stamp = Date.now().toString(36).toUpperCase();
  const title = `E2E tender ${stamp}`;
  const code = `E7-${stamp.slice(-6)}`;
  let planning: Page;
  let intakeUrl = '';
  let projectUrl = '';

  test('Planning records an intake from the Planning page and attaches a paper', async ({
    browser,
  }) => {
    planning = await demoPage(browser, 'demo.planning', 'Demo Planning');
    await planning.goto('/planning');
    await planning.getByRole('link', { name: 'Open project intake' }).click();
    await expect(planning.getByRole('heading', { level: 1, name: 'Project intake' })).toBeVisible(
      SLOW,
    );
    await expect(planning.getByRole('table', { name: 'Intakes' })).toBeVisible(SLOW);
    await shot(planning, 'phase-07-intake-list', true);
    await expectNoA11yViolations(planning);

    await planning.getByRole('button', { name: 'New intake' }).click();
    const form = planning.getByRole('form', { name: 'New intake' });
    await form.getByLabel(/^Title/).fill(title);
    await form.getByLabel(/^City/).fill('Pune');
    await form.getByLabel(/^Client name/).fill('E2E Demo Housing Society');
    await form.getByLabel(/^Estimated value/).fill('2,50,00,000');
    await form.getByRole('button', { name: 'Record intake' }).click();
    await expect(planning.getByRole('heading', { level: 1, name: title })).toBeVisible(SLOW);
    intakeUrl = planning.url();

    await planning.getByRole('tab', { name: 'Papers' }).click();
    const papers = planning.getByRole('region', { name: 'Papers' });
    await papers.getByRole('button', { name: /Upload/ }).click();
    const dialog = planning.getByRole('dialog');
    await dialog.getByLabel(/^File/).setInputFiles({
      name: 'Tender drawing.pdf',
      mimeType: 'application/pdf',
      buffer: FAKE_PDF,
    });
    await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(dialog).toBeHidden(SLOW);
    await expect(papers.getByText('Tender drawing', { exact: true })).toBeVisible(SLOW);
    await shot(planning, 'phase-07-intake-papers', true);
  });

  test('the Director approves the intake', async ({ browser }) => {
    test.skip(!intakeUrl, 'the intake was not recorded');
    const director = await demoPage(browser, 'demo.director', 'Demo Director');
    await director.goto(intakeUrl);
    await expect(director.getByRole('heading', { level: 1, name: title })).toBeVisible(SLOW);
    await director
      .getByRole('group', { name: 'Decide' })
      .getByRole('button', { name: 'Approve' })
      .click();
    const form = director.getByRole('form', { name: 'Approve intake' });
    await form.getByLabel(/^Reason/).fill('Fits our order book.');
    await form.getByRole('button', { name: 'Approve' }).click();
    await expect(director.getByText(/Approved by Demo Director/)).toBeVisible(SLOW);
    await director.close();
  });

  test('Planning makes the planned project; the paper moves to its folders', async () => {
    test.skip(!intakeUrl, 'the intake was not recorded');
    await planning.goto(intakeUrl);
    await planning.getByRole('button', { name: 'Make project' }).click();
    const form = planning.getByRole('form', { name: 'Make project' });
    await form.getByLabel(/^Project code/).fill(code);
    await form.getByRole('button', { name: 'Make project' }).click();
    await expect(planning.getByText(/Made into project/)).toBeVisible(SLOW);
    await planning.getByRole('link', { name: code }).click();
    await expect(planning.getByRole('heading', { level: 1, name: title })).toBeVisible(SLOW);
    await expect(planning).toHaveURL(/\/projects\//, SLOW);
    projectUrl = planning.url();

    await planning.getByRole('tab', { name: 'Documents' }).click();
    const folders = planning.getByRole('navigation', { name: 'Folders' });
    await folders.getByRole('button', { name: /Tender and intake/ }).click();
    await expect(planning.getByText('Tender drawing', { exact: true })).toBeVisible(SLOW);
  });

  test('Planning uploads a drawing into the Drawings folder', async () => {
    test.skip(!projectUrl, 'the project was not made');
    await planning.getByRole('button', { name: 'Upload file' }).click();
    const dialog = planning.getByRole('dialog');
    await dialog.getByLabel(/^File/).setInputFiles({
      name: 'GA plan rev A.pdf',
      mimeType: 'application/pdf',
      buffer: FAKE_PLAN,
    });
    await dialog.getByLabel(/^Folder/).selectOption({ label: 'Drawings' });
    await dialog.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(dialog).toBeHidden(SLOW);
    await planning
      .getByRole('navigation', { name: 'Folders' })
      .getByRole('button', { name: /^Drawings/ })
      .click();
    await expect(planning.getByText('GA plan rev A', { exact: true })).toBeVisible(SLOW);
    await shot(planning, 'phase-07-project-documents', true);
    await expectNoA11yViolations(planning);
  });

  test('Planning imports the BOQ from a file as draft R0', async () => {
    test.skip(!projectUrl, 'the project was not made');
    await planning.getByRole('tab', { name: 'BOQ' }).click();
    await planning.getByRole('button', { name: 'Import from Excel' }).click();
    const dialog = planning.getByRole('dialog');
    await dialog.getByLabel(/^BOQ file/).setInputFiles({
      name: 'boq.csv',
      mimeType: 'text/csv',
      buffer: BOQ_CSV,
    });
    await expect(dialog.getByRole('table', { name: 'Import report' })).toBeVisible(SLOW);
    await shot(planning, 'phase-07-boq-import-check');
    await dialog.getByRole('button', { name: 'Import 4 lines' }).click();
    await expect(dialog).toBeHidden(SLOW);
    await expect(planning.getByRole('table', { name: 'BOQ revisions' })).toBeVisible(SLOW);
    await expect(planning.getByText('Excavation in ordinary soil')).toBeVisible(SLOW);
  });

  test('the Director approves R0', async ({ browser }) => {
    test.skip(!projectUrl, 'the project was not made');
    const director = await demoPage(browser, 'demo.director', 'Demo Director');
    await director.goto(projectUrl);
    await director.getByRole('tab', { name: 'BOQ' }).click();
    await director.getByRole('button', { name: 'Approve R0' }).click();
    await director.getByRole('dialog').getByRole('button', { name: 'Approve R0' }).click();
    await expect(director.getByText(/R0 approved/)).toBeVisible(SLOW);
    await expect(director.getByText('Current (approved)')).toBeVisible(SLOW);
    // Showing tender pricing is audited; the Director may see it.
    await director.getByLabel('Show rates').check();
    await expect(director.getByText('₹54,225.00')).toBeVisible(SLOW);
    await shot(director, 'phase-07-boq-approved', true);
    await expectNoA11yViolations(director);
    await director.close();
  });
});
