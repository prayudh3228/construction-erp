import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { showMasterProjects } from '@/test/fake-indents';
import { fakePurchaseOrders } from '@/test/fake-purchase-orders';
import { currentUrl, renderApp } from '@/test/render-app';

const idOf = (vendor: string) =>
  fakePurchaseOrders.rows.find((r) => fakePurchaseOrders['vendorOf'](r)?.tallyName === vendor)!.id;

async function openPrint(vendor: string, access = roleAccess('purchase')) {
  showMasterProjects();
  signIn(access, 'Test User');
  const app = renderApp(`/purchase-orders/${idOf(vendor)}/print`);
  await screen.findByRole('heading', { level: 1, name: 'Purchase order' });
  await screen.findByRole('region', { name: 'Purchase order lines' });
  return app;
}

describe('Printable purchase order', () => {
  it('shows the company, vendor, order details, lines, taxes and total', async () => {
    await openPrint('Demo Cement Traders');
    expect(screen.getByText('PO/2026-27/0001')).toBeVisible();
    expect(screen.getByText('Demo Builders Private Limited')).toBeVisible();
    expect(screen.getByText('Demo Cement Traders Private Limited')).toBeVisible();
    expect(screen.getAllByText(/^GSTIN /)).toHaveLength(2);
    expect(screen.getByText('03-12-2026')).toBeVisible();
    const lines = within(screen.getByRole('region', { name: 'Purchase order lines' }));
    const row = lines.getByRole('row', { name: /Ready-mix concrete M25/ });
    expect(within(row).getByText('₹5,450.00')).toBeVisible();
    expect(within(row).getByText('₹3,81,500.00')).toBeVisible();
    expect(within(row).getByText('₹4,50,170.00')).toBeVisible();
    // Within the state: the tax is split into CGST and SGST.
    expect(screen.getByText('CGST')).toBeVisible();
    expect(screen.getByText('SGST')).toBeVisible();
    expect(screen.queryByText('IGST')).not.toBeInTheDocument();
    expect(screen.getByText('Within 30 days of the bill')).toBeVisible();
    expect(screen.getByText('Prepared by')).toBeVisible();
    expect(screen.getByText('Approved by')).toBeVisible();
    // An approved order carries no draft banner.
    expect(screen.queryByText('DRAFT - not approved')).not.toBeInTheDocument();
  });

  it('keeps the line breaks of the terms and splits an out-of-state order into IGST', async () => {
    await openPrint('Demo Steel Mart');
    expect(screen.getByText('IGST')).toBeVisible();
    expect(screen.queryByText('CGST')).not.toBeInTheDocument();
    const terms = screen.getByText(/Quote this PO number on every delivery challan/);
    expect(terms).toHaveClass('whitespace-pre-line');
    expect(terms.textContent).toContain('\n');
  });

  it('marks an order that is not approved yet as a draft', async () => {
    await openPrint('Demo Steel Mart');
    expect(screen.getByText('DRAFT - not approved')).toBeVisible();
  });

  it('marks a draft without a number as a draft', async () => {
    await openPrint('Example Sand and Aggregates');
    expect(screen.getByText('DRAFT - not approved')).toBeVisible();
    expect(screen.getByText('Number given when submitted')).toBeVisible();
  });

  it('has no sidebar or top bar, and prints with the Print button', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const { user } = await openPrint('Demo Hardware Store');
    expect(screen.queryByRole('link', { name: 'Skip to content' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
  });

  it('is opened from the Print link of the order page, and goes back to it', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    const id = idOf('Demo Hardware Store');
    const { user, router } = renderApp(`/purchase-orders/${id}`);
    await user.click(await screen.findByRole('link', { name: 'Print' }));
    await screen.findByRole('heading', { level: 1, name: 'Purchase order' });
    expect(currentUrl(router)).toBe(`/purchase-orders/${id}/print`);
    await user.click(screen.getByRole('link', { name: /Back to the purchase order/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'PO/2026-27/0002' })).toBeVisible();
  });

  it('needs sign-in and the right to view purchase orders', async () => {
    showMasterProjects();
    const { router } = renderApp(`/purchase-orders/x/print`);
    await vi.waitFor(() => expect(currentUrl(router)).toContain('/login'));
  });

  it('says so when the order does not exist', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    renderApp('/purchase-orders/nope/print');
    expect(await screen.findByText('Purchase order not found')).toBeVisible();
  });

  it('has no axe violations', async () => {
    const { container } = await openPrint('Demo Hardware Store');
    expect(await axeViolations(container)).toEqual([]);
  });
});
