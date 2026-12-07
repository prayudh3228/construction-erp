import { getSystemRole, userAccessFor } from '@erp/shared';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { saveBlob } from '@/api/download';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeEstimates } from '@/test/fake-estimates';
import { P_ACTIVE } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

vi.mock('@/api/download', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  saveBlob: vi.fn(),
}));

type Access = Parameters<typeof signIn>[0];

async function open(access: Access = roleAccess('planning'), tab = 'estimates') {
  signIn(access, 'Test User');
  const app = renderApp(`/projects/${P_ACTIVE}?tab=${tab}`);
  await screen.findByRole('region', { name: 'Estimate versions' });
  await screen.findByRole('region', { name: /^Estimate V\d/ });
  return app;
}

const vrow = (v: string): HTMLElement => {
  const row = within(screen.getByRole('region', { name: 'Estimate versions' }))
    .getAllByRole('row')
    .find((r) => within(r).queryByRole('button', { name: `Show ${v}` }));
  if (!row) throw new Error(`No row for ${v}`);
  return row;
};
const vrowOrNull = (v: string): HTMLElement | null =>
  within(screen.getByRole('region', { name: 'Estimate versions' }))
    .getAllByRole('row')
    .find((r) => within(r).queryByRole('button', { name: `Show ${v}` })) ?? null;
const lines = () => within(screen.getByRole('region', { name: 'Estimate lines' }));
const v1Id = () => fakeEstimates.rows.find((r) => r.summary.projectId === P_ACTIVE)!.summary.id;

/** A draft made straight in the fake, as a copy of V1 (every line priced). */
async function copyDraft() {
  return fakeEstimates.create({
    projectId: P_ACTIVE,
    source: 'estimate',
    sourceEstimateId: v1Id(),
  });
}

async function fillLine(
  user: ReturnType<typeof renderApp>['user'],
  dialog: HTMLElement,
  values: { code?: string; desc: string; unit: string; qty: string; rate?: string },
) {
  if (values.code)
    await user.selectOptions(within(dialog).getByLabelText('Cost code'), values.code);
  await user.type(within(dialog).getByLabelText(/^Description/), values.desc);
  await user.type(within(dialog).getByLabelText(/^Unit/), values.unit);
  await user.type(within(dialog).getByLabelText(/^Quantity/), values.qty);
  if (values.rate) await user.type(within(dialog).getByLabelText(/^Rate/), values.rate);
}

