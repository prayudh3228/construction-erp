import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import {
  PARTY_CEMENT,
  PARTY_CLIENT,
  PARTY_OLD,
  PARTY_SAND,
  PARTY_STEEL,
  UNKNOWN_PARTY,
  fakeParties,
} from '@/test/fake-parties';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

async function open(id: string, access: Access = roleAccess('finance')) {
  signIn(access, 'Test User');
  const app = renderApp(`/parties/${id}`);
  await screen.findByRole('heading', { level: 1 });
  return app;
}

async function openBank(id: string, access: Access = roleAccess('finance')) {
  const app = await open(id, access);
  await app.user.click(await screen.findByRole('tab', { name: 'Bank accounts' }));
  return app;
}

const partyOf = (id: string) => fakeParties.parties.find((p) => p.id === id)!;

describe('Party page: details', () => {
  it('shows the names, status, back link and every detail', async () => {
    await open(PARTY_CEMENT);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Demo Cement Traders' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Legal name: Demo Cement Traders Private Limited')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Party master' })).toHaveAttribute('href', '/parties');
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);
    const dl = screen.getByText('Tally ledger name').closest('dl')!;
    expect(within(dl).getByText('Sundry Creditors / Material Suppliers')).toBeInTheDocument();
    expect(within(dl).getByText('ZZZCA0000Z')).toBeInTheDocument();
    expect(within(dl).getByText('Pune')).toBeInTheDocument();
    expect(within(dl).getByText('Maharashtra')).toBeInTheDocument();
    expect(within(dl).getByText('30 days')).toBeInTheDocument();
    expect(await within(dl).findByText('Purchase of goods')).toBeInTheDocument();
    expect(within(dl).getByText('No projects')).toBeInTheDocument();
  });

  it('shows a not-found state for an unknown party', async () => {
    signIn(roleAccess('finance'));
    renderApp(`/parties/${UNKNOWN_PARTY}`);
    expect(await screen.findByText('Party not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the Party master' })).toBeInTheDocument();
  });

  it('tells a user without access, without loading the party', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    renderApp(`/parties/${PARTY_CEMENT}`);
    expect(
      await screen.findByText('You do not have access to the Party master'),
    ).toBeInTheDocument();
    expect(fakeParties.get).not.toHaveBeenCalled();
  });

  it('is read-only for a view-only role', async () => {
    await open(PARTY_CEMENT, userAccessFor({ parties: ['view'] }, false));
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch off' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete party' })).not.toBeInTheDocument();
    expect(screen.getByText(/view this party but not edit it/)).toBeInTheDocument();
  });

  it('edits details and saves, sending the version it read', async () => {
    const { user } = await open(PARTY_CEMENT);
    const before = partyOf(PARTY_CEMENT).updatedAt;
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const city = screen.getByLabelText(/^City/);
    await user.clear(city);
    await user.type(city, 'Nashik');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fakeParties.update).toHaveBeenCalledTimes(1));
    expect(fakeParties.update.mock.calls[0]![1]).toMatchObject({
      city: 'Nashik',
      expectedUpdatedAt: before,
    });
    expect(await screen.findByText('Nashik')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Edit party' })).not.toBeInTheDocument();
  });

  it('shows what is wrong inline and saves nothing', async () => {
    const { user } = await open(PARTY_CEMENT);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    await user.clear(screen.getByLabelText(/^Tally ledger name/));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter the Tally ledger name.')).toBeInTheDocument();
    expect(fakeParties.update).not.toHaveBeenCalled();
  });

  it('explains a stale edit and reloads the latest copy', async () => {
    const { user } = await open(PARTY_CEMENT);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const city = screen.getByLabelText(/^City/);
    await user.clear(city);
    await user.type(city, 'Thane');
    // Someone else saves first.
    fakeParties.touch(PARTY_CEMENT);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Someone else changed this party after you opened it');
    await user.click(within(alert).getByRole('button', { name: 'Reload' }));
    // The form restarts from the latest copy: the typed city is gone and Save now works.
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByLabelText(/^City/)).toHaveValue('Pune');
    await user.clear(screen.getByLabelText(/^City/));
    await user.type(screen.getByLabelText(/^City/), 'Thane');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Thane')).toBeInTheDocument();
  });

  it('asks before saving a possible duplicate, then saves anyway', async () => {
    const { user } = await open(PARTY_CEMENT);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const phone = screen.getByLabelText(/^Phone/);
    await user.clear(phone);
    // The Steel Mart's phone number: a soft match, not a blocking one.
    await user.type(phone, partyOf(PARTY_STEEL).phone!);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('This may be a party you already have.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(fakeParties.update).toHaveBeenCalledTimes(2));
    expect(fakeParties.update.mock.calls[1]![1]).toMatchObject({ acceptDuplicates: true });
  });
});

