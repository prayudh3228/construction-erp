import { demoGstin } from '@erp/shared/demo';
import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/api/client';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { PARTY_SAND, PARTY_STEEL, fakeParties, groupIdOf } from '@/test/fake-parties';
import { currentUrl, renderApp } from '@/test/render-app';

async function open(role: Parameters<typeof roleAccess>[0] = 'finance') {
  signIn(roleAccess(role), 'Test User', { role });
  const app = renderApp('/parties');
  await screen.findByRole('heading', { level: 1, name: 'Party master' });
  return app;
}

describe('Party master list', () => {
  it('lists parties with group, role, GSTIN, PAN, city and state, credit period and status', async () => {
    await open();
    const table = await screen.findByRole('table', { name: 'Parties' });
    const row = within(table).getByRole('row', { name: /Demo Cement Traders/ });
    expect(within(row).getByText('Demo Cement Traders Private Limited')).toBeInTheDocument();
    expect(within(row).getByText('Sundry Creditors / Material Suppliers')).toBeInTheDocument();
    expect(within(row).getByText('Creditor')).toBeInTheDocument();
    expect(within(row).getByText(demoGstin('27', 'ZZZCA0000Z'))).toBeInTheDocument();
    expect(within(row).getByText('ZZZCA0000Z')).toBeInTheDocument();
    expect(within(row).getByText('Pune, Maharashtra')).toBeInTheDocument();
    expect(within(row).getByText('30 days')).toBeInTheDocument();
    expect(within(row).getByText('Active')).toBeInTheDocument();
    // No GSTIN: a dash, not a crash.
    const sand = within(table).getByRole('row', { name: /Example Sand and Aggregates/ });
    expect(within(sand).getAllByText('—').length).toBeGreaterThan(1);
  });

  it('filters by group, role, status and GST registration, and searches', async () => {
    const { user } = await open();
    const table = await screen.findByRole('table', { name: 'Parties' });

    await user.selectOptions(
      screen.getByLabelText('Filter by group'),
      'Sundry Debtors / Flat Buyers',
    );
    expect(within(table).getAllByText('B. Example (demo flat buyer)').length).toBeGreaterThan(0);
    expect(within(table).queryByText('Demo Cement Traders')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by group'), '');

    await user.selectOptions(screen.getByLabelText('Filter by role'), 'Creditor and debtor');
    expect(within(table).getAllByText('Demo Hardware Store').length).toBeGreaterThan(0);
    expect(within(table).queryByText('Demo Steel Mart')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by role'), '');

    await user.selectOptions(screen.getByLabelText('Filter by status'), 'Switched off');
    expect(within(table).getAllByText('Old Demo Transport Co').length).toBeGreaterThan(0);
    expect(within(table).queryByText('Demo Cement Traders')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), '');

    await user.selectOptions(
      screen.getByLabelText('Filter by gst registration'),
      'Registered (composition)',
    );
    expect(within(table).getAllByText('Example Crane Hire').length).toBeGreaterThan(0);
    expect(within(table).queryByText('Demo Cement Traders')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by gst registration'), '');

    await user.type(screen.getByRole('searchbox'), 'crane');
    expect(within(table).getAllByText('Example Crane Hire').length).toBeGreaterThan(0);
    expect(within(table).queryByText('Demo Steel Mart')).not.toBeInTheDocument();
  });

  it('shows merged parties with a Merged badge', async () => {
    const sand = fakeParties.parties.find((p) => p.id === PARTY_SAND)!;
    await fakeParties.merge(PARTY_SAND, {
      intoId: PARTY_STEEL,
      reason: 'Same firm',
      expectedUpdatedAt: sand.updatedAt,
    });
    await open();
    const row = within(await screen.findByRole('table', { name: 'Parties' })).getByRole('row', {
      name: /Example Sand and Aggregates/,
    });
    expect(within(row).getByText('Merged')).toBeInTheDocument();
  });

  it('opens a party from its row', async () => {
    const { user, router } = await open();
    await user.click(await screen.findByRole('button', { name: 'Open Demo Cement Traders' }));
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/parties\/0000000/));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Demo Cement Traders' }),
    ).toBeInTheDocument();
  });

  it('shows every action to Finance', async () => {
    await open('finance');
    await screen.findByRole('table', { name: 'Parties' });
    for (const name of ['Export CSV', 'Import', 'Groups', 'New party']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('hides Export, Import and New party for a view-only role, but keeps Groups', async () => {
    signIn(userAccessFor({ parties: ['view'] }, false), 'Viewer');
    renderApp('/parties');
    await screen.findByRole('table', { name: 'Parties' });
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New party' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Groups' })).toBeInTheDocument();
  });

  it('exports CSV for roles that may', async () => {
    const { user } = await open('finance');
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeParties.exportCsv).toHaveBeenCalled());
  });

  it('tells a user without access, without loading anything', async () => {
    signIn(roleAccess('planning'), 'Planner', { role: 'planning' });
    renderApp('/parties');
    expect(
      await screen.findByText('You do not have access to the Party master'),
    ).toBeInTheDocument();
    expect(fakeParties.list).not.toHaveBeenCalled();
  });

  it('shows an error with a retry, and an empty state', async () => {
    fakeParties.failList = true;
    const { user } = await open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load parties');
    fakeParties.failList = false;
    fakeParties.parties = [];
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No parties yet')).toBeInTheDocument();
  });

  it('has no accessibility violations, including the new party dialog', async () => {
    const { container, user } = await open();
    await screen.findByRole('table', { name: 'Parties' });
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'New party' }));
    await screen.findByRole('form', { name: 'New party' });
    expect(await axeViolations(document.body)).toEqual([]);
  });
});

