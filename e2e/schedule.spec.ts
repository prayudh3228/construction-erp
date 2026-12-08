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

/** Today in India, and a day some days from it (YYYY-MM-DD). */
const indiaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const plus = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Planning builds a schedule for a started project and records a delay with its reason; the
 * Director sets the baseline and sees the project on the all-projects schedule page. Against the
 * real API, with its own project code per run.
 */
test.describe.serial('schedule and completion tracking against the real API', () => {
  const stamp = Date.now().toString(36).toUpperCase();
  const code = `S9-${stamp.slice(-6)}`;
  const today = indiaToday();
  let projectUrl = '';

  test('Planning adds a task and a milestone and records a delay', async ({ browser }) => {
    const planning = await demoPage(browser, 'demo.planning', 'Demo Planning');
    const director = await demoPage(browser, 'demo.director', 'Demo Director');
    const made = await planning.request.post('/api/projects', {
      headers: { 'x-erp-client': 'web' },
      data: {
        code,
        name: `E2E schedule ${stamp}`,
        type: 'contract',
        city: 'Pune',
        estimatedStart: today,
        estimatedCompletion: plus(today, 120),
      },
    });
    expect(made.status()).toBe(201);
    const project = await made.json();
    projectUrl = `/projects/${project.id}`;
    const started = await director.request.post(`/api/projects/${project.id}/status`, {
      headers: { 'x-erp-client': 'web' },
      data: { status: 'active', date: today, expectedUpdatedAt: project.updatedAt },
    });
    expect(started.status()).toBe(201);

    await planning.goto(`${projectUrl}?tab=schedule`);
    await planning.getByRole('button', { name: 'Add task' }).first().click();
    const task = planning.getByRole('form', { name: 'Add task' });
    await task.getByLabel(/^Name/).fill('Excavation and PCC');
    await task.getByLabel(/^Planned start/).fill(today);
    await task.getByLabel(/^Planned finish/).fill(plus(today, 10));
    await task.getByRole('button', { name: 'Add task' }).click();
    const tasks = planning.getByRole('region', { name: 'Schedule tasks' });
    await expect(tasks.getByText('Excavation and PCC')).toBeVisible(SLOW);

    await planning.getByRole('button', { name: 'Add milestone' }).first().click();
    const ms = planning.getByRole('form', { name: 'Add milestone' });
    await ms.getByLabel(/^Name/).fill('Foundations complete');
    await ms.getByLabel(/^Planned date/).fill(plus(today, 30));
    await ms.getByRole('button', { name: 'Add milestone' }).click();
    await expect(tasks.getByText('Foundations complete')).toBeVisible(SLOW);

    await planning.getByRole('button', { name: 'Record progress for Excavation and PCC' }).click();
    const progress = planning.getByRole('form', { name: 'Record progress' });
    await progress.getByLabel(/^Percent complete/).fill('30');
    await progress.getByLabel(/^Actual start/).fill(today);
    await progress.getByLabel(/^Forecast finish/).fill(plus(today, 14));
    await progress.getByLabel(/^Delay reason/).selectOption('Rain or weather');
    await progress.getByRole('button', { name: 'Save progress' }).click();
    await expect(tasks.getByText('4 days late')).toBeVisible(SLOW);
    await expect(tasks.getByText('Rain or weather')).toBeVisible();
    await expect(planning.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
    await shot(planning, 'phase-09-schedule', true);
    await expectNoA11yViolations(planning);
    await expect(planning.getByRole('button', { name: 'Set baseline' })).toHaveCount(0);
  });

  test('the Director sets the baseline and sees the project on the schedules page', async ({
    browser,
  }) => {
    const director = await demoPage(browser, 'demo.director', 'Demo Director');
    await director.goto(`${projectUrl}?tab=schedule`);
    await director.getByRole('button', { name: 'Set baseline' }).click();
    await director.getByRole('dialog').getByRole('button', { name: 'Set baseline' }).click();
    await expect(director.getByRole('button', { name: 'Re-baseline' })).toBeVisible(SLOW);
    await expect(director.getByText(/B1/).first()).toBeVisible();

    await director.goto('/schedules');
    await expect(director.getByRole('heading', { level: 1, name: 'Schedules' })).toBeVisible(SLOW);
    // Earlier runs leave more projects than fit on one page: find this one.
    await director.getByRole('searchbox').fill(code);
    await expect(director.getByRole('link', { name: `${code} schedule` })).toBeVisible(SLOW);
    await director.getByRole('searchbox').fill('');
    await shot(director, 'phase-09-schedules-all-projects', true);
    await expectNoA11yViolations(director);
  });
});