describe('Party page: switching off and on', () => {
  it('switches off only with a reason, then on again', async () => {
    const { user } = await open(PARTY_STEEL);
    await user.click(screen.getByRole('button', { name: 'Switch off' }));
    const form = await screen.findByRole('form', { name: 'Switch party' });
    await user.click(within(form).getByRole('button', { name: 'Switch off' }));
    expect(await screen.findByText('Write down why it is switched off.')).toBeInTheDocument();
    expect(fakeParties.update).not.toHaveBeenCalled();

    await user.type(within(form).getByLabelText(/^Reason/), 'Stopped trading');
    await user.click(within(form).getByRole('button', { name: 'Switch off' }));
    await waitFor(() => expect(fakeParties.update).toHaveBeenCalledTimes(1));
    expect(fakeParties.update.mock.calls[0]![1]).toMatchObject({
      active: false,
      inactiveReason: 'Stopped trading',
    });
    expect(await screen.findByText(/Switched off: Stopped trading/)).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Switch on' }));
    const on = await screen.findByRole('form', { name: 'Switch party' });
    expect(within(on).queryByLabelText(/^Reason/)).not.toBeInTheDocument();
    await user.click(within(on).getByRole('button', { name: 'Switch on' }));
    await waitFor(() => expect(fakeParties.update).toHaveBeenCalledTimes(2));
    expect(fakeParties.update.mock.calls[1]![1]).toMatchObject({ active: true });
    await waitFor(() => expect(screen.queryByText(/Switched off:/)).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'Switch off' })).toBeInTheDocument();
  });

  it('shows a switched-off party with its reason', async () => {
    await open(PARTY_OLD);
    expect(screen.getByText(/It cannot be chosen on new documents/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch on' })).toBeInTheDocument();
  });
});

describe('Party page: delete', () => {
  it('deletes a party nothing uses and returns to the list', async () => {
    const { user, router } = await open(PARTY_SAND);
    await user.click(screen.getByRole('button', { name: 'Delete party' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete Example Sand and Aggregates?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Delete party' }));
    await waitFor(() => expect(fakeParties.remove).toHaveBeenCalledWith(PARTY_SAND));
    await waitFor(() => expect(currentUrl(router)).toBe('/parties'));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Party master' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Example Sand and Aggregates')).not.toBeInTheDocument();
  });

  it('shows the refusal for a party that is in use, and keeps the party', async () => {
    const { user, router } = await open(PARTY_CLIENT);
    await user.click(screen.getByRole('button', { name: 'Delete party' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete party' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This party is used by a project or has bank accounts. Switch it off instead.',
    );
    expect(currentUrl(router)).toBe(`/parties/${PARTY_CLIENT}`);
    expect(partyOf(PARTY_CLIENT)).toBeDefined();
  });

  it('hides Delete and Merge from a role that may edit but not delete', async () => {
    await open(PARTY_CEMENT, roleAccess('purchase'));
    expect(screen.getByRole('button', { name: 'Switch off' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete party' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Merge into another party' }),
    ).not.toBeInTheDocument();
  });
});

describe('Party page: merge', () => {
  async function openMerge() {
    const app = await open(PARTY_SAND);
    await app.user.click(screen.getByRole('button', { name: 'Merge into another party' }));
    const form = await screen.findByRole('form', { name: 'Merge party' });
    // The list of parties loads first; the picker says "Choose a party" once it has them.
    await within(form).findByText('Choose a party');
    return { ...app, form };
  }

  it('warns that a merge cannot be undone, and needs a party and a reason', async () => {
    const { user, form } = await openMerge();
    expect(within(form).getByText('This cannot be undone.')).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Merge parties' }));
    expect(await within(form).findByText('Choose the party to keep.')).toBeInTheDocument();
    expect(within(form).getByText('Write down why.')).toBeInTheDocument();
    expect(fakeParties.merge).not.toHaveBeenCalled();
  });

  it('offers only other active parties to keep', async () => {
    const { user, form } = await openMerge();
    await user.click(await within(form).findByLabelText(/^Party to keep/));
    expect(await screen.findByRole('option', { name: /Demo Steel Mart/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Example Sand and Aggregates/ })).toBeNull();
    // Switched off parties cannot be kept.
    expect(screen.queryByRole('option', { name: /Old Demo Transport Co/ })).toBeNull();
  });

  it('merges into the chosen party and shows the merged banner, read-only', async () => {
    const { user, form } = await openMerge();
    await user.click(await within(form).findByLabelText(/^Party to keep/));
    await user.click(await screen.findByRole('option', { name: /Demo Steel Mart/ }));
    expect(
      within(form).getByText('Example Sand and Aggregates will be merged into Demo Steel Mart.'),
    ).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Reason/), 'Entered twice');
    await user.click(within(form).getByRole('button', { name: 'Merge parties' }));
    await waitFor(() => expect(fakeParties.merge).toHaveBeenCalledTimes(1));
    expect(fakeParties.merge.mock.calls[0]![0]).toBe(PARTY_SAND);
    expect(fakeParties.merge.mock.calls[0]![1]).toMatchObject({
      intoId: PARTY_STEEL,
      reason: 'Entered twice',
    });
    const banner = await screen.findByText(/This party is read-only/);
    expect(banner).toHaveTextContent('Merged into Demo Steel Mart on');
    expect(within(banner).getByRole('link', { name: 'Demo Steel Mart' })).toHaveAttribute(
      'href',
      `/parties/${PARTY_STEEL}`,
    );
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch off' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Merge into another party' })).toBeNull();
    expect(screen.getByText(/A merged party is read-only/)).toBeInTheDocument();
  });

  it('shows the server refusal inside the dialog', async () => {
    const { user, form } = await openMerge();
    fakeParties.merge.mockRejectedValueOnce(
      new ApiRequestError(409, 'PARTY_MERGE_REFUSED', 'Choose an active party to keep.', []),
    );
    await user.click(await within(form).findByLabelText(/^Party to keep/));
    await user.click(await screen.findByRole('option', { name: /Demo Steel Mart/ }));
    await user.type(within(form).getByLabelText(/^Reason/), 'Entered twice');
    await user.click(within(form).getByRole('button', { name: 'Merge parties' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'Choose an active party to keep.',
    );
  });

  it('shows an already merged party read-only, also on its bank accounts', async () => {
    const sand = partyOf(PARTY_SAND);
    await fakeParties.merge(PARTY_SAND, {
      intoId: PARTY_STEEL,
      reason: 'Same firm',
      expectedUpdatedAt: sand.updatedAt,
    });
    const { user } = await open(PARTY_SAND);
    expect(screen.getByText(/This party is read-only/)).toBeInTheDocument();
    await user.click(await screen.findByRole('tab', { name: 'Bank accounts' }));
    expect(await screen.findByText('No bank accounts yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add bank account' })).not.toBeInTheDocument();
  });
});

