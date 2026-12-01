import { type Browser, type Page, expect, test } from '@playwright/test';

const SLOW = { timeout: 15_000 };

async function demoPage(browser: Browser, username: string, person: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  if (username === 'demo.director') {
    // The Director is the main demo account, behind its own button.
    await page.getByRole('button', { name: 'Continue as demo user' }).click();
  } else {
    await page.getByRole('combobox', { name: 'Other demo account' }).selectOption(username);
    await page.getByRole('button', { name: /as the selected demo account/ }).click();
  }
  // Signed in once the shell shows this person's account menu.
  await expect(page.getByRole('button', { name: `Account menu for ${person}` })).toBeVisible(SLOW);
  return page;
}

test.describe.serial('project master against the real API', () => {
  const code = `E2E-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  let projectUrl = '';

  test('Planning creates a project with a block and a project cost code', async ({ browser }) => {
    const planning = await demoPage(browser, 'demo.planning', 'Demo Planning');
    await planning.goto('/projects');
    await expect(planning.getByRole('heading', { level: 1, name: 'Project master' })).toBeVisible();

    await planning.getByRole('button', { name: 'New project' }).click();
    const dialog = planning.getByRole('dialog', { name: 'New project' });
    await dialog.getByLabel(/^Project code/).fill(code);
    await dialog.getByLabel(/^Name/).fill('E2E Demo Tower');
    await dialog.getByLabel(/^City/).fill('Pune');
    await dialog.getByLabel('Estimated start').fill('2027-01-01');
    await dialog.getByLabel('Estimated completion').fill('2028-01-01');
    await dialog.getByRole('button', { name: 'Create project' }).click();
    await expect(planning.getByRole('heading', { level: 1, name: 'E2E Demo Tower' })).toBeVisible(
      SLOW,
    );
    projectUrl = new URL(planning.url()).pathname;

    await planning.getByRole('tab', { name: 'Blocks' }).click();
    await planning.getByRole('button', { name: 'Add block' }).first().click();
    const block = planning.getByRole('dialog', { name: 'Add block' });
    await block.getByLabel(/^Code/).fill('T1');
    await block.getByLabel(/^Name/).fill('Tower 1');
    await block.getByRole('button', { name: 'Add block' }).click();
    await expect(planning.getByRole('table', { name: 'Blocks' }).getByText('Tower 1')).toBeVisible(
      SLOW,
    );

    await planning.getByRole('tab', { name: 'Cost codes' }).click();
    await planning.getByRole('button', { name: 'Add project code' }).click();
    const cc = planning.getByRole('dialog', { name: 'Add project code' });
    await cc.getByLabel(/^Code/).fill('90');
    await cc.getByLabel(/^Name/).fill('E2E extras');
    await cc.getByRole('button', { name: 'Add code' }).click();
    await expect(
      planning.getByRole('table', { name: 'Cost codes' }).getByText('E2E extras'),
    ).toBeVisible(SLOW);

    // Planning cannot start the project.
    await planning.getByRole('tab', { name: 'Status' }).click();
    await expect(planning.getByRole('button', { name: 'Start project' })).toHaveCount(0);
  });

  test('a Director starts the project', async ({ browser }) => {
    test.skip(projectUrl === '', 'the project was not created');
    const director = await demoPage(browser, 'demo.director', 'Demo Director');
    await director.goto(projectUrl);
    await director.getByRole('tab', { name: 'Status' }).click();
    await director.getByRole('button', { name: 'Start project' }).click();
    const dialog = director.getByRole('dialog', { name: 'Start project' });
    await dialog.getByRole('button', { name: 'Start project' }).click();
    await expect(director.getByRole('button', { name: 'Mark completed' })).toBeVisible(SLOW);
  });
});
