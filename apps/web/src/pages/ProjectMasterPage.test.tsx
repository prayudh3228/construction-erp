import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeProjectMaster } from '@/test/fake-project-master';
import { currentUrl, renderApp } from '@/test/render-app';

async function open(role: Parameters<typeof roleAccess>[0] = 'planning') {
  signIn(roleAccess(role), 'Test User', { role });
  const app = renderApp('/projects');
  await screen.findByRole('heading', { level: 1, name: 'Project master' });
  return app;
}

describe('Project master list', () => {
  it('lists projects with type, status, city, DD-MM-YYYY dates and client', async () => {
    await open();
    const table = await screen.findByRole('table', { name: 'Projects' });
    const row = within(table).getByRole('row', { name: /PRJ-001/ });
    expect(within(row).getByText('Riverside Towers')).toBeInTheDocument();
    expect(within(row).getByText('Active')).toBeInTheDocument();
    expect(within(row).getByText('15-01-2026')).toBeInTheDocument();
    expect(within(row).getByText('31-12-2027')).toBeInTheDocument();
    expect(within(row).getByText('Demo Realty Limited')).toBeInTheDocument();
    // A project without dates shows a dash, not a crash.
    expect(
      within(within(table).getByRole('row', { name: /PRJ-005/ })).getAllByText('—').length,
    ).toBeGreaterThan(1);
  });

  it('filters by status and type, and searches', async () => {
    const { user } = await open();
    const table = await screen.findByRole('table', { name: 'Projects' });
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'Completed');
    expect(within(table).getByText('Old Depot')).toBeInTheDocument();
    expect(within(table).queryByText('Riverside Towers')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), '');
    await user.selectOptions(screen.getByLabelText('Filter by type'), 'Development');
    expect(within(table).getByText('Lakeview Plots')).toBeInTheDocument();
    expect(within(table).queryByText('Hilltop Villas')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by type'), '');
    await user.type(screen.getByRole('searchbox'), 'hilltop');
    expect(within(table).getByText('Hilltop Villas')).toBeInTheDocument();
    expect(within(table).queryByText('Old Depot')).not.toBeInTheDocument();
  });

  it('opens a project from its row', async () => {
    const { user, router } = await open();
    await user.click(await screen.findByRole('button', { name: /Open PRJ-001 Riverside Towers/ }));
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/projects\/1111/));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Riverside Towers' }),
    ).toBeInTheDocument();
  });

  it('creates a project after inline validation, then opens it', async () => {
    const { user, router } = await open();
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByText('Enter the project name.')).toBeInTheDocument();
    expect(screen.getByText('Enter the city.')).toBeInTheDocument();
    expect(screen.getByText(/Use 2 to 12 capital letters/)).toBeInTheDocument();
    expect(fakeProjectMaster.create).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/^Project code/), 'prj-020');
    await user.type(screen.getByLabelText(/^Name/), 'Harbour Mall');
    await user.type(screen.getByLabelText(/^City/), 'Mumbai');
    await user.selectOptions(screen.getByLabelText(/^State/), 'Maharashtra');
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(fakeProjectMaster.create).toHaveBeenCalledTimes(1));
    expect(fakeProjectMaster.create.mock.calls[0]![0]).toMatchObject({
      code: 'PRJ-020',
      name: 'Harbour Mall',
      type: 'contract',
      stateCode: '27',
    });
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/projects\/aaaa/));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Harbour Mall' }),
    ).toBeInTheDocument();
  });

  it('shows the server error when the code is taken', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    await user.type(screen.getByLabelText(/^Project code/), 'PRJ-001');
    await user.type(screen.getByLabelText(/^Name/), 'Copy');
    await user.type(screen.getByLabelText(/^City/), 'Pune');
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    expect(
      await screen.findByText('The project code PRJ-001 is already used.'),
    ).toBeInTheDocument();
  });

  it('hides New project and Export for read-only roles, shows them for Planning', async () => {
    await open('finance');
    await screen.findByRole('table', { name: 'Projects' });
    expect(screen.queryByRole('button', { name: 'New project' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('exports CSV for roles that may', async () => {
    const { user } = await open('planning');
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeProjectMaster.exportProjectsCsv).toHaveBeenCalled());
  });

  it('tells a user without access, without crashing', async () => {
    signIn(userAccessFor({}, false), 'Nobody');
    renderApp('/projects');
    expect(
      await screen.findByText('You do not have access to the Project master'),
    ).toBeInTheDocument();
    expect(fakeProjectMaster.list).not.toHaveBeenCalled();
  });

  it('shows an error with a retry, and an empty state', async () => {
    fakeProjectMaster.failList = true;
    const { user } = await open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load projects');
    fakeProjectMaster.failList = false;
    fakeProjectMaster.projects = [];
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
  });

  it('has no accessibility violations, including the new project dialog', async () => {
    const { container, user } = await open();
    await screen.findByRole('table', { name: 'Projects' });
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'New project' }));
    await screen.findByRole('form', { name: 'New project' });
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