describe('Party page: bank accounts', () => {
  it('hides the tab without vendor_bank_details view, and never asks for the accounts', async () => {
    await open(PARTY_CEMENT, roleAccess('purchase'));
    expect(screen.getByRole('tab', { name: 'Details' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Bank accounts' })).not.toBeInTheDocument();
    expect(fakeParties.listBankAccounts).not.toHaveBeenCalled();
  });

  it('shows account numbers masked', async () => {
    await openBank(PARTY_CEMENT);
    const list = await screen.findByRole('list', { name: 'Bank accounts' });
    expect(within(list).getByText('XXXXXXXX0101')).toBeInTheDocument();
    expect(within(list).queryByText('000000000101')).not.toBeInTheDocument();
    expect(within(list).getByText('Primary')).toBeInTheDocument();
    expect(within(list).getByText('DEMO0000001')).toBeInTheDocument();
    expect(within(list).getByText('Demo Bank, Pune Camp')).toBeInTheDocument();
    expect(screen.getByText(/recorded in the audit log/)).toBeInTheDocument();
  });

  it('reveals the full number on request and keeps the audit note in view', async () => {
    const { user } = await openBank(PARTY_CEMENT);
    await user.click(await screen.findByRole('button', { name: /Show number for/ }));
    await waitFor(() =>
      expect(fakeParties.revealBankAccount).toHaveBeenCalledWith(
        PARTY_CEMENT,
        fakeParties.accounts.find((a) => a.partyId === PARTY_CEMENT)!.id,
      ),
    );
    expect(await screen.findByText('000000000101')).toBeInTheDocument();
    expect(screen.queryByText('XXXXXXXX0101')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Show number for/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Viewing a full number is recorded in the audit log/),
    ).toBeInTheDocument();
  });

  it('adds an account, with the number masked afterwards', async () => {
    const { user } = await openBank(PARTY_SAND);
    expect(await screen.findByText('No bank accounts yet')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Add bank account' })[0]!);
    const form = await screen.findByRole('form', { name: 'Bank account' });
    await user.type(
      within(form).getByLabelText(/^Account holder name/),
      'Example Sand and Aggregates',
    );
    await user.type(within(form).getByLabelText(/^Account number/), '000000000303');
    await user.type(within(form).getByLabelText(/^IFSC/), 'demo0000003');
    await user.type(within(form).getByLabelText(/^Bank name/), 'Demo Bank');
    await user.click(within(form).getByRole('button', { name: 'Add account' }));
    await waitFor(() => expect(fakeParties.createBankAccount).toHaveBeenCalledTimes(1));
    expect(fakeParties.createBankAccount.mock.calls[0]![1]).toMatchObject({
      accountNumber: '000000000303',
      ifsc: 'DEMO0000003',
    });
    expect(await screen.findByText('XXXXXXXX0303')).toBeInTheDocument();
    expect(screen.queryByText('000000000303')).not.toBeInTheDocument();
    expect(screen.getByText('Primary')).toBeInTheDocument();
  });

  it('shows what is missing when adding an account, and saves nothing', async () => {
    const { user } = await openBank(PARTY_SAND);
    await user.click((await screen.findAllByRole('button', { name: 'Add bank account' }))[0]!);
    const form = await screen.findByRole('form', { name: 'Bank account' });
    await user.click(within(form).getByRole('button', { name: 'Add account' }));
    expect(await within(form).findAllByText(/./, { selector: '[id$="-error"]' })).not.toHaveLength(
      0,
    );
    expect(fakeParties.createBankAccount).not.toHaveBeenCalled();
  });

  it('warns when another party has the number, then saves anyway', async () => {
    const { user } = await openBank(PARTY_SAND);
    await user.click((await screen.findAllByRole('button', { name: 'Add bank account' }))[0]!);
    const form = await screen.findByRole('form', { name: 'Bank account' });
    await user.type(
      within(form).getByLabelText(/^Account holder name/),
      'Example Sand and Aggregates',
    );
    // Demo Cement Traders already has this number.
    await user.type(within(form).getByLabelText(/^Account number/), '000000000101');
    await user.type(within(form).getByLabelText(/^IFSC/), 'DEMO0000001');
    await user.type(within(form).getByLabelText(/^Bank name/), 'Demo Bank');
    await user.click(within(form).getByRole('button', { name: 'Add account' }));
    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('Another party has this account number.');
    expect(alert).toHaveTextContent('Same bank account number as Demo Cement Traders');
    expect(fakeParties.accounts.filter((a) => a.partyId === PARTY_SAND)).toHaveLength(0);
    await user.click(within(alert).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(fakeParties.createBankAccount).toHaveBeenCalledTimes(2));
    expect(fakeParties.createBankAccount.mock.calls[1]![1]).toMatchObject({
      acceptDuplicates: true,
    });
    expect(await screen.findByText('XXXXXXXX0101')).toBeInTheDocument();
  });

  it('switches an account off and on again', async () => {
    const { user } = await openBank(PARTY_CEMENT);
    await user.click(
      await screen.findByRole('button', { name: 'Switch off account XXXXXXXX0101' }),
    );
    await waitFor(() =>
      expect(fakeParties.updateBankAccount.mock.calls[0]![2]).toEqual({ active: false }),
    );
    expect(await screen.findByText('Switched off')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Switch on account XXXXXXXX0101' }));
    await waitFor(() =>
      expect(fakeParties.updateBankAccount.mock.calls[1]![2]).toEqual({ active: true }),
    );
    await waitFor(() => expect(screen.queryByText('Switched off')).not.toBeInTheDocument());
  });

  it('edits an account without letting the number change', async () => {
    const { user } = await openBank(PARTY_CEMENT);
    await user.click(await screen.findByRole('button', { name: 'Edit account XXXXXXXX0101' }));
    const form = await screen.findByRole('form', { name: 'Bank account' });
    expect(within(form).getByLabelText(/^Account number/)).toBeDisabled();
    const branch = within(form).getByLabelText(/^Branch/);
    await user.clear(branch);
    await user.type(branch, 'Pune Station');
    await user.click(within(form).getByRole('button', { name: 'Save account' }));
    expect(await screen.findByText('Demo Bank, Pune Station')).toBeInTheDocument();
  });

  it('lets a view-only bank role see accounts but not change them', async () => {
    await openBank(
      PARTY_CEMENT,
      userAccessFor({ parties: ['view'], vendor_bank_details: ['view'] }, false),
    );
    expect(await screen.findByText('XXXXXXXX0101')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Show number for/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add bank account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit account/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Switch off account/ })).not.toBeInTheDocument();
  });
});

describe('Party page: accessibility', () => {
  it('has no accessibility violations on the details, the bank accounts and the dialogs', async () => {
    const { container, user } = await open(PARTY_CEMENT);
    await screen.findByText('Purchase of goods');
    expect(await axeViolations(container)).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    await screen.findByRole('form', { name: 'Edit party' });
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('tab', { name: 'Bank accounts' }));
    await screen.findByRole('list', { name: 'Bank accounts' });
    expect(await axeViolations(container)).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Add bank account' }));
    await screen.findByRole('form', { name: 'Bank account' });
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
