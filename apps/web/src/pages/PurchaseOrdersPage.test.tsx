import { getSystemRole, userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { showMasterProjects } from '@/test/fake-indents';
import { fakePurchaseOrders } from '@/test/fake-purchase-orders';
import { P_ACTIVE } from '@/test/fake-project-master';
import { partyIdOf } from '@/test/fake-parties';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

async function open(path = '/purchase-orders', access: Access = roleAccess('purchase')) {
  showMasterProjects();
  signIn(access, 'Test User');
  const app = renderApp(path);
  await screen.findByRole('heading', { level: 1, name: 'Purchase orders' });
  return app;
}

const table = () => screen.findByRole('table', { name: 'Purchase orders' });

describe('Purchase orders: all projects', () => {
  it('lists the orders with number, vendor, status, total, delivery badge and next approver', async () => {
    await open();
    const t = await table();
    // Sent and past its delivery date.
    const sent = await within(t).findByRole('row', { name: /Demo Cement Traders/ });
    expect(within(sent).getByText('PO/2026-27/0001')).toBeInTheDocument();
    expect(within(sent).getByText('Sent to vendor')).toBeInTheDocument();
    expect(within(sent).getByText('₹4,50,170.00')).toBeInTheDocument();
    expect(within(sent).getByText('Overdue')).toBeInTheDocument();
    expect(within(sent).getByText('Demo Purchase')).toBeInTheDocument();
    // Approved and due within the "due soon" window.
    const approved = within(t).getByRole('row', { name: /Demo Hardware Store/ });
    expect(within(approved).getByText('Approved, not sent')).toBeInTheDocument();
    expect(within(approved).getByText('Due soon')).toBeInTheDocument();
    // Waiting for the Director; across states, so IGST is in the total.
    const waiting = within(t).getByRole('row', { name: /Demo Steel Mart/ });
    expect(within(waiting).getByText('Waiting for approval')).toBeInTheDocument();
    expect(within(waiting).getByText('Director')).toBeInTheDocument();
    expect(within(waiting).getByText('₹4,78,515.96')).toBeInTheDocument();
    // A draft that was never submitted has no number yet, and no delivery badge.
    const draft = within(t).getByRole('row', { name: /Example Sand and Aggregates/ });
    expect(
      within(draft).getByText('Draft', { selector: 'span.text-muted-foreground' }),
    ).toBeInTheDocument();
    expect(within(draft).queryByText('Overdue')).not.toBeInTheDocument();
    expect(within(draft).queryByText('Due soon')).not.toBeInTheDocument();
  });

  it('filters by status and searches', async () => {
    const { user } = await open();
    const t = await table();
    await within(t).findByRole('row', { name: /Demo Cement Traders/ });
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'approved');
    await waitFor(() =>
      expect(within(t).queryByText(/Demo Cement Traders/)).not.toBeInTheDocument(),
    );
    expect(within(t).getByText(/Demo Hardware Store/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), '');
    await user.type(screen.getByPlaceholderText('Search purchase orders…'), 'steel');
    await waitFor(() =>
      expect(within(t).queryByText(/Demo Hardware Store/)).not.toBeInTheDocument(),
    );
    expect(within(t).getByText(/Demo Steel Mart/)).toBeInTheDocument();
  });

  it('shows only overdue orders with the Overdue only toggle', async () => {
    const { user } = await open();
    const t = await table();
    await within(t).findByRole('row', { name: /Demo Hardware Store/ });
    await user.click(screen.getByRole('switch', { name: 'Overdue only' }));
    await waitFor(() =>
      expect(within(t).queryByText(/Demo Hardware Store/)).not.toBeInTheDocument(),
    );
    expect(within(t).getByText(/Demo Cement Traders/)).toBeInTheDocument();
    expect(fakePurchaseOrders.list).toHaveBeenLastCalledWith({ overdue: true });
    await user.click(screen.getByRole('switch', { name: 'Overdue only' }));
    expect(await within(t).findByText(/Demo Hardware Store/)).toBeInTheDocument();
  });

  it('says so when nothing is overdue', async () => {
    const { user } = await open();
    for (const row of fakePurchaseOrders.rows) row.status = 'closed';
    await table();
    await user.click(screen.getByRole('switch', { name: 'Overdue only' }));
    expect(await screen.findByText('No overdue purchase orders')).toBeInTheDocument();
  });

  it('narrows to one project with the project switcher, and shows an empty project', async () => {
    await open('/purchase-orders?project=PRJ-004');
    const t = await table();
    expect(await screen.findByText('No purchase orders yet')).toBeInTheDocument();
    expect(within(t).queryByText(/Demo Cement Traders/)).not.toBeInTheDocument();
  });

  it('shows an empty state for Company-wide, since orders belong to a project', async () => {
    const { user, router } = await open('/purchase-orders?project=company');
    expect(await screen.findByText('Purchase orders belong to a project')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Purchase orders' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Show all projects' })[0]!);
    await table();
    expect(currentUrl(router)).not.toContain('company');
  });

  it('starts a purchase order and opens it', async () => {
    const { user, router } = await open();
    await user.click(await screen.findByRole('button', { name: 'New purchase order' }));
    const dialog = await screen.findByRole('dialog', { name: 'New purchase order' });
    await user.click(within(dialog).getByRole('button', { name: 'Start purchase order' }));
    expect(await within(dialog).findByText('Choose a project.')).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText(/^Project/), P_ACTIVE);
    await user.selectOptions(
      await within(dialog).findByLabelText('Vendor'),
      partyIdOf('Demo Cement Traders'),
    );
    await user.selectOptions(await within(dialog).findByLabelText('Block'), 'blk-1');
    await user.click(within(dialog).getByRole('button', { name: 'Start purchase order' }));
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/purchase-orders\/po-/));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Draft purchase order' }),
    ).toBeInTheDocument();
    expect(fakePurchaseOrders.rows.at(-1)).toMatchObject({
      vendorId: partyIdOf('Demo Cement Traders'),
      blockId: 'blk-1',
      status: 'draft',
    });
  });

  it('only offers active creditors as vendors', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'New purchase order' }));
    const dialog = await screen.findByRole('dialog', { name: 'New purchase order' });
    const picker = await within(dialog).findByLabelText('Vendor');
    await waitFor(() =>
      expect(
        within(picker).getByRole('option', { name: 'Demo Cement Traders' }),
      ).toBeInTheDocument(),
    );
    // A client (debtor only) is not a vendor.
    expect(
      within(picker).queryByRole('option', { name: /Contract Client|Demo Client/ }),
    ).toBeNull();
  });

  it('hides New purchase order and Export from people without those rights', async () => {
    await open('/purchase-orders', roleAccess('stores'));
    await table();
    expect(screen.queryByRole('button', { name: 'New purchase order' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('exports the list for people with purchase_orders:export', async () => {
    const { user } = await open();
    await table();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakePurchaseOrders.exportCsv).toHaveBeenCalled());
  });

  it('keeps people without purchase_orders:view out', async () => {
    showMasterProjects();
    signIn(
      userAccessFor({ ...getSystemRole('purchase').grants, purchase_orders: [] }, false),
      'Viewer',
    );
    renderApp('/purchase-orders');
    expect(
      await screen.findByText('You do not have access to Purchase orders'),
    ).toBeInTheDocument();
  });

  it('shows an error state with a retry when the list cannot load', async () => {
    fakePurchaseOrders.list.mockRejectedValue(new Error('down'));
    showMasterProjects();
    signIn(roleAccess('purchase'));
    renderApp('/purchase-orders');
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('is linked from the Purchase department page', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    renderApp('/purchase');
    const link = await screen.findByRole('link', { name: 'Open purchase orders' });
    expect(link).toHaveAttribute('href', '/purchase-orders');
  });

  it('has no axe violations', async () => {
    const { container } = await open();
    await within(await table()).findByRole('row', { name: /Demo Cement Traders/ });
    expect(await axeViolations(container)).toEqual([]);
  });
});