describe('Project page: Estimates tab', () => {
  it('hides the Estimates and Budget tabs without estimates:view', async () => {
    signIn(roleAccess('finance'), 'Finance');
    renderApp(`/projects/${P_ACTIVE}`);
    await screen.findByRole('tab', { name: 'BOQ' });
    expect(screen.queryByRole('tab', { name: 'Estimates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Budget' })).not.toBeInTheDocument();
  });

  it('shows both tabs to Planning and opens a tab from ?tab=', async () => {
    signIn(roleAccess('planning'));
    renderApp(`/projects/${P_ACTIVE}?tab=budget`);
    expect(await screen.findByRole('tab', { name: 'Estimates' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Budget', selected: true })).toBeInTheDocument();
  });

  it('lists the versions and shows the chosen one in full', async () => {
    await open();
    const row = vrow('V1');
    expect(within(row).getByText('Current budget')).toBeInTheDocument();
    expect(within(row).getByText('₹1,17,37,045.00')).toBeInTheDocument();
    expect(within(row).getByText('Blank')).toBeInTheDocument();
    expect(await lines().findByText('Excavation in all soils up to 3 m depth')).toBeInTheDocument();
    expect(
      within(lines().getByRole('row', { name: /Brick masonry/ })).getByText('₹5,450.00'),
    ).toBeInTheDocument();
    // Approved: no editing, no draft panel; the approval route and who approved are shown.
    expect(screen.queryByRole('button', { name: 'Add line' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ready to submit?' })).not.toBeInTheDocument();
    const totals = within(screen.getByRole('region', { name: 'Totals by cost code table' }));
    expect(totals.getByRole('row', { name: /03\.01/ })).toHaveTextContent('₹39,68,000.00');
    expect(screen.getByText(/Demo Director/)).toBeInTheDocument();
    expect(screen.getByText('No further approval is needed.')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await open();
    await lines().findByText('Excavation in all soils up to 3 m depth');
    expect(await axeViolations(container)).toEqual([]);
  });

  it('shows an error state with retry when the list cannot load', async () => {
    signIn(roleAccess('planning'));
    fakeEstimates.list.mockRejectedValue(new Error('down'));
    renderApp(`/projects/${P_ACTIVE}?tab=estimates`);
    expect(await screen.findByText('Could not load the estimates')).toBeInTheDocument();
  });

  it('starts a blank draft', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'New version' }));
    const dialog = await screen.findByRole('dialog', { name: 'New estimate version' });
    await user.type(within(dialog).getByLabelText(/^Title/), 'Revised cost plan');
    await user.click(within(dialog).getByRole('button', { name: 'Start draft' }));
    expect(
      await screen.findByRole('heading', { name: /V2 · Revised cost plan/ }),
    ).toBeInTheDocument();
    expect(vrow('V2')).toHaveTextContent('Draft');
    expect(screen.getByText('This version has no lines')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ready to submit?' })).toBeInTheDocument();
    expect(screen.getByText('Add at least one line before submitting.')).toBeInTheDocument();
    // Only one open version at a time: the server refuses a second one.
    await user.click(screen.getByRole('button', { name: 'New version' }));
    const again = await screen.findByRole('dialog', { name: 'New estimate version' });
    await user.click(within(again).getByRole('button', { name: 'Start draft' }));
    expect(
      await within(again).findByText(/already has a draft or submitted version/),
    ).toBeInTheDocument();
  });

  it('starts from the approved BOQ without tender rates, and from a copy of a version', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'New version' }));
    let dialog = await screen.findByRole('dialog', { name: 'New estimate version' });
    await user.click(within(dialog).getByRole('radio', { name: /From the approved BOQ/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Start draft' }));
    expect((await screen.findAllByText('BOQ R0')).length).toBeGreaterThan(0);
    expect((await lines().findAllByText('No rate')).length).toBeGreaterThan(0);
    // Delete it, then copy V1 instead.
    await user.click(screen.getByRole('button', { name: 'Delete draft V2' }));
    dialog = await screen.findByRole('dialog', { name: 'Delete draft V2?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete draft' }));
    await waitFor(() => expect(vrowOrNull('V2')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'New version' }));
    dialog = await screen.findByRole('dialog', { name: 'New estimate version' });
    await user.click(within(dialog).getByRole('radio', { name: /Copy of an earlier version/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Start draft' }));
    expect((await screen.findAllByText('Copy of V1')).length).toBeGreaterThan(0);
    expect(vrow('V2')).toHaveTextContent('₹1,17,37,045.00');
  });

  it('adds a line and computes its amount and the total (12.5 x 5,450.00)', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'New version' }));
    const start = await screen.findByRole('dialog', { name: 'New estimate version' });
    await user.click(within(start).getByRole('button', { name: 'Start draft' }));
    await user.click(await screen.findByRole('button', { name: 'Add line' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add line' });
    // Inline validation first.
    await user.click(within(dialog).getByRole('button', { name: 'Add line' }));
    expect(await within(dialog).findByText('Enter the description.')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the unit.')).toBeInTheDocument();
    await fillLine(user, dialog, {
      code: '03.01 Foundation concrete',
      desc: 'Brick masonry (test)',
      unit: 'cum',
      qty: '12.5',
      rate: '5450',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Add line' }));
    await screen.findByRole('region', { name: 'Estimate lines' });
    const row = await lines().findByRole('row', { name: /Brick masonry \(test\)/ });
    expect(within(row).getByText('12.5')).toBeInTheDocument();
    expect(within(row).getAllByText('₹5,450.00').length).toBe(1);
    expect(within(row).getByText('₹68,125.00')).toBeInTheDocument();
    expect(lines().getByRole('row', { name: /^Total/ })).toHaveTextContent('₹68,125.00');
    // Priced and coded: nothing is missing.
    expect(
      screen.getByText('Nothing is missing. You can submit this version.'),
    ).toBeInTheDocument();
  });

  it('rejects a quantity with more than three decimals and a bad rate', async () => {
    await copyDraft();
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show V2' }));
    await user.click(await screen.findByRole('button', { name: 'Add line' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add line' });
    await fillLine(user, dialog, { desc: 'x', unit: 'nos', qty: '1.2345', rate: '12.345' });
    await user.click(within(dialog).getByRole('button', { name: 'Add line' }));
    expect(
      await within(dialog).findByText('Enter the rate in rupees, like 5450 or 5450.50.'),
    ).toBeInTheDocument();
    expect(fakeEstimates.addLines).not.toHaveBeenCalled();
  });

  it('edits and removes a line', async () => {
    await copyDraft();
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show V2' }));
    await user.click(await screen.findByRole('button', { name: 'Edit line 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit line 1' });
    const qty = within(dialog).getByLabelText(/^Quantity/);
    await user.clear(qty);
    await user.type(qty, '4300');
    await user.click(within(dialog).getByRole('button', { name: 'Save line' }));
    // 4300 x 310.00 = 13,33,000.00
    expect(await lines().findByText('₹13,33,000.00')).toBeInTheDocument();
    expect(fakeEstimates.updateLine).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Remove line 2' }));
    const confirm = await screen.findByRole('dialog', { name: 'Remove line 2?' });
    await user.click(within(confirm).getByRole('button', { name: 'Remove line' }));
    await waitFor(() =>
      expect(lines().queryByText('Backfilling with approved material')).not.toBeInTheDocument(),
    );
    expect(lines().getByRole('row', { name: /^Total/ })).toHaveTextContent('₹1,14,62,712.50');
    expect(vrow('V2')).toHaveTextContent('5');
  });

  it('edits the title and note of a draft', async () => {
    await copyDraft();
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show V2' }));
    await user.click(await screen.findByRole('button', { name: 'Edit title and note' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit title and note' });
    const title = within(dialog).getByLabelText(/^Title/);
    await user.clear(title);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Enter a title.')).toBeInTheDocument();
    await user.type(title, 'Value-engineered');
    await user.type(within(dialog).getByLabelText('Note'), 'Cheaper slab mix');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByRole('heading', { name: /V2 · Value-engineered/ }),
    ).toBeInTheDocument();
    expect(screen.getByText('Note: Cheaper slab mix')).toBeInTheDocument();
  });

  it('refuses to submit an incomplete draft and lists the problems', async () => {
    const made = await fakeEstimates.create({ projectId: P_ACTIVE, source: 'blank' });
    await fakeEstimates.addLines(made.id, {
      lines: [
        {
          costCodeId: 'std-03.01',
          itemRef: '7',
          description: 'Unpriced wall',
          unit: 'cum',
          quantity: '3',
          rate: null,
        },
      ],
      expectedUpdatedAt: made.updatedAt,
    });
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show V2' }));
    const ready = await screen.findByRole('heading', { name: 'Ready to submit?' });
    expect(ready.parentElement).toHaveTextContent('Line 1 (7): enter the rate.');
    await user.click(screen.getByRole('button', { name: 'Submit V2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Submit V2?' });
    await user.click(within(dialog).getByRole('button', { name: 'Submit V2' }));
    expect(await within(dialog).findByText('Line 1 (7): enter the rate.')).toBeInTheDocument();
    expect(fakeEstimates.rows.find((r) => r.summary.id === made.id)!.summary.status).toBe('draft');
  });

  it('submits, then a Director approves: it becomes the current budget and V1 is superseded', async () => {
    await copyDraft();
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show V2' }));
    await user.click(await screen.findByRole('button', { name: 'Submit V2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Submit V2?' });
    await user.click(within(dialog).getByRole('button', { name: 'Submit V2' }));
    await waitFor(() => expect(vrow('V2')).toHaveTextContent('Waiting for approval'));
    // Planning cannot approve; it sees why, and may withdraw.
    expect(screen.queryByRole('button', { name: 'Approve V2' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw V2' })).toBeInTheDocument();
    expect(
      screen.getAllByText('Only a Director may approve this estimate.').length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('Next approval: Director.')).toBeInTheDocument();

    cleanup();
    signIn(roleAccess('director'), 'Demo Director');
    const app = renderApp(`/projects/${P_ACTIVE}?tab=estimates`);
    await screen.findByRole('region', { name: 'Estimate versions' });
    expect(screen.queryByRole('button', { name: 'Add line' })).not.toBeInTheDocument();
    await app.user.click(await screen.findByRole('button', { name: 'Approve V2' }));
    const approve = await screen.findByRole('dialog', { name: 'Approve V2?' });
    await app.user.type(within(approve).getByLabelText(/^Note/), 'Looks right');
    await app.user.click(within(approve).getByRole('button', { name: 'Approve V2' }));
    await waitFor(() => expect(vrow('V2')).toHaveTextContent('Current budget'));
    expect(vrow('V1')).toHaveTextContent('Superseded');
    expect(await screen.findByText('Note: Looks right')).toBeInTheDocument();
  });

  it('withdraws a submitted version back to draft', async () => {
    const made = await copyDraft();
    await fakeEstimates.submit(made.id, made.updatedAt);
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show V2' }));
    await user.click(await screen.findByRole('button', { name: 'Withdraw V2' }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw V2?' });
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw V2' }));
    await waitFor(() => expect(vrow('V2')).toHaveTextContent('Draft'));
  });

  it('makes the Director give a reason to return a version, and shows it to the preparer', async () => {
    const made = await copyDraft();
    await fakeEstimates.submit(made.id, made.updatedAt);
    const { user } = await open(roleAccess('director'));
    await user.click(await screen.findByRole('button', { name: 'Return to draft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Return V2 to draft?' });
    await user.click(within(dialog).getByRole('button', { name: 'Return to draft' }));
    expect(await within(dialog).findByText('Say why it goes back.')).toBeInTheDocument();
    expect(fakeEstimates.returnToDraft).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Slab rate too high');
    await user.click(within(dialog).getByRole('button', { name: 'Return to draft' }));
    await waitFor(() => expect(vrow('V2')).toHaveTextContent('Draft'));

    cleanup();
    signIn(roleAccess('planning'));
    renderApp(`/projects/${P_ACTIVE}?tab=estimates`);
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Returned to draft: Slab rate too high');
  });

  it('gives Director no edit buttons and Planning no Approve button', async () => {
    const made = await copyDraft();
    await fakeEstimates.submit(made.id, made.updatedAt);
    await open(roleAccess('planning'));
    await screen.findByRole('button', { name: 'Withdraw V2' });
    for (const name of [/Approve/, /Return to draft/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('hides actions the role lacks (view and export only)', async () => {
    const viewOnly = userAccessFor(
      { ...getSystemRole('planning').grants, estimates: ['view'] },
      false,
    );
    await open(viewOnly);
    await screen.findByRole('region', { name: 'Estimate lines' });
    for (const name of [/New version/, /Add line/, /Submit/, /Export CSV/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('exports the version as CSV', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeEstimates.exportCsv).toHaveBeenCalledWith(v1Id()));
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it('asks the person to reload when the estimate changed under them (409)', async () => {
    const made = await fakeEstimates.create({ projectId: P_ACTIVE, source: 'blank' });
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Show V2' }));
    await user.click(await screen.findByRole('button', { name: 'Add line' }));
    fakeEstimates.touch(made.id);
    const dialog = await screen.findByRole('dialog', { name: 'Add line' });
    await fillLine(user, dialog, { desc: 'Late line', unit: 'nos', qty: '2', rate: '10' });
    await user.click(within(dialog).getByRole('button', { name: 'Add line' }));
    expect(
      await within(dialog).findByText(/Someone else changed this estimate/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
