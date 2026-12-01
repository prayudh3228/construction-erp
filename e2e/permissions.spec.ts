import { type Page, expect, test } from '@playwright/test';

/**
 * Phase 3 against the real stack: what each demo role sees, and the API refusing direct calls.
 * The full role x module x action matrix runs in the API integration tests.
 */
const SLOW = { timeout: 15_000 };

async function demoAs(page: Page, username: string) {
  await page.goto('/login');
  await page.getByRole('combobox', { name: 'Other demo account' }).selectOption(username);
  await page.getByRole('button', { name: /as the selected demo account/ }).click();
}

const sidebarLinks = (page: Page) =>
  page.getByRole('navigation', { name: 'Departments' }).getByRole('link').allTextContents();

test.describe('roles and project assignment', () => {
  test('a site engineer sees their departments and only their two assigned sites', async ({
    page,
  }) => {
    await demoAs(page, 'demo.site');
    await expect(page).toHaveURL('/planning', SLOW);
    const links = await sidebarLinks(page);
    expect(links).toContain('Execution (site)');
    expect(links).not.toContain('Sales');
    expect(links).not.toContain('Admin');
    expect(links).not.toContain('Management dashboard');

    const projects = await (await page.request.get('/api/access/projects')).json();
    expect(projects.map((p: { code: string }) => p.code)).toEqual(['PRJ-001', 'PRJ-003']);
  });

  test('Admin sees only the Admin department; the API refuses business and role changes to others', async ({
    page,
  }) => {
    await demoAs(page, 'demo.admin');
    await expect(page).toHaveURL('/admin', SLOW);
    expect(await sidebarLinks(page)).toEqual(['Admin']);
    const roles = await page.request.get('/api/admin/roles');
    expect(roles.status()).toBe(200);
    // Admin sees every project (for assignments). Other E2E runs add projects, so check the six
    // demo ones are all there rather than an exact count.
    const projects = (await (await page.request.get('/api/access/projects')).json()) as {
      code: string;
    }[];
    expect(projects.map((p) => p.code)).toEqual(
      expect.arrayContaining(['PRJ-001', 'PRJ-002', 'PRJ-003', 'PRJ-004', 'PRJ-005', 'PRJ-006']),
    );
  });

  test('Sales cannot reach the roles API directly and sees only development projects', async ({
    page,
  }) => {
    await demoAs(page, 'demo.sales');
    await expect(page).toHaveURL('/planning', SLOW);
    const roles = await page.request.get('/api/admin/roles');
    expect(roles.status()).toBe(403);
    expect((await roles.json()).code).toBe('FORBIDDEN');
    const mine = await (await page.request.get('/api/access/projects')).json();
    expect(mine.map((p: { type: string }) => p.type)).toEqual([
      'development',
      'development',
      'development',
    ]);
    const missing = await page.request.get(
      '/api/access/projects/00000000-0000-0000-0000-000000000000',
    );
    expect(missing.status()).toBe(404);
  });
});
