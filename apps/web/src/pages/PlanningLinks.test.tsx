import { getSystemRole, userAccessFor } from '@erp/shared';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { roleAccess, signIn } from '@/test/fake-auth';
import { renderApp } from '@/test/render-app';

describe('Planning page links to the project master', () => {
  it('shows the Project master and Cost codes cards for Planning', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    renderApp('/planning');
    expect(await screen.findByRole('link', { name: 'Open project master' })).toHaveAttribute(
      'href',
      '/projects',
    );
    expect(screen.getByRole('link', { name: 'Open cost codes' })).toHaveAttribute(
      'href',
      '/cost-codes',
    );
    expect(
      await screen.findByRole('columnheader', { name: 'Est. completion' }),
    ).toBeInTheDocument();
  });

  it('shows the Project intake card for roles that can view documents', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    renderApp('/planning');
    expect(await screen.findByRole('link', { name: 'Open project intake' })).toHaveAttribute(
      'href',
      '/intakes',
    );
  });

  it('hides the Project intake card from a user who cannot view documents', async () => {
    signIn(userAccessFor({ ...getSystemRole('planning').grants, documents: [] }, false), 'Viewer');
    renderApp('/planning');
    expect(await screen.findByRole('link', { name: 'Open project master' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open project intake' })).not.toBeInTheDocument();
  });

  it('links to the project details from a single project view', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    renderApp('/planning?project=PRJ-001');
    expect(await screen.findByRole('link', { name: 'Project details' })).toHaveAttribute(
      'href',
      '/projects/PRJ-001',
    );
  });

  it('shows the Budgets card for roles that can view estimates, and hides it otherwise', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    const { unmount } = renderApp('/planning');
    expect(await screen.findByRole('link', { name: 'Open budgets' })).toHaveAttribute(
      'href',
      '/budgets',
    );
    unmount();
    signIn(userAccessFor({ ...getSystemRole('planning').grants, estimates: [] }, false), 'Viewer');
    renderApp('/planning');
    expect(await screen.findByRole('link', { name: 'Open project master' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open budgets' })).not.toBeInTheDocument();
  });

  it('shows the Schedules card for roles that can view schedules, and hides it otherwise', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    const { unmount } = renderApp('/planning');
    expect(await screen.findByRole('link', { name: 'Open schedules' })).toHaveAttribute(
      'href',
      '/schedules',
    );
    unmount();
    signIn(userAccessFor({ ...getSystemRole('planning').grants, schedule: [] }, false), 'Viewer');
    renderApp('/planning');
    expect(await screen.findByRole('link', { name: 'Open project master' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open schedules' })).not.toBeInTheDocument();
  });
});