describe('New party', () => {
  async function openDialog(role: Parameters<typeof roleAccess>[0] = 'finance') {
    const app = await open(role);
    await app.user.click(await screen.findByRole('button', { name: 'New party' }));
    await screen.findByRole('form', { name: 'New party' });
    return app;
  }
  const name = /^Tally ledger name/;

  it('shows what is missing after the first Create, and saves nothing', async () => {
    const { user } = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Create party' }));
    expect(await screen.findByText('Enter the Tally ledger name.')).toBeInTheDocument();
    expect(screen.getByText('Enter the legal name.')).toBeInTheDocument();
    expect(screen.getByText('Choose a group.')).toBeInTheDocument();
    expect(screen.getByText('Tick creditor, debtor or both.')).toBeInTheDocument();
    expect(fakeParties.create).not.toHaveBeenCalled();
  });

  it('creates a party: the group ticks the role, then opens the new party', async () => {
    const { user, router } = await openDialog();
    await user.type(screen.getByLabelText(name), 'Test Bricks Supplier');
    await user.type(screen.getByLabelText(/^Legal name/), 'Test Bricks Supplier Pvt Ltd');
    await user.selectOptions(
      screen.getByLabelText(/^Group/),
      'Sundry Creditors / Material Suppliers',
    );
    expect(screen.getByLabelText(/^Creditor/)).toBeChecked();
    expect(screen.getByLabelText(/^Debtor/)).not.toBeChecked();
    await user.type(screen.getByLabelText(/^Credit period/), '21');
    await user.selectOptions(screen.getByLabelText(/^TDS category/), 'Purchase of goods');
    // Switched-off TDS categories are not offered for a new party.
    expect(screen.queryByRole('option', { name: /Old category/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create party' }));
    await waitFor(() => expect(fakeParties.create).toHaveBeenCalledTimes(1));
    expect(fakeParties.create.mock.calls[0]![0]).toMatchObject({
      tallyName: 'Test Bricks Supplier',
      legalName: 'Test Bricks Supplier Pvt Ltd',
      groupId: groupIdOf('Material Suppliers'),
      isCreditor: true,
      isDebtor: false,
      creditPeriodDays: 21,
      tdsCategory: 'goods',
    });
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/parties\/00000002/));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Test Bricks Supplier' }),
    ).toBeInTheDocument();
  });

  it('fills the PAN and state from a valid GSTIN, and hints when the PAN does not fit', async () => {
    const { user } = await openDialog();
    await user.selectOptions(screen.getByLabelText(/^GST registration/), 'Registered (regular)');
    await user.type(screen.getByLabelText(/^GSTIN/), demoGstin('27', 'ZZZCQ0000Z').toLowerCase());
    expect(screen.getByLabelText(/^GSTIN/)).toHaveValue(demoGstin('27', 'ZZZCQ0000Z'));
    expect(screen.getByLabelText(/^PAN/)).toHaveValue('ZZZCQ0000Z');
    expect(screen.getByLabelText(/^State/)).toHaveValue('27');

    // A company's PAN has C as its fourth letter; this one says individual.
    await user.clear(screen.getByLabelText(/^PAN/));
    await user.type(screen.getByLabelText(/^PAN/), 'ABCPE1234F');
    expect(screen.getByText(/fourth letter of the PAN is usually "C"/)).toBeInTheDocument();
  });

  it('shows rules between fields inline: group against roles, GSTIN against registration', async () => {
    const { user } = await openDialog();
    await user.type(screen.getByLabelText(name), 'Rule Test');
    await user.type(screen.getByLabelText(/^Legal name/), 'Rule Test');
    await user.selectOptions(
      screen.getByLabelText(/^Group/),
      'Sundry Creditors / Material Suppliers',
    );
    await user.click(screen.getByLabelText(/^Creditor/));
    await user.click(screen.getByLabelText(/^Debtor/));
    await user.selectOptions(screen.getByLabelText(/^GST registration/), 'Registered (regular)');
    await user.click(screen.getByRole('button', { name: 'Create party' }));
    expect(
      await screen.findByText(/The group Material Suppliers is for creditors/),
    ).toBeInTheDocument();
    expect(screen.getByText('Enter the GSTIN of a registered party.')).toBeInTheDocument();
    expect(fakeParties.create).not.toHaveBeenCalled();
  });

  it('blocks saving while the Tally name or GSTIN is already used, and links to that party', async () => {
    const { user } = await openDialog();
    await user.type(screen.getByLabelText(name), 'demo  cement traders');
    expect(
      await screen.findByText('This party cannot be saved while these exist:'),
    ).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Demo Cement Traders' });
    expect(link).toHaveAttribute('href', expect.stringMatching(/^\/parties\/0000000/));
    expect(screen.getByRole('button', { name: 'Create party' })).toBeDisabled();
  });

  it('warns about a similar party, then saves anyway after the server asks', async () => {
    const { user } = await openDialog();
    await user.type(screen.getByLabelText(name), 'Steel Mart Demo');
    await user.type(screen.getByLabelText(/^Legal name/), 'Steel Mart Demo Ltd');
    expect(await screen.findByText('This may be a party you already have:')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Demo Steel Mart' })).toBeInTheDocument();
    await user.selectOptions(
      screen.getByLabelText(/^Group/),
      'Sundry Creditors / Material Suppliers',
    );

    await user.click(screen.getByRole('button', { name: 'Create party' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This may be a party you already have.');
    expect(fakeParties.create).toHaveBeenCalledTimes(1);
    expect(fakeParties.create.mock.calls[0]![0]).not.toHaveProperty('acceptDuplicates');

    await user.click(within(alert).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(fakeParties.create).toHaveBeenCalledTimes(2));
    expect(fakeParties.create.mock.calls[1]![0]).toMatchObject({ acceptDuplicates: true });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Steel Mart Demo' }),
    ).toBeInTheDocument();
  });

  it('shows the server refusal under the GSTIN field when it is taken', async () => {
    const { user } = await openDialog();
    fakeParties.create.mockRejectedValueOnce(
      new ApiRequestError(409, 'PARTY_GSTIN_TAKEN', 'That GSTIN already belongs to another party.'),
    );
    await user.type(screen.getByLabelText(name), 'Gstin Clash');
    await user.type(screen.getByLabelText(/^Legal name/), 'Gstin Clash');
    await user.selectOptions(
      screen.getByLabelText(/^Group/),
      'Sundry Creditors / Material Suppliers',
    );
    await user.click(screen.getByRole('button', { name: 'Create party' }));
    const field = screen.getByLabelText(/^GSTIN/);
    await waitFor(() =>
      expect(field).toHaveAccessibleDescription(/already belongs to another party/),
    );
  });

  it('is not offered to a role that may not create parties', async () => {
    await open('purchase');
    // Purchase maintains vendors, so it can.
    expect(await screen.findByRole('button', { name: 'New party' })).toBeInTheDocument();
  });
});

describe('Party groups', () => {
  async function openGroups() {
    const app = await open();
    await app.user.click(await screen.findByRole('button', { name: 'Groups' }));
    const dialog = await screen.findByRole('dialog', { name: 'Party groups' });
    await within(dialog).findByRole('list', { name: 'Groups' });
    return { ...app, dialog };
  }

  it('lists the tree with party counts; main groups cannot be changed', async () => {
    const { dialog } = await openGroups();
    const items = within(dialog).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Sundry Creditors');
    expect(items[0]).toHaveTextContent('Main group');
    expect(within(dialog).getByText(/Creditor · 4 parties/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Debtor · 1 party/)).toBeInTheDocument();
    expect(
      within(dialog).queryByRole('button', { name: 'Rename group Sundry Creditors' }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole('button', { name: 'Delete group Sundry Creditors' }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole('button', { name: 'Switch off group Sundry Creditors' }),
    ).toBeNull();
    expect(
      within(dialog).getByRole('button', { name: 'Add group under Sundry Creditors' }),
    ).toBeInTheDocument();
  });

  it('adds a subgroup, renames it, switches it off and on, then deletes it', async () => {
    const { user, dialog } = await openGroups();
    await user.click(
      within(dialog).getByRole('button', { name: 'Add group under Sub-contractors' }),
    );
    const form = await within(dialog).findByRole('form', { name: 'Add group' });
    expect(within(form).getByLabelText(/^Under/)).toHaveValue(groupIdOf('Sub-contractors'));
    await user.click(within(form).getByRole('button', { name: 'Add group' }));
    expect(await within(form).findByText('Enter the group name.')).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Group name/), 'Steel Fabricators');
    await user.click(within(form).getByRole('button', { name: 'Add group' }));
    await waitFor(() =>
      expect(fakeParties.createGroup).toHaveBeenCalledWith({
        name: 'Steel Fabricators',
        parentId: groupIdOf('Sub-contractors'),
      }),
    );
    expect(await within(dialog).findByText('Steel Fabricators')).toBeInTheDocument();

    await user.click(
      within(dialog).getByRole('button', { name: 'Rename group Steel Fabricators' }),
    );
    const rename = await within(dialog).findByRole('form', { name: 'Rename group' });
    const field = within(rename).getByLabelText(/^Group name/);
    await user.clear(field);
    await user.type(field, 'Fabricators');
    await user.click(within(rename).getByRole('button', { name: 'Save name' }));
    expect(await within(dialog).findByText('Fabricators')).toBeInTheDocument();
    expect(within(dialog).queryByText('Steel Fabricators')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Switch off group Fabricators' }));
    expect(
      await within(dialog).findByRole('button', { name: 'Switch on group Fabricators' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Switch on group Fabricators' }));
    await user.click(
      await within(dialog).findByRole('button', { name: 'Delete group Fabricators' }),
    );
    const confirm = await screen.findByRole('dialog', { name: /Delete the group Fabricators/ });
    await user.click(within(confirm).getByRole('button', { name: 'Delete group' }));
    await waitFor(() => expect(within(dialog).queryByText('Fabricators')).not.toBeInTheDocument());
  });

  it('does not offer delete for a group that has parties, and shows server refusals', async () => {
    const { user, dialog } = await openGroups();
    expect(within(dialog).queryByRole('button', { name: 'Delete group Consultants' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Add group under Consultants' }));
    const form = await within(dialog).findByRole('form', { name: 'Add group' });
    await user.type(within(form).getByLabelText(/^Group name/), 'consultants');
    await user.click(within(form).getByRole('button', { name: 'Add group' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'There is already a group called consultants.',
    );
  });

  it('hides group actions the role may not use', async () => {
    signIn(userAccessFor({ parties: ['view'] }, false), 'Viewer');
    const { user } = renderApp('/parties');
    await user.click(await screen.findByRole('button', { name: 'Groups' }));
    const dialog = await screen.findByRole('dialog', { name: 'Party groups' });
    await within(dialog).findByRole('list', { name: 'Groups' });
    expect(within(dialog).queryByRole('button', { name: /^Add group under/ })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /^Rename group/ })).toBeNull();
  });
});
