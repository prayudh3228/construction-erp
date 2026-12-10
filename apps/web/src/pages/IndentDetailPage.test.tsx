import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeIndents, showMasterProjects } from '@/test/fake-indents';
import { P_ACTIVE } from '@/test/fake-project-master';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];
type User = ReturnType<typeof renderApp>['user'];

const idOf = (purpose: RegExp) =>
  fakeIndents.rows.find((r) => purpose.test(r.summary.purpose ?? ''))!.summary.id;

async function openIndent(purpose: RegExp, access: Access = roleAccess('planning')) {
  showMasterProjects();
  signIn(access, 'Test User');
  const app = renderApp(`/indents/${idOf(purpose)}`);
  await screen.findByRole('region', { name: 'Indent lines' });
  return app;
}

/** A site user starts an indent through the real form and lands on its page. */
async function startIndent(user: User) {
  await user.click(await screen.findByRole('button', { name: 'New indent' }));
  const dialog = await screen.findByRole('dialog', { name: 'New indent' });
  await user.selectOptions(within(dialog).getByLabelText(/^Project/), P_ACTIVE);
  await user.type(within(dialog).getByLabelText('Purpose'), 'Plaster for block A1');
  await user.click(within(dialog).getByRole('button', { name: 'Start indent' }));
  await screen.findByRole('heading', { level: 1, name: 'Draft indent' });
}

