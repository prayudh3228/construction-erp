import { getSystemRole, userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeEstimates } from '@/test/fake-estimates';
import { P_ACTIVE } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

async function open(path = '/budgets', access = roleAccess('planning')) {
  signIn(access, 'Test User');
  const app = renderApp(path);
  await screen.findByRole('heading', { level: 1, name: 'Budgets' });
  return app;
}

describe('Budgets: all projects', () => {
  it('lists each project with its baseline and any version in progress', async () => {
    await open();
    const table = await screen.findByRole('table', { name: 'Project budgets' });
    const row = await within(table).findByRole('row', { name: /Riverside Towers/ });
    expect(within(row).getByText('V1')).toBeInTheDocument();
    expect(within(row).getByText('₹1,17,37,045.00')).toBeInTheDocument();
    expect(within(row).getByText('12-10-2026')).toBeInTheDocument();
    expect(within(table).getAllByText('No budget yet').length).toBeGreaterThan(0);
    // The project code opens the project's Budget tab.
    expect(within(row).getByRole('link', { name: 'PRJ-001 budget' })).toHaveAttribute(
      'href',
      `/projects/${P_ACTIVE}?tab=budget`,
    );
  });

  it('shows the version in progress with its status and total', async () => {
    const made = await fakeEstimates.create({ projectId: P_ACTIVE, source: 'blank' });
    await fakeEstimates.addLines(made.id, {
      lines: [
        {
          costCodeId: 'std-03.01',
          itemRef: null,
          description: 'Test',
          unit: 'cum',
          quantity: '2',
          rate: '1000000',
        },
      ],
      expectedUpdatedAt: made.updatedAt,
    });
    await open();
    const row = await screen.findByRole('row', { name: /Riverside Towers/ });
    expect(within(row).getByText('V2')).toBeInTheDocument();
    expect(within(row).getByText('Draft')).toBeInTheDocument();
    expect(within(row).getByText('₹20,000.00')).toBeInTheDocument();
  });

  it('narrows to one project with the project switcher', async () => {
    await open('/budgets?project=PRJ-001');
    const table = await screen.findByRole('table', { name: 'Project budgets' });
    await waitFor(() =>
      expect(within(table).queryByText('Lakeview Plots')).not.toBeInTheDocument(),
    );
  });

  it('keeps people without estimates:view out', async () => {
    signIn(userAccessFor({ ...getSystemRole('planning').grants, estimates: [] }, false), 'Viewer');
    renderApp('/budgets');
    expect(await screen.findByText('You do not have access to Budgets')).toBeInTheDocument();
  });

  it('shows an error state when the summary cannot load', async () => {
    fakeEstimates.summary.mockRejectedValue(new Error('down'));
    signIn(roleAccess('planning'));
    renderApp('/budgets');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await open();
    await screen.findByRole('row', { name: /Riverside Towers/ });
    expect(await axeViolations(container)).toEqual([]);
  });
});
