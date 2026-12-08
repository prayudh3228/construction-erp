import { toIsoDateInIndia } from '@erp/shared';
import { getSystemRole, userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeIndents, showMasterProjects } from '@/test/fake-indents';
import { P_ACTIVE } from '@/test/fake-project-master';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

async function open(path = '/indents', access: Access = roleAccess('purchase')) {
  showMasterProjects();
  signIn(access, 'Test User');
  const app = renderApp(path);
  await screen.findByRole('heading', { level: 1, name: 'Indents' });
  return app;
}

const table = () => screen.findByRole('table', { name: 'Indents' });
const today = toIsoDateInIndia(new Date());

describe('Indents: all projects', () => {
  it('lists the seeded indents with number, priority, status, total and next approver', async () => {
    await open();
    const t = await table();
    const urgent = await within(t).findByRole('row', { name: /Reinforcement for columns/ });
    expect(within(urgent).getByText('IND/PRJ-001/2026-27/0004')).toBeInTheDocument();
    expect(within(urgent).getByText('Urgent')).toBeInTheDocument();
    expect(within(urgent).getByText('Waiting for approval')).toBeInTheDocument();
    expect(within(urgent).getByText('₹4,54,140.00')).toBeInTheDocument();
    expect(within(urgent).getByText('14-12-2026')).toBeInTheDocument();
    expect(within(urgent).getByText('Planning or Director')).toBeInTheDocument();
    // Over budget goes to the top approver only.
    const podium = within(t).getByRole('row', { name: /Podium waterproofing/ });
    expect(within(podium).getByText('Director')).toBeInTheDocument();
    // A draft that was never submitted has no number yet.
    const draft = within(t).getByRole('row', { name: /Excavation tools/ });
    expect(
      within(draft).getByText('Draft', { selector: 'span.text-muted-foreground' }),
    ).toBeInTheDocument();
    expect(within(draft).getByText('₹66,000.00')).toBeInTheDocument();
  });

  it('filters by status and searches', async () => {
    const { user } = await open();
    const t = await table();
    await within(t).findByRole('row', { name: /Reinforcement for columns/ });
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'approved');
    await waitFor(() =>
      expect(within(t).queryByText(/Reinforcement for columns/)).not.toBeInTheDocument(),
    );
    expect(within(t).getByText(/Slab casting/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), '');
    await user.type(screen.getByPlaceholderText('Search indents…'), 'masonry');
    await waitFor(() => expect(within(t).queryByText(/Slab casting/)).not.toBeInTheDocument());
    expect(within(t).getByText(/Block masonry/)).toBeInTheDocument();
  });

  it('narrows to one project with the project switcher, and shows an empty project', async () => {
    await open('/indents?project=PRJ-004');
    const t = await table();
    expect(await screen.findByText('No indents yet')).toBeInTheDocument();
    expect(within(t).queryByText(/Slab casting/)).not.toBeInTheDocument();
  });

  it('shows an empty state for Company-wide, since indents belong to a project', async () => {
    const { user, router } = await open('/indents?project=company');
    expect(await screen.findByText('Indents belong to a project')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Indents' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Show all projects' })[0]!);
    await table();
    expect(currentUrl(router)).not.toContain('company');
  });

  it('starts an indent and opens it', async () => {
    const { user, router } = await open('/indents', roleAccess('site'));
    await user.click(await screen.findByRole('button', { name: 'New indent' }));
    const dialog = await screen.findByRole('dialog', { name: 'New indent' });
    await user.click(within(dialog).getByRole('button', { name: 'Start indent' }));
    expect(await within(dialog).findByText('Choose a project.')).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText(/^Project/), P_ACTIVE);
    await user.selectOptions(await within(dialog).findByLabelText('Block'), 'blk-1');
    await user.selectOptions(within(dialog).getByLabelText('Priority'), 'urgent');
    await user.type(within(dialog).getByLabelText('Purpose'), 'Sand for plaster');
    await user.click(within(dialog).getByRole('button', { name: 'Start indent' }));
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/indents\/ind-/));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Draft indent' }),
    ).toBeInTheDocument();
    expect(fakeIndents.rows.at(-1)?.summary).toMatchObject({
      purpose: 'Sand for plaster',
      priority: 'urgent',
      requiredBy: today,
      blockName: 'Tower 1',
    });
  });

  it('limits the project picker to the project chosen in the switcher', async () => {
    const { user } = await open('/indents?project=PRJ-001', roleAccess('site'));
    await user.click(await screen.findByRole('button', { name: 'New indent' }));
    const dialog = await screen.findByRole('dialog', { name: 'New indent' });
    const picker = within(dialog).getByLabelText(/^Project/);
    expect(within(picker).getAllByRole('option')).toHaveLength(2);
    expect(within(dialog).getByRole('option', { name: /Riverside Towers/ })).toBeInTheDocument();
  });

  it('hides New indent from people without indents:create', async () => {
    await open('/indents', roleAccess('planning'));
    await table();
    expect(screen.queryByRole('button', { name: 'New indent' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('exports the list for people with indents:export', async () => {
    const { user } = await open();
    await table();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeIndents.exportCsv).toHaveBeenCalled());
  });

  it('keeps people without indents:view out', async () => {
    showMasterProjects();
    signIn(userAccessFor({ ...getSystemRole('purchase').grants, indents: [] }, false), 'Viewer');
    renderApp('/indents');
    expect(await screen.findByText('You do not have access to Indents')).toBeInTheDocument();
  });

  it('shows an error state with a retry when the list cannot load', async () => {
    fakeIndents.list.mockRejectedValue(new Error('down'));
    showMasterProjects();
    signIn(roleAccess('purchase'));
    renderApp('/indents');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('is linked from the Purchase department page', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    renderApp('/purchase');
    const link = await screen.findByRole('link', { name: 'Open indents' });
    expect(link).toHaveAttribute('href', '/indents');
  });

  it('has no axe violations', async () => {
    const { container } = await open();
    await within(await table()).findByRole('row', { name: /Slab casting/ });
    expect(await axeViolations(container)).toEqual([]);
  });
});
