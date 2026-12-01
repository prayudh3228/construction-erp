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

  it('links to the project details from a single project view', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    renderApp('/planning?project=PRJ-001');
    expect(await screen.findByRole('link', { name: 'Project details' })).toHaveAttribute(
      'href',
      '/projects/PRJ-001',
    );
  });
});
