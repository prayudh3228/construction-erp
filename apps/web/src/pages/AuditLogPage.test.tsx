import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { auditEvent, fakeAudit } from '@/test/fake-audit';
import { roleAccess as roleAccessFor, signIn } from '@/test/fake-auth';
import { renderApp } from '@/test/render-app';

const signInAdmin = () => signIn(roleAccessFor('admin'), 'Test Admin', { role: 'admin' });

async function openPage() {
  signInAdmin();
  const app = renderApp('/admin/audit');
  await screen.findByRole('heading', { level: 1, name: 'Audit log' });
  return app;
}

const manyEvents = (count: number) => Array.from({ length: count }, (_, i) => auditEvent(i));

describe('Audit log screen', () => {
  it('lists events newest first with India time, who, event, item and summary', async () => {
    fakeAudit.events = [
      auditEvent(0, {
        event: 'role.updated',
        action: 'edit',
        area: 'roles',
        entityLabel: 'Finance',
        summary: 'Changed the Finance role',
      }),
      auditEvent(1, {
        actor: { id: null, username: null, name: null, role: null },
        summary: 'Older',
      }),
    ];
    await openPage();
    const table = await screen.findByRole('table', { name: 'Audit log' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    const first = within(rows[1]!);
    // 08:30 UTC is 14:00 in India.
    expect(first.getByText('30-11-2026 14:00')).toBeInTheDocument();
    expect(first.getByText('Demo Admin')).toBeInTheDocument();
    expect(first.getByText('Changed a role')).toBeInTheDocument();
    expect(first.getByText('Finance')).toBeInTheDocument();
    expect(first.getByText('Changed the Finance role')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('System')).toBeInTheDocument();
    expect(fakeAudit.list).toHaveBeenCalledWith({ limit: 50 });
  });

  it('opens the details of a row with changes, network address and device', async () => {
    fakeAudit.events = [
      auditEvent(0, {
        changes: [
          { field: 'name', from: null, to: 'Accounts' },
          { field: 'projects', from: ['PRJ-1'], to: ['PRJ-1', 'PRJ-2'] },
          { field: 'limits', from: { upTo: '100' }, to: { upTo: '200' } },
        ],
        details: { reason: 'Quarterly review' },
        ipAddress: '203.0.113.9',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0)',
      }),
    ];
    const { user } = await openPage();
    await user.click(await screen.findByText('Changed Asha Rao 0'));
    const sheet = await screen.findByRole('dialog', { name: 'Changed a user' });
    const w = within(sheet);
    expect(w.getByText('203.0.113.9')).toBeInTheDocument();
    expect(w.getByText('Mozilla/5.0 (Windows NT 10.0)')).toBeInTheDocument();
    expect(w.getByText('name')).toBeInTheDocument();
    expect(w.getByText('(empty)')).toBeInTheDocument();
    expect(w.getByText('Accounts')).toBeInTheDocument();
    expect(w.getByText('PRJ-1')).toBeInTheDocument();
    expect(w.getByText('PRJ-1, PRJ-2')).toBeInTheDocument();
    expect(w.getByText(/"upTo": "200"/)).toBeInTheDocument();
    expect(w.getByText('Quarterly review')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sends the filters to the client when applied, and clears them', async () => {
    fakeAudit.events = manyEvents(3);
    const { user } = await openPage();
    await user.type(screen.getByLabelText('From'), '2026-11-01');
    await user.type(screen.getByLabelText('To'), '2026-11-30');
    await user.selectOptions(screen.getByLabelText('Action'), 'Approved');
    await user.selectOptions(screen.getByLabelText('Area'), 'Users');
    await user.type(screen.getByLabelText('Search'), '  asha ');
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    await waitFor(() =>
      expect(fakeAudit.list).toHaveBeenLastCalledWith({
        from: '2026-11-01',
        to: '2026-11-30',
        action: 'approve',
        area: 'users',
        q: 'asha',
        limit: 50,
      }),
    );
    expect(await screen.findByText('No entries found')).toBeInTheDocument();
    expect(screen.getByText(/Nothing matches these filters/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(fakeAudit.list).toHaveBeenLastCalledWith({ limit: 50 }));
    expect(await screen.findByRole('table', { name: 'Audit log' })).toBeInTheDocument();
  });

  it('refuses an end date before the start date without asking the server', async () => {
    fakeAudit.events = manyEvents(1);
    const { user } = await openPage();
    await screen.findByRole('table', { name: 'Audit log' });
    const calls = fakeAudit.list.mock.calls.length;
    await user.type(screen.getByLabelText('From'), '2026-11-20');
    await user.type(screen.getByLabelText('To'), '2026-11-10');
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(await screen.findByText('The end date is before the start date.')).toBeInTheDocument();
    expect(fakeAudit.list).toHaveBeenCalledTimes(calls);
  });

  it('loads older entries with the cursor', async () => {
    fakeAudit.events = manyEvents(60);
    const { user } = await openPage();
    const table = await screen.findByRole('table', { name: 'Audit log' });
    expect(within(table).getAllByRole('row')).toHaveLength(51);
    await user.click(screen.getByRole('button', { name: 'Load older' }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(61));
    expect(fakeAudit.list).toHaveBeenLastCalledWith({
      limit: 50,
      before: fakeAudit.events[49]!.id,
    });
    expect(screen.queryByRole('button', { name: 'Load older' })).not.toBeInTheDocument();
    expect(screen.getByText('This is the oldest entry.')).toBeInTheDocument();
  });

  it('exports the current filters as CSV for people who may export', async () => {
    fakeAudit.events = manyEvents(2);
    const { user } = await openPage();
    await screen.findByRole('table', { name: 'Audit log' });
    await user.selectOptions(screen.getByLabelText('Action'), 'Changed');
    await user.click(screen.getByRole('button', { name: 'Apply filters' }));
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeAudit.exportCsv).toHaveBeenCalledWith({ action: 'edit' }));
  });

  it('shows an export failure next to the page', async () => {
    fakeAudit.events = manyEvents(1);
    fakeAudit.exportCsv.mockRejectedValueOnce(new Error('Too many rows. Narrow the filters.'));
    const { user } = await openPage();
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many rows. Narrow the filters.',
    );
  });

  it('hides Export CSV without audit_log:export', async () => {
    fakeAudit.events = manyEvents(1);
    signIn(userAccessFor({ audit_log: ['view'] }, true), 'Viewer');
    renderApp('/admin/audit');
    await screen.findByRole('table', { name: 'Audit log' });
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('shows an empty state when nothing has happened yet', async () => {
    await openPage();
    expect(await screen.findByText('No entries found')).toBeInTheDocument();
    expect(screen.getByText(/Activity is recorded here/)).toBeInTheDocument();
  });

  it('shows an error state with Try again', async () => {
    fakeAudit.list.mockRejectedValue(new Error('down'));
    const { user } = await openPage();
    expect(await screen.findByText('Could not load the audit log')).toBeInTheDocument();
    fakeAudit.events = manyEvents(1);
    fakeAudit.list.mockImplementation(async () => ({ events: fakeAudit.events, nextCursor: null }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: 'Audit log' })).toBeInTheDocument();
  });

  it('tells people without audit_log:view that they have no access, without calling the API', async () => {
    signIn(roleAccessFor('site'), 'Site Person', { role: 'site' });
    renderApp('/admin/audit');
    expect(await screen.findByText('You do not have access to the Audit log')).toBeInTheDocument();
    expect(fakeAudit.list).not.toHaveBeenCalled();
  });

  it('is linked from the Admin department, only with the view permission', async () => {
    signIn(roleAccessFor('admin'), 'Test Admin', { role: 'admin' });
    const { user, router } = renderApp('/admin');
    await user.click(await screen.findByRole('link', { name: 'Audit log' }));
    await screen.findByRole('heading', { level: 1, name: 'Audit log' });
    expect(router.state.location.pathname).toBe('/admin/audit');
  });

  it('does not link the Audit log or settings without their view permissions', async () => {
    signIn(userAccessFor({ users: ['view'] }, true), 'Users only');
    renderApp('/admin');
    await screen.findByRole('link', { name: 'Manage users' });
    expect(screen.queryByRole('link', { name: 'Audit log' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Company settings' })).not.toBeInTheDocument();
  });

  it('has no accessibility violations, with the list or the detail sheet open', async () => {
    fakeAudit.events = manyEvents(3);
    const { container, user } = await openPage();
    await screen.findByRole('table', { name: 'Audit log' });
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByText('Changed Asha Rao 0'));
    const sheet = await screen.findByRole('dialog');
    expect(await axeViolations(sheet)).toEqual([]);
  });
});
