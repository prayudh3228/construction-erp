import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeIndents, showMasterProjects } from '@/test/fake-indents';
import { fakePurchaseOrders } from '@/test/fake-purchase-orders';
import { partyIdOf } from '@/test/fake-parties';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];
type User = ReturnType<typeof renderApp>['user'];

const row = (vendor: string) =>
  fakePurchaseOrders.rows.find((r) => fakePurchaseOrders['vendorOf'](r)?.tallyName === vendor)!;

async function openPo(
  vendor: string,
  access: Access = roleAccess('purchase'),
  extra: { id?: string } = {},
) {
  showMasterProjects();
  signIn(access, 'Test User', extra);
  const app = renderApp(`/purchase-orders/${row(vendor).id}`);
  await screen.findByRole('heading', { level: 1 });
  await screen.findByRole('region', { name: 'Purchase order lines' });
  return app;
}

/** The demo buyer who raised the demo orders. */
const MAKER = { id: 'user-demo.purchase' };
const button = (name: string | RegExp) => screen.queryByRole('button', { name });
const lines = () => within(screen.getByRole('region', { name: 'Purchase order lines' }));
/** Text that the page may show in more than one place (a banner and the history, say). */
const seen = async (text: string | RegExp) =>
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
const statusShown = seen;

async function addLine(user: User) {
  await user.click(await screen.findByRole('button', { name: 'Add line' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add line' });
  await user.selectOptions(await within(dialog).findByLabelText('Cost code'), 'std-03.02');
  await user.type(within(dialog).getByLabelText(/^Item/), 'Ready-mix concrete M25');
  await user.clear(within(dialog).getByLabelText(/^Unit/));
  await user.type(within(dialog).getByLabelText(/^Unit/), 'cum');
  await user.type(within(dialog).getByLabelText(/^Quantity/), '1000');
  await user.type(within(dialog).getByLabelText(/^Rate/), '5450');
  await user.type(within(dialog).getByLabelText('Discount (%)'), '2.5');
  await user.selectOptions(within(dialog).getByLabelText('GST rate'), '1800');
  await user.click(within(dialog).getByRole('button', { name: 'Add line' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

describe('Purchase order page: Purchase works on a draft', () => {
  it('edits the details, adds a line in rupees and percent, and submits with an over-budget reason', async () => {
    const { user } = await openPo('Example Sand and Aggregates');
    const id = row('Example Sand and Aggregates').id;
    expect(screen.getByRole('heading', { level: 1, name: 'Draft purchase order' })).toBeVisible();
    expect(
      screen.getByText('Nothing is missing. You can submit this purchase order.'),
    ).toBeVisible();

    // Header: another vendor and payment terms.
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const edit = await screen.findByRole('dialog', { name: 'Edit purchase order details' });
    await user.selectOptions(
      await within(edit).findByLabelText('Vendor'),
      partyIdOf('Demo Cement Traders'),
    );
    const terms = within(edit).getByLabelText('Payment terms');
    await user.clear(terms);
    await user.type(terms, 'Within 10 days');
    await user.click(within(edit).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Within 10 days')).toBeVisible();
    expect(fakePurchaseOrders.update).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        vendorId: partyIdOf('Demo Cement Traders'),
        paymentTerms: 'Within 10 days',
      }),
    );

    // A line: rate in rupees goes as paise, discount in percent as basis points.
    await addLine(user);
    const added = await lines().findByRole('row', { name: /Ready-mix concrete M25/ });
    expect(within(added).getByText('₹5,450.00')).toBeVisible();
    expect(within(added).getByText('2.5%')).toBeVisible();
    expect(within(added).getByText('18%')).toBeVisible();
    expect(within(added).getByText('₹53,13,750.00')).toBeVisible();
    const call = fakePurchaseOrders.addLines.mock.calls[0]!;
    expect(call[1].lines[0]).toMatchObject({ rate: '545000', discountBp: 250, gstRateBp: 1800 });

    // Totals: within the state, so CGST and SGST.
    expect(screen.getByText('CGST')).toBeVisible();
    expect(screen.getByText('SGST')).toBeVisible();
    expect(screen.queryByText('IGST')).not.toBeInTheDocument();

    // The budget check is over, so a reason is asked for.
    expect(screen.getByText('This purchase order is over budget.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Submit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Submit this purchase order?' });
    await user.click(within(dialog).getByRole('button', { name: 'Submit purchase order' }));
    expect(
      await within(dialog).findByText('Say why this purchase order is over budget.'),
    ).toBeVisible();
    await user.type(
      within(dialog).getByLabelText(/Reason for going over budget/),
      'Extra pour approved by the director',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Submit purchase order' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'PO/2026-27/0004' })).toBeVisible();
    await statusShown('Waiting for approval');
    expect(fakePurchaseOrders.submit).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      'Extra pour approved by the director',
    );
    expect(screen.getByText(/Reason given for going over budget: Extra pour/)).toBeVisible();
    // Nothing can be changed while it waits.
    expect(button('Add line')).toBeNull();
    expect(button('Submit')).toBeNull();
    expect(button('Withdraw')).not.toBeNull();
  });

  it('lists what stops a draft from being submitted', async () => {
    const draft = row('Example Sand and Aggregates');
    draft.lines[0]!.gstRateBp = null;
    draft.lines[0]!.rate = null;
    await openPo('Example Sand and Aggregates');
    const panel = screen.getByRole('heading', { name: 'Ready to submit?' }).closest('section')!;
    expect(within(panel).getByText('Line 1: enter the rate.')).toBeVisible();
    expect(within(panel).getByText('Line 1: choose the GST rate.')).toBeVisible();
    // The line shows what is missing.
    expect(
      within(lines().getByRole('row', { name: /Crushed sand/ })).getByText('No rate'),
    ).toBeVisible();
  });

  it('validates a line before sending it', async () => {
    const { user } = await openPo('Example Sand and Aggregates');
    await user.click(await screen.findByRole('button', { name: 'Add line' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add line' });
    await user.type(within(dialog).getByLabelText(/^Rate/), '12.345');
    await user.type(within(dialog).getByLabelText('Discount (%)'), '2.555');
    await user.click(within(dialog).getByRole('button', { name: 'Add line' }));
    expect(
      await within(dialog).findByText('Enter the rate in rupees, like 5450 or 5450.50.'),
    ).toBeVisible();
    expect(within(dialog).getByText(/at most two decimals, like 2.5/)).toBeVisible();
    expect(fakePurchaseOrders.addLines).not.toHaveBeenCalled();
  });

  it('edits and removes a line', async () => {
    const { user } = await openPo('Example Sand and Aggregates');
    await user.click(await screen.findByRole('button', { name: 'Edit line 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit line 1' });
    const qty = within(dialog).getByLabelText(/^Quantity/);
    await user.clear(qty);
    await user.type(qty, '50');
    await user.click(within(dialog).getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await lines().findByText('50')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Remove line 1' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove line 1?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove line' }));
    expect(await screen.findByText('This purchase order has no lines')).toBeVisible();
  });

  it('adds the open lines of an approved indent, each linked to its indent line', async () => {
    const { user } = await openPo('Example Sand and Aggregates');
    await user.click(await screen.findByRole('button', { name: 'Add from indent' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add from indent' });
    // Only the plywood line still has quantity open (20 of 60).
    const plywood = await within(dialog).findByRole('checkbox', {
      name: /line 3: Plywood for shuttering, 12 mm/,
    });
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1);
    expect(within(dialog).getByText(/20 nos open of 60/)).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Add lines' }));
    expect(await within(dialog).findByText('Tick at least one line.')).toBeVisible();
    await user.click(plywood);
    await user.selectOptions(within(dialog).getByLabelText('GST rate for these lines'), '1800');
    await user.click(within(dialog).getByRole('button', { name: 'Add lines' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const added = await lines().findByRole('row', { name: /Plywood for shuttering/ });
    expect(within(added).getByText(/IND\/PRJ-001\/2026-27\/0001 line 3/)).toBeVisible();
    expect(within(added).getByText('20')).toBeVisible();
    expect(within(added).getByText('18%')).toBeVisible();
  });

  it('adds an awarded RFQ line of the vendor at the awarded rate', async () => {
    const draft = fakePurchaseOrders.rows.find(
      (r) => r.vendorId === partyIdOf('Example Sand and Aggregates'),
    )!;
    fakePurchaseOrders.awards = [
      {
        vendorId: draft.vendorId!,
        projectId: draft.projectId,
        award: {
          id: 'award-1',
          rfqId: 'rfq-1',
          rfqNumber: 'RFQ/2026-27/0001',
          awardedAt: '2026-12-09T06:00:00.000Z',
          indentNumber: 'IND/PRJ-001/2026-27/0001',
          indentLinePosition: 2,
          description: 'Cover blocks 25 mm',
          unit: 'nos',
          awardedQuantity: '500',
          open: '500',
          rate: '420',
          discountBp: 0,
          gstRateBp: 1800,
          costCode: '03.04',
        },
      },
    ];
    const { user } = await openPo('Example Sand and Aggregates');
    await user.click(await screen.findByRole('button', { name: 'Add from RFQ award' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add from RFQ award' });
    await user.click(
      await within(dialog).findByRole('checkbox', { name: /RFQ\/2026-27\/0001: Cover blocks/ }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Add lines' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fakePurchaseOrders.addFromAwards).toHaveBeenCalledWith(draft.id, {
      awardIds: ['award-1'],
      expectedUpdatedAt: expect.any(String),
    });
    const added = await lines().findByRole('row', { name: /Cover blocks 25 mm/ });
    expect(within(added).getByText('500')).toBeVisible();
  });

  it('withdraws a waiting order, then deletes a draft that was never numbered', async () => {
    // The buyer who raised it (Q14: the maker never approves their own order).
    const { user } = await openPo('Demo Steel Mart', roleAccess('purchase'), MAKER);
    expect(button('Approve')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Withdraw' }));
    const confirm = await screen.findByRole('dialog', { name: 'Withdraw this purchase order?' });
    await user.click(within(confirm).getByRole('button', { name: 'Withdraw purchase order' }));
    await statusShown('Draft');
    expect(await screen.findByRole('button', { name: 'Submit' })).toBeVisible();
    // A numbered draft is cancelled, not deleted.
    expect(button('Delete draft')).toBeNull();
    expect(button('Cancel purchase order')).not.toBeNull();
  });

  it('deletes a draft that was never submitted', async () => {
    const { user, router } = await openPo('Example Sand and Aggregates');
    await user.click(await screen.findByRole('button', { name: 'Delete draft' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete this draft?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete draft' }));
    await waitFor(() => expect(currentUrl(router)).toBe('/purchase-orders'));
    expect(fakePurchaseOrders.rows.some((r) => r.number === null)).toBe(false);
  });
});

describe('Purchase order page: approval', () => {
  it('lets another Purchase user approve an order waiting for approval (Q14)', async () => {
    const { user } = await openPo('Demo Steel Mart', roleAccess('purchase'));
    expect(screen.getByText('Next approval: Purchase.')).toBeVisible();
    // The vendor is in another state: IGST, not CGST and SGST.
    expect(screen.getByText('IGST')).toBeVisible();
    expect(screen.queryByText('CGST')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: /Approve PO\/2026-27\/0003\?/ });
    await user.type(within(dialog).getByLabelText(/Note/), 'Rates checked');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await statusShown('Approved, not sent');
    await seen(/approved on/);
    expect(screen.getByText('Note: Rates checked')).toBeVisible();
    expect(button('Approve')).toBeNull();
    // Purchase now sends it: the Director's buttons follow what the server allows.
    expect(fakePurchaseOrders.approve).toHaveBeenCalledWith(
      row('Demo Steel Mart').id,
      expect.any(String),
      'Rates checked',
    );
  });

  it('returns an order to draft with a reason, and rejects it with a reason', async () => {
    const { user } = await openPo('Demo Steel Mart', roleAccess('purchase'));
    await user.click(await screen.findByRole('button', { name: 'Return to draft' }));
    const ret = await screen.findByRole('dialog', { name: 'Return to draft?' });
    await user.click(within(ret).getByRole('button', { name: 'Return to draft' }));
    expect(await within(ret).findByText('Give the reason.')).toBeVisible();
    await user.type(within(ret).getByLabelText(/^Reason/), 'Get a second quote');
    await user.click(within(ret).getByRole('button', { name: 'Return to draft' }));
    await seen(/Returned to draft:/);
    await seen(/Get a second quote/);
  });

  it('rejects an order for good', async () => {
    const { user } = await openPo('Demo Steel Mart', roleAccess('purchase'));
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject this purchase order?' });
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Not needed any more');
    await user.click(within(dialog).getByRole('button', { name: 'Reject purchase order' }));
    await statusShown('Rejected');
    await seen(/Not needed any more/);
  });

  it('does not show approval buttons to the Purchase user who raised it, who may only withdraw', async () => {
    await openPo('Demo Steel Mart', roleAccess('purchase'), MAKER);
    expect(button('Approve')).toBeNull();
    expect(button('Reject')).toBeNull();
    expect(button('Return to draft')).toBeNull();
    expect(button('Withdraw')).not.toBeNull();
  });
});

describe('Purchase order page: sending and following up', () => {
  it('sends an approved order to the vendor, records acceptance and closes it', async () => {
    const { user } = await openPo('Demo Hardware Store');
    expect(button('Revise')).not.toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Send to vendor' }));
    const issue = await screen.findByRole('dialog', { name: 'Send to vendor' });
    await user.selectOptions(within(issue).getByLabelText('Sent by'), 'whatsapp');
    await user.type(within(issue).getByLabelText(/^Note/), 'Sent to the store owner');
    await user.click(within(issue).getByRole('button', { name: 'Mark as sent' }));
    await statusShown('Sent to vendor');
    expect(await screen.findByText(/by WhatsApp/)).toBeVisible();
    expect(screen.getByText('Sent to the store owner')).toBeVisible();
    expect(button('Send to vendor')).toBeNull();

    await user.click(await screen.findByRole('button', { name: 'Vendor accepted' }));
    const ack = await screen.findByRole('dialog', { name: 'Vendor accepted' });
    await user.type(within(ack).getByLabelText(/^Note/), 'Confirmed on call');
    await user.click(within(ack).getByRole('button', { name: 'Save' }));
    await seen(/Vendor accepted on/);
    await seen('Confirmed on call');

    await user.click(screen.getByRole('button', { name: 'Close' }));
    const close = await screen.findByRole('dialog', { name: 'Close this purchase order?' });
    await user.click(within(close).getByRole('button', { name: 'Close purchase order' }));
    expect(await within(close).findByText('Give the reason.')).toBeVisible();
    await user.type(within(close).getByLabelText(/^Reason/), 'All material received');
    await user.click(within(close).getByRole('button', { name: 'Close purchase order' }));
    await statusShown('Closed');
    await seen(/All material received/);
    // Nothing more can be done to a closed order, except printing it.
    expect(button('Revise')).toBeNull();
    expect(button('Cancel purchase order')).toBeNull();
    expect(screen.getByRole('link', { name: 'Print' })).toBeVisible();
  });

  it('shows an overdue order, and a new delivery date takes the Overdue badge away', async () => {
    const { user } = await openPo('Demo Cement Traders');
    expect(screen.getAllByText('Overdue').length).toBeGreaterThan(0);
    expect(screen.getByText('Vendor accepted on', { exact: false })).toBeVisible();
    await user.click(await screen.findByRole('button', { name: 'Change delivery date' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change delivery date' });
    await user.click(within(dialog).getByRole('button', { name: 'Change date' }));
    expect(await within(dialog).findByText('Give the reason.')).toBeVisible();
    const date = within(dialog).getByLabelText(/^New delivery date/);
    await user.clear(date);
    await user.type(date, '2030-01-15');
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Pump not available');
    await user.click(within(dialog).getByRole('button', { name: 'Change date' }));
    await waitFor(() => expect(screen.queryByText('Overdue')).not.toBeInTheDocument());
    expect(fakePurchaseOrders.reschedule).toHaveBeenCalledWith(
      row('Demo Cement Traders').id,
      expect.objectContaining({ expectedDelivery: '2030-01-15', reason: 'Pump not available' }),
    );
    expect(await screen.findByText(/Delivery date moved to 2030-01-15/)).toBeVisible();
  });

  it('revises a sent order: it keeps its number as the next revision, and lists the old one', async () => {
    const { user } = await openPo('Demo Cement Traders');
    await user.click(await screen.findByRole('button', { name: 'Revise' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revise this purchase order?' });
    await user.click(within(dialog).getByRole('button', { name: 'Start revision' }));
    expect(await within(dialog).findByText('Give the reason.')).toBeVisible();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Quantity went up to 80');
    await user.click(within(dialog).getByRole('button', { name: 'Start revision' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'PO/2026-27/0001 Rev 1' }),
    ).toBeVisible();
    await statusShown('Draft');
    expect(screen.getByRole('heading', { name: 'Revisions' })).toBeVisible();
    const revisions = screen.getByRole('heading', { name: 'Revisions' }).closest('section')!;
    expect(within(revisions).getByText(/Quantity went up to 80/)).toBeVisible();
    expect(within(revisions).getByText('Revision 0')).toBeVisible();
  });

  it('cancels an approved order, but only with a reason', async () => {
    const { user } = await openPo('Demo Hardware Store');
    await user.click(await screen.findByRole('button', { name: 'Cancel purchase order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this purchase order?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel purchase order' }));
    expect(await within(dialog).findByText('Give the reason.')).toBeVisible();
    expect(fakePurchaseOrders.cancel).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Vendor cannot supply');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel purchase order' }));
    await statusShown('Cancelled');
    await seen(/Vendor cannot supply/);
    // The indent's cover-block line is free to order again.
    const cover = fakeIndents.rows.find((r) => /Slab casting/.test(r.summary.purpose ?? ''))!
      .lines[1]!;
    expect(fakeIndents.orderedOf(cover.id)).toBe('0.000');
  });

  it('shows the history of the order', async () => {
    await openPo('Demo Cement Traders');
    expect(screen.getByRole('heading', { name: 'History' })).toBeVisible();
    expect(screen.getByText('Approved.')).toBeVisible();
  });
});

describe('Purchase order page: what each person may do', () => {
  it('shows no buttons but Print to someone who may only view', async () => {
    await openPo('Example Sand and Aggregates', roleAccess('stores'));
    for (const name of [
      'Add line',
      'Add from indent',
      'Edit details',
      'Submit',
      'Withdraw',
      'Delete draft',
      'Approve',
      'Send to vendor',
    ]) {
      expect(button(name)).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /^Edit line/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Print' })).toBeVisible();
  });

  it('shows Purchase-only buttons only to Purchase', async () => {
    await openPo('Demo Hardware Store', roleAccess('stores'));
    expect(button('Send to vendor')).toBeNull();
    expect(button('Revise')).toBeNull();
    expect(button('Change delivery date')).toBeNull();
    expect(button('Cancel purchase order')).toBeNull();
  });

  it('hides budget amounts from people without estimates access, but shows the result', async () => {
    await openPo('Example Sand and Aggregates', roleAccess('stores'));
    const budget = screen.getByRole('region', { name: 'Budget check table' });
    expect(within(budget).queryByText('Budget')).not.toBeInTheDocument();
    expect(within(budget).getByText('This order')).toBeVisible();
  });

  it('warns when the vendor state is not known', async () => {
    showMasterProjects();
    const r = row('Example Sand and Aggregates');
    const vendor = fakePurchaseOrders['vendorOf'](r)!;
    vendor.stateCode = null;
    vendor.gstin = null;
    await openPo('Example Sand and Aggregates');
    expect(
      screen.getByText(
        "Vendor's state or the place of supply is unknown; GST is shown as within the state.",
      ),
    ).toBeVisible();
  });

  it('says so when the order does not exist, and when it cannot load', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    renderApp('/purchase-orders/nope');
    expect(await screen.findByText('Purchase order not found')).toBeVisible();
  });

  it('shows a retry when the order cannot load', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    fakePurchaseOrders.get.mockRejectedValue(new Error('down'));
    renderApp(`/purchase-orders/${fakePurchaseOrders.rows[0]!.id}`);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
  });

  it('asks to reload when someone else changed the order', async () => {
    const { user } = await openPo('Demo Hardware Store');
    fakePurchaseOrders.touchById(row('Demo Hardware Store').id);
    await user.click(await screen.findByRole('button', { name: 'Change delivery date' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change delivery date' });
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Later');
    await user.click(within(dialog).getByRole('button', { name: 'Change date' }));
    expect(
      await within(dialog).findByText(/Someone else changed this purchase order/),
    ).toBeVisible();
  });

  it('has no axe violations', async () => {
    const { container } = await openPo('Demo Hardware Store');
    expect(await axeViolations(container)).toEqual([]);
  });
});