async function addLine(
  user: User,
  v: { code: string; material: string; unit: string; qty: string; rate: string },
) {
  await user.click(await screen.findByRole('button', { name: 'Add line' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add line' });
  await user.selectOptions(await within(dialog).findByLabelText('Cost code'), v.code);
  await user.type(within(dialog).getByLabelText(/^Material/), v.material);
  // A material from the list fills its unit; type over it.
  await user.clear(within(dialog).getByLabelText(/^Unit/));
  await user.type(within(dialog).getByLabelText(/^Unit/), v.unit);
  await user.type(within(dialog).getByLabelText(/^Quantity/), v.qty);
  await user.type(within(dialog).getByLabelText(/^Estimated rate/), v.rate);
  await user.click(within(dialog).getByRole('button', { name: 'Add line' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

const lines = () => within(screen.getByRole('region', { name: 'Indent lines' }));

describe('Indent page: site engineer raises an indent', () => {
  it('adds a line and shows the total in rupees with lakh grouping', async () => {
    showMasterProjects();
    signIn(roleAccess('site'), 'Site User');
    const { user } = renderApp('/indents');
    await startIndent(user);
    expect(screen.getByText('This indent has no lines')).toBeInTheDocument();
    await addLine(user, {
      code: 'std-03.02',
      material: 'Ready-mix concrete M25',
      unit: 'cum',
      qty: '70',
      rate: '5600',
    });
    const row = await lines().findByRole('row', { name: /Ready-mix concrete M25/ });
    expect(within(row).getByText('₹5,600.00')).toBeInTheDocument();
    expect(within(row).getAllByText('₹3,92,000.00')).toHaveLength(1);
    // The footer total too.
    expect(lines().getAllByText('₹3,92,000.00')).toHaveLength(2);
    expect(screen.getByText('Nothing is missing. You can submit this indent.')).toBeInTheDocument();
  });

  it('suggests materials from the list and fills the unit of the one picked', async () => {
    showMasterProjects();
    signIn(roleAccess('site'), 'Site User');
    const { user } = renderApp('/indents');
    await startIndent(user);
    await user.click(await screen.findByRole('button', { name: 'Add line' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add line' });
    const list = await within(dialog).findByTestId('material-list');
    await waitFor(() => expect(list.querySelector('option[value="River sand"]')).not.toBeNull());
    const material = within(dialog).getByLabelText(/^Material/);
    await user.type(material, 'river sand');
    expect(within(dialog).getByLabelText(/^Unit/)).toHaveValue('cum');
    expect(within(dialog).getByText('From the material list (Aggregates).')).toBeInTheDocument();
    // Something not on the list keeps whatever unit is typed.
    await user.clear(material);
    await user.type(material, 'Scaffolding clamps');
    await user.clear(within(dialog).getByLabelText(/^Unit/));
    await user.type(within(dialog).getByLabelText(/^Unit/), 'nos');
    expect(within(dialog).getByLabelText(/^Unit/)).toHaveValue('nos');
    expect(
      within(dialog).getByText(
        'Pick from the material list, or type a material that is not on it.',
      ),
    ).toBeInTheDocument();
  });

  it('edits and removes a line, and edits the details of the draft', async () => {
    showMasterProjects();
    signIn(roleAccess('site'), 'Site User');
    const { user } = renderApp('/indents');
    await startIndent(user);
    await addLine(user, {
      code: 'std-03.02',
      material: 'Cover blocks',
      unit: 'nos',
      qty: '100',
      rate: '5',
    });
    await user.click(await screen.findByRole('button', { name: 'Edit line 1' }));
    const edit = await screen.findByRole('dialog', { name: 'Edit line 1' });
    const qty = within(edit).getByLabelText(/^Quantity/);
    await user.clear(qty);
    await user.type(qty, '250.5');
    await user.click(within(edit).getByRole('button', { name: 'Save line' }));
    expect((await lines().findAllByText('₹1,252.50')).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const details = await screen.findByRole('dialog', { name: 'Edit indent details' });
    await user.selectOptions(within(details).getByLabelText('Priority'), 'urgent');
    await user.click(within(details).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Indent saved.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText('Urgent').length).toBeGreaterThan(0));

    await user.click(screen.getByRole('button', { name: 'Remove line 1' }));
    await user.click(await screen.findByRole('button', { name: 'Remove line' }));
    expect(await screen.findByText('This indent has no lines')).toBeInTheDocument();
  });

  it('asks for a reason when the indent is over budget, then submits and numbers it', async () => {
    showMasterProjects();
    signIn(roleAccess('site'), 'Site User');
    const { user } = renderApp('/indents');
    await startIndent(user);
    // 03.01 has no budget in the fake estimate.
    await addLine(user, {
      code: 'std-03.01',
      material: 'Foundation concrete M20',
      unit: 'cum',
      qty: '10',
      rate: '5000',
    });
    // Site has no estimates view: only this indent's amount and the result are shown.
    const budget = await screen.findByRole('region', { name: 'Budget check table' });
    expect(within(budget).getByText('No budget')).toBeInTheDocument();
    expect(within(budget).queryByRole('columnheader', { name: 'Budget' })).not.toBeInTheDocument();
    expect(within(budget).getByRole('columnheader', { name: 'This indent' })).toBeInTheDocument();
    expect(screen.getByText(/Budget amounts need access to estimates/)).toBeInTheDocument();
    expect(
      screen.getByText(/goes to the last level of the indent approval limits/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Submit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Submit this indent?' });
    expect(within(dialog).getByText(/This indent is over budget/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Submit indent' }));
    expect(
      await within(dialog).findByText('Say why this indent is over budget.'),
    ).toBeInTheDocument();
    expect(fakeIndents.submit).not.toHaveBeenCalled();
    await user.type(
      within(dialog).getByLabelText(/^Reason for going over budget/),
      'Not in the estimate',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Submit indent' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'IND/PRJ-001/2026-27/0006' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Waiting for approval').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Goes to the top approver because it is over budget.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Not in the estimate/)).toBeInTheDocument();
    expect(fakeIndents.submit).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      'Not in the estimate',
    );
    // Back to draft by withdrawing keeps the number.
    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    await user.click(await screen.findByRole('button', { name: 'Withdraw indent' }));
    expect(await screen.findByRole('button', { name: 'Submit' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'IND/PRJ-001/2026-27/0006' }),
    ).toBeInTheDocument();
  });

  it('cannot submit over budget when the rule is "block"', async () => {
    fakeIndents.settings = { ...fakeIndents.settings, indentOverBudget: 'block' };
    const { user } = await openIndent(/Podium waterproofing/, roleAccess('purchase'));
    // Withdraw the submitted podium indent to a draft first (purchase may change others' indents).
    await user.click(await screen.findByRole('button', { name: 'Withdraw' }));
    await user.click(await screen.findByRole('button', { name: 'Withdraw indent' }));
    await user.click(await screen.findByRole('button', { name: 'Submit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Submit this indent?' });
    expect(
      within(dialog).getByText(/cannot be submitted until the budget allows it/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Submit indent' })).toBeDisabled();
  });

  it('lists what stops a draft from being submitted', async () => {
    await openIndent(/Excavation tools/, roleAccess('purchase'));
    expect(await screen.findByText('Fix these before submitting:')).toBeInTheDocument();
    expect(screen.getByText('Line 2: enter the estimated rate.')).toBeInTheDocument();
  });
});

describe('Indent page: approvers', () => {
  it('lets an approver approve with a note', async () => {
    const { user } = await openIndent(/Reinforcement for columns/);
    expect(screen.getByText('Step 1: Planning or Director')).toBeInTheDocument();
    expect(screen.getByText('Next approval: Planning or Director.')).toBeInTheDocument();
    // Planning has estimates access, so the budget amounts show.
    const budget = screen.getByRole('region', { name: 'Budget check table' });
    expect(within(budget).getByText('₹6,00,000.00')).toBeInTheDocument();
    expect(within(budget).getByText('Within budget')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add line' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: /^Approve/ });
    await user.type(within(dialog).getByLabelText(/^Note/), 'Go ahead');
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Approval recorded.')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText('No further approval is needed.')).toBeInTheDocument(),
    );
    expect(screen.getByText('Note: Go ahead')).toBeInTheDocument();
    expect(screen.getAllByText('Approved').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('returns an indent to draft with a reason, which the callout then shows', async () => {
    const { user } = await openIndent(/Reinforcement for columns/);
    await user.click(screen.getByRole('button', { name: 'Return to draft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Return to draft?' });
    await user.click(within(dialog).getByRole('button', { name: 'Return to draft' }));
    expect(await within(dialog).findByText('Give the reason.')).toBeInTheDocument();
    expect(fakeIndents.returnToDraft).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Split by level');
    await user.click(within(dialog).getByRole('button', { name: 'Return to draft' }));
    expect(await screen.findByText('Indent returned to draft.')).toBeInTheDocument();
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Returned to draft: Split by level');
    // Its number is kept.
    expect(
      screen.getByRole('heading', { level: 1, name: 'IND/PRJ-001/2026-27/0004' }),
    ).toBeInTheDocument();
  });

  it('rejects an indent with a reason', async () => {
    const { user } = await openIndent(/Reinforcement for columns/);
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject this indent?' });
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Not needed');
    await user.click(within(dialog).getByRole('button', { name: 'Reject indent' }));
    expect(await screen.findByText('Indent rejected.')).toBeInTheDocument();
    expect(await screen.findByRole('note')).toHaveTextContent('Rejected: Not needed');
  });

  it('keeps an over-budget indent for the top approver', async () => {
    await openIndent(/Podium waterproofing/);
    expect(
      screen.getByText('Goes to the top approver because it is over budget.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Reason given for going over budget: Client asked/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(
      screen.getByText(/only the top approver \(Director\) may approve it/),
    ).toBeInTheDocument();
  });

  it('lets the top approver approve an over-budget indent', async () => {
    showMasterProjects();
    signIn({ all: true }, 'Director');
    renderApp(`/indents/${idOf(/Podium waterproofing/)}`);
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('shows how much of each line purchase orders have ordered, on an approved indent', async () => {
    await openIndent(/Slab casting/);
    const plywood = await lines().findByRole('row', { name: /Plywood for shuttering/ });
    expect(lines().getByRole('columnheader', { name: 'Ordered' })).toBeInTheDocument();
    // 40 of the 60 sheets are on the Hardware Store order.
    expect(within(plywood).getByText('40')).toBeInTheDocument();
    expect(within(plywood).getByText('60')).toBeInTheDocument();
  });

  it('has no Ordered column on an indent still waiting for approval', async () => {
    await openIndent(/Reinforcement for columns/);
    await lines().findByRole('row', { name: /TMT bars Fe550D, 16 mm/ });
    expect(lines().queryByRole('columnheader', { name: 'Ordered' })).not.toBeInTheDocument();
  });

  it('shows the budget check as it stood for an approved indent', async () => {
    await openIndent(/Slab casting/);
    expect(
      await screen.findByText(/As it stood when the indent was submitted/),
    ).toBeInTheDocument();
    expect(screen.getByText('Demo Planning')).toBeInTheDocument();
  });
});

describe('Indent page: other states', () => {
  it('cancels an approved indent with a reason, for people who may change it', async () => {
    const { user } = await openIndent(/Slab casting/, roleAccess('purchase'));
    await user.click(await screen.findByRole('button', { name: 'Cancel indent' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this indent?' });
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Pour postponed');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel indent' }));
    expect(await screen.findByText('Indent cancelled.')).toBeInTheDocument();
    expect(await screen.findByRole('note')).toHaveTextContent('Cancelled: Pour postponed');
  });

  it('deletes a draft that was never submitted and returns to the list', async () => {
    const { user, router } = await openIndent(/Excavation tools/, roleAccess('purchase'));
    await user.click(await screen.findByRole('button', { name: 'Delete draft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this draft?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete draft' }));
    await waitFor(() => expect(currentUrl(router)).toBe('/indents'));
    expect(fakeIndents.rows.some((r) => /Excavation tools/.test(r.summary.purpose ?? ''))).toBe(
      false,
    );
  });

  it('shows the returned reason on a numbered draft that was returned', async () => {
    await openIndent(/Block masonry/, roleAccess('purchase'));
    expect(await screen.findByRole('note')).toHaveTextContent(
      'Returned to draft: Split by level, and use 150 mm blocks for the external walls.',
    );
    expect(screen.getByRole('button', { name: 'Cancel indent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete draft' })).not.toBeInTheDocument();
  });

  it('shows the API message and reloads after a stale write', async () => {
    const { user } = await openIndent(/Excavation tools/, roleAccess('purchase'));
    fakeIndents.touch(idOf(/Excavation tools/));
    await user.click(await screen.findByRole('button', { name: 'Remove line 1' }));
    await user.click(await screen.findByRole('button', { name: 'Remove line' }));
    expect(
      await screen.findByText('This indent was changed by someone else after you opened it.'),
    ).toBeInTheDocument();
  });

  it('shows not found, no access and error states', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    renderApp('/indents/nope');
    expect(await screen.findByText('Indent not found')).toBeInTheDocument();
  });

  it('shows an error state when the indent cannot load', async () => {
    showMasterProjects();
    signIn(roleAccess('purchase'));
    fakeIndents.get.mockRejectedValue(new Error('down'));
    renderApp(`/indents/${idOf(/Slab casting/)}`);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await openIndent(/Reinforcement for columns/);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('has no axe violations on a draft with its dialog open', async () => {
    const { user } = await openIndent(/Excavation tools/, roleAccess('purchase'));
    await user.click(await screen.findByRole('button', { name: 'Add line' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add line' });
    expect(await axeViolations(dialog)).toEqual([]);
  });
});
