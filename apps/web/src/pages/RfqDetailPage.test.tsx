import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeIndents, showMasterProjects } from '@/test/fake-indents';
import { fakeRfqs } from '@/test/fake-rfqs';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];
type User = ReturnType<typeof renderApp>['user'];

async function openRfq(id: string, access: Access = roleAccess('purchase')) {
  showMasterProjects();
  signIn(access, 'Purchase User');
  const app = renderApp(`/rfqs/${id}`);
  await screen.findByRole('heading', { level: 2, name: 'Lines' });
  return app;
}

/** An RFQ out for quotes, lines 1 and 2, with three vendors invited. */
function sentRfq() {
  return fakeRfqs.seed({
    number: 'RFQ/2026-27/0001',
    status: 'sent',
    rfqDate: '2026-12-08',
    sentAt: '2026-12-08T05:00:00.000Z',
    sentByName: 'Demo Purchase',
    vendors: ['Demo Cement Traders', 'Demo Hardware Store', 'Example Sand and Aggregates'],
  });
}

async function enterQuote(
  user: User,
  vendor: string,
  v: { rates: string[]; validUntil?: string; freight?: string },
) {
  await user.click(
    await screen.findByRole('button', { name: new RegExp(`(Enter|Revise) quote of ${vendor}`) }),
  );
  const dialog = await screen.findByRole('dialog', { name: new RegExp(`quote of ${vendor}`) });
  await user.clear(within(dialog).getByLabelText(/^Quote date/));
  await user.type(within(dialog).getByLabelText(/^Quote date/), '2026-12-09');
  await user.clear(within(dialog).getByLabelText(/^Valid until/));
  await user.type(within(dialog).getByLabelText(/^Valid until/), v.validUntil ?? '2026-12-31');
  for (const [i, rate] of v.rates.entries()) {
    const box = within(dialog).getByLabelText(`Rate for line ${i + 1}`);
    await user.clear(box);
    if (rate) await user.type(box, rate);
  }
  if (v.freight) {
    await user.clear(within(dialog).getByLabelText(/^Freight/));
    await user.type(within(dialog).getByLabelText(/^Freight/), v.freight);
  }
  await user.click(within(dialog).getByRole('button', { name: /^(Enter|Save) quote$/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

const comparison = () => within(screen.getByRole('region', { name: 'Quotes compared' }));

describe('RFQ page: drafting and sending', () => {
  it('lists what is missing, then sends once a vendor is invited', async () => {
    const row = fakeRfqs.seed();
    const { user } = await openRfq(row.id);
    expect(screen.getByRole('heading', { level: 1, name: 'Draft RFQ' })).toBeInTheDocument();
    expect(screen.getByText(/Invite at least one vendor/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Invite vendors' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite vendors' });
    await user.click(await within(dialog).findByRole('checkbox', { name: /Demo Cement Traders/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Invite' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(await screen.findByRole('button', { name: 'Send for quotes' }));
    const confirm = await screen.findByRole('dialog', { name: 'Send this RFQ for quotes?' });
    await user.click(within(confirm).getByRole('button', { name: 'Send for quotes' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'RFQ/2026-27/0001' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Out for quotes').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Remove line/ })).not.toBeInTheDocument();
  });

  it('removes a line from a draft', async () => {
    const row = fakeRfqs.seed({ vendors: ['Demo Cement Traders'] });
    const { user } = await openRfq(row.id);
    await user.click(screen.getByRole('button', { name: 'Remove line 1' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove line 1?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove line' }));
    await waitFor(() =>
      expect(screen.queryByRole('cell', { name: /AAC blocks/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('cell', { name: /jointing mortar/ })).toBeInTheDocument();
  });

  it('deletes a draft and goes back to the list', async () => {
    const row = fakeRfqs.seed();
    const { user, router } = await openRfq(row.id);
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete this draft?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete draft' }));
    await waitFor(() => expect(currentUrl(router)).toBe('/rfqs'));
    expect(fakeRfqs.rows).toHaveLength(0);
  });

  it('shows not found for an unknown RFQ', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'), 'Purchase User');
    renderApp('/rfqs/nope');
    expect(await screen.findByText('RFQ not found')).toBeInTheDocument();
  });
});

describe('RFQ page: quotes and the comparative statement', () => {
  it('ranks quotes by landed cost per line (GST left out)', async () => {
    fakeIndents.settings = { ...fakeIndents.settings, rfqGstInLandedCost: 'never' };
    const row = sentRfq();
    const { user } = await openRfq(row.id);
    await enterQuote(user, 'Demo Cement Traders', { rates: ['5000', '400'] });
    await enterQuote(user, 'Demo Hardware Store', { rates: ['4800', ''], freight: '9000' });

    // Line 1: 30 cum. Cement Traders 30 x 5,000 = 1,50,000. Hardware Store 1,44,000 + all the
    // ₹9,000 freight (its only line) = 1,53,000. So Cement Traders is lowest.
    const line1 = comparison().getByRole('row', { name: /AAC blocks/ });
    expect(within(line1).getByText('₹1,50,000.00')).toBeInTheDocument();
    expect(within(line1).getByText('₹1,53,000.00')).toBeInTheDocument();
    expect(within(line1).getAllByText('Lowest')).toHaveLength(1);
    expect(screen.getByText(/2 of 3 vendors/)).toBeInTheDocument();
  });

  it('revises and deletes a quote', async () => {
    const row = sentRfq();
    fakeRfqs.seedQuote(row, 'Demo Cement Traders', ['500000', '40000']);
    const { user } = await openRfq(row.id);
    await enterQuote(user, 'Demo Cement Traders', { rates: ['5100', '410'] });
    expect(fakeRfqs.updateQuotation).toHaveBeenCalled();
    await user.click(
      screen.getByRole('button', { name: 'Delete the quote of Demo Cement Traders' }),
    );
    const confirm = await screen.findByRole('dialog', { name: /Delete the quote of Demo Cement/ });
    await user.click(within(confirm).getByRole('button', { name: 'Delete quote' }));
    expect(
      await screen.findByRole('button', { name: 'Enter quote of Demo Cement Traders' }),
    ).toBeInTheDocument();
  });

  it('needs a valid-until date in a quote', async () => {
    const row = sentRfq();
    const { user } = await openRfq(row.id);
    await user.click(screen.getByRole('button', { name: 'Enter quote of Demo Cement Traders' }));
    const dialog = await screen.findByRole('dialog', { name: /quote of Demo Cement Traders/ });
    await user.type(within(dialog).getByLabelText('Rate for line 1'), '5000');
    await user.click(within(dialog).getByRole('button', { name: 'Enter quote' }));
    expect(
      await within(dialog).findByText('Enter the date the quote is valid until.'),
    ).toBeInTheDocument();
    expect(fakeRfqs.createQuotation).not.toHaveBeenCalled();
  });
});

describe('RFQ page: award', () => {
  function quoted() {
    const row = sentRfq();
    fakeRfqs.seedQuote(row, 'Demo Cement Traders', ['500000', '40000']);
    fakeRfqs.seedQuote(row, 'Demo Hardware Store', ['520000', '39000']);
    fakeRfqs.seedQuote(row, 'Example Sand and Aggregates', ['530000', '41000']);
    return row;
  }

  it('lets Purchase award only the lowest quote of each line (Q13)', async () => {
    const row = quoted();
    const { user } = await openRfq(row.id);
    await user.click(screen.getByRole('button', { name: 'Award' }));
    const dialog = await screen.findByRole('dialog', { name: 'Award RFQ/2026-27/0001' });
    expect(within(dialog).getByText(/ask the Director to award this RFQ/)).toBeInTheDocument();
    const line1 = within(dialog).getByLabelText(/^Line 1: AAC blocks/);
    expect(
      within(line1).getByRole('option', { name: /Demo Hardware Store.*Director only/ }),
    ).toBeDisabled();
    expect(within(line1).getByRole('option', { name: /\(lowest\)/ })).toBeEnabled();
  });

  it('lets the Director award a vendor that is not the lowest, with a reason', async () => {
    const row = quoted();
    const { user } = await openRfq(row.id, roleAccess('director'));
    await user.click(screen.getByRole('button', { name: 'Award' }));
    const dialog = await screen.findByRole('dialog', { name: 'Award RFQ/2026-27/0001' });
    const line1 = within(dialog).getByLabelText(/^Line 1: AAC blocks/);
    const hardware = within(line1).getByRole('option', { name: /Demo Hardware Store/ });
    await user.selectOptions(line1, hardware);
    await user.click(within(dialog).getByRole('button', { name: 'Award' }));
    expect(
      await within(dialog).findByText('Give the reason for not choosing the lowest landed cost.'),
    ).toBeInTheDocument();
    expect(fakeRfqs.award).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Reason for line 1/), 'Delivers in 2 days');
    await user.click(within(dialog).getByRole('button', { name: 'Award' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const award = within(screen.getByRole('heading', { name: 'Award' }).parentElement!);
    expect(award.getByText(/not the lowest: Delivers in 2 days/)).toBeInTheDocument();
    expect(screen.getAllByText('Awarded').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Revoke award' })).toBeInTheDocument();
  });

  it('needs an award note with fewer quotes than the minimum', async () => {
    const row = sentRfq();
    fakeRfqs.seedQuote(row, 'Demo Cement Traders', ['500000', '40000']);
    const { user } = await openRfq(row.id);
    await user.click(screen.getByRole('button', { name: 'Award' }));
    const dialog = await screen.findByRole('dialog', { name: 'Award RFQ/2026-27/0001' });
    expect(within(dialog).getByText(/Only 1 valid quote came in/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Award' }));
    expect(await within(dialog).findByText('Say why fewer quotes are enough.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Award note/), 'Only stockist nearby');
    await user.click(within(dialog).getByRole('button', { name: 'Award' }));
    await waitFor(() => expect(fakeRfqs.award).toHaveBeenCalled());
  });

  it('revokes an award with a reason', async () => {
    const row = quoted();
    const { user } = await openRfq(row.id);
    await user.click(screen.getByRole('button', { name: 'Award' }));
    const dialog = await screen.findByRole('dialog', { name: 'Award RFQ/2026-27/0001' });
    await user.click(within(dialog).getByRole('button', { name: 'Award' }));
    await screen.findByRole('button', { name: 'Revoke award' });
    await user.click(screen.getByRole('button', { name: 'Revoke award' }));
    const revoke = await screen.findByRole('dialog', { name: 'Revoke the award?' });
    await user.type(within(revoke).getByLabelText(/^Reason/), 'Rates to be renegotiated');
    await user.click(within(revoke).getByRole('button', { name: 'Revoke award' }));
    expect(await screen.findByText(/Rates to be renegotiated/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Award' })).toBeInTheDocument();
  });

  it('cancels an RFQ out for quotes', async () => {
    const row = sentRfq();
    const { user } = await openRfq(row.id);
    await user.click(screen.getByRole('button', { name: 'Cancel RFQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this RFQ?' });
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Indent changed');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel RFQ' }));
    expect(await screen.findByText(/Indent changed/)).toBeInTheDocument();
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Enter quote/ })).not.toBeInTheDocument();
  });

  it('lets the Director award but not enter quotes', async () => {
    const row = quoted();
    await openRfq(row.id, roleAccess('director'));
    expect(screen.getByRole('button', { name: 'Award' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Enter quote|Revise quote/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel RFQ' })).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const row = quoted();
    const { container } = await openRfq(row.id);
    expect(await axeViolations(container)).toEqual([]);
  });
});
