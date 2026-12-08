import { getSystemRole, userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeSchedule } from '@/test/fake-schedule';
import { P_ACTIVE } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

async function open(path = '/schedules', access = roleAccess('planning')) {
  signIn(access, 'Test User');
  const app = renderApp(path);
  await screen.findByRole('heading', { level: 1, name: 'Schedules' });
  return app;
}

describe('Schedules: all projects', () => {
  it('lists each project with its completion picture and links to its Schedule tab', async () => {
    await open();
    const table = await screen.findByRole('table', { name: 'Project schedules' });
    const row = await within(table).findByRole('row', { name: /Riverside Towers/ });
    expect(within(row).getByText('31-12-2027')).toBeInTheDocument();
    expect(within(row).getByText('10-04-2027')).toBeInTheDocument();
    expect(within(row).getByText('265 days early')).toBeInTheDocument();
    expect(within(row).getByText('4 of 8')).toBeInTheDocument();
    expect(within(row).getByText('B1')).toBeInTheDocument();
    expect(within(row).getByText('3 warning')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'PRJ-001 schedule' })).toHaveAttribute(
      'href',
      `/projects/${P_ACTIVE}?tab=schedule`,
    );
    // A project with no tasks has no forecast and no baseline.
    const empty = within(table).getByRole('row', { name: /Lakeview Plots/ });
    expect(within(empty).getAllByText('None')).toHaveLength(2);
  });

  it('lists the open alerts with their project and task', async () => {
    await open();
    const region = await screen.findByRole('region', { name: 'Schedule alerts' });
    const r = within(region).getByRole('row', { name: /Services and finishes/ });
    expect(within(r).getByText('Not started')).toBeInTheDocument();
    expect(within(r).getByText('PRJ-001')).toBeInTheDocument();
    expect(within(r).getByText(/Planned to start on 01-11-2026/)).toBeInTheDocument();
    expect(within(region).getAllByText('Running late')).toHaveLength(2);
  });

  it('shows a serious alert when the forecast completion is after the planned completion', async () => {
    fakeSchedule.seed(P_ACTIVE, {
      name: 'Very late task',
      plannedStart: '2027-11-01',
      plannedFinish: '2028-02-01',
      forecastFinish: '2028-02-01',
    });
    await open();
    const region = await screen.findByRole('region', { name: 'Schedule alerts' });
    expect(within(region).getByText('Completion late')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Project schedules' });
    expect(await within(table).findByText('1 serious')).toBeInTheDocument();
  });

  it('narrows to one project with the project switcher', async () => {
    await open('/schedules?project=PRJ-001');
    const table = await screen.findByRole('table', { name: 'Project schedules' });
    await waitFor(() =>
      expect(within(table).queryByText('Lakeview Plots')).not.toBeInTheDocument(),
    );
  });

  it('keeps people without schedule:view out', async () => {
    signIn(userAccessFor({ ...getSystemRole('planning').grants, schedule: [] }, false), 'Viewer');
    renderApp('/schedules');
    expect(await screen.findByText('You do not have access to Schedules')).toBeInTheDocument();
  });

  it('shows an error state when the summary cannot load', async () => {
    fakeSchedule.summary.mockRejectedValue(new Error('down'));
    signIn(roleAccess('planning'));
    renderApp('/schedules');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await open();
    await screen.findByRole('link', { name: 'PRJ-001 schedule' });
    await screen.findByRole('region', { name: 'Schedule alerts' });
    expect(await axeViolations(container)).toEqual([]);
  });
});
