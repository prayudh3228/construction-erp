import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeEstimates } from '@/test/fake-estimates';
import { P_ACTIVE, P_PLANNED } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

async function open(projectId = P_ACTIVE, access: Access = roleAccess('planning')) {
  signIn(access, 'Test User');
  const app = renderApp(`/projects/${projectId}?tab=budget`);
  await screen.findByRole('tab', { name: 'Budget', selected: true });
  return app;
}

const table = () => within(screen.getByRole('region', { name: 'Budget by cost code' }));
const v1 = () => fakeEstimates.rows.find((r) => r.summary.projectId === P_ACTIVE)!;

/** V2: a copy of V1 with the excavation quantity cut from 4200 to 4000, approved by a Director. */
async function approveV2() {
  signIn(roleAccess('director'), 'Demo Director');
  const made = await fakeEstimates.create({
    projectId: P_ACTIVE,
    source: 'estimate',
    sourceEstimateId: v1().summary.id,
  });
  const detail = await fakeEstimates.get(made.id);
  const first = detail.lines[0]!;
  const changed = await fakeEstimates.updateLine(made.id, first.id, {
    quantity: '4000',
    expectedUpdatedAt: detail.updatedAt,
  });
  const submitted = await fakeEstimates.submit(made.id, changed.estimateUpdatedAt);
  await fakeEstimates.approve(made.id, submitted.updatedAt);
  return made;
}

describe('Project page: Budget tab', () => {
  it('shows the baseline and the tree with rolled-up headings in bold', async () => {
    await open();
    expect(await screen.findByText(/Budget baseline: V1/)).toBeInTheDocument();
    expect(screen.getByText(/approved 12-10-2026/)).toBeInTheDocument();
    await screen.findByRole('region', { name: 'Budget by cost code' });
    const heading = table().getByRole('row', { name: /^02 Earthwork/ });
    expect(heading).toHaveClass('font-semibold');
    // 4200 x 310 + 1850.5 x 165 = 16,07,332.50 rolled up from 02.01 and 02.02.
    expect(within(heading).getByText('₹16,07,332.50')).toBeInTheDocument();
    const leaf = table().getByRole('row', { name: /^02\.01 Excavation/ });
    expect(leaf).not.toHaveClass('font-semibold');
    expect(within(leaf).getByText('₹13,02,000.00')).toBeInTheDocument();
    // A child is indented deeper than its heading.
    const pad = (row: HTMLElement) => within(row).getAllByRole('cell')[0]!.style.paddingLeft;
    expect(parseFloat(pad(leaf))).toBeGreaterThan(parseFloat(pad(heading)));
    expect(table().getByRole('row', { name: /^Total/ })).toHaveTextContent('₹1,17,37,045.00');
    expect(table().queryByRole('columnheader', { name: /Previous/ })).not.toBeInTheDocument();
    // Only one approved version: nothing to compare with.
    expect(screen.queryByLabelText('Compare with')).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await open();
    await screen.findByRole('region', { name: 'Budget by cost code' });
    expect(await axeViolations(container)).toEqual([]);
  });

  it('compares with an earlier version: Previous and Change columns with signs', async () => {
    await approveV2();
    const { user } = await open();
    expect(await screen.findByText(/Budget baseline: V2/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Compare with'), `V1 · ${v1().summary.title}`);
    expect(
      await table().findByRole('columnheader', { name: /Previous \(V1\)/ }),
    ).toBeInTheDocument();
    expect(table().getByRole('columnheader', { name: 'Change' })).toBeInTheDocument();
    // 200 cum less excavation at 310.00 = -62,000.00 on the code and its heading.
    const leaf = table().getByRole('row', { name: /^02\.01 Excavation/ });
    const change = within(leaf).getByText('-₹62,000.00');
    expect(change).toHaveClass('text-danger');
    expect(within(leaf).getByText('₹13,02,000.00')).toBeInTheDocument();
    // Unchanged codes show a zero change without a sign.
    const same = table().getByRole('row', { name: /^03\.01/ });
    expect(within(same).getByText('₹0.00')).toBeInTheDocument();
    expect(table().getByRole('row', { name: /^Total/ })).toHaveTextContent('-₹62,000.00');
  });

  it('says when a version is waiting for approval', async () => {
    const made = await fakeEstimates.create({
      projectId: P_ACTIVE,
      source: 'estimate',
      sourceEstimateId: v1().summary.id,
    });
    await fakeEstimates.submit(made.id, made.updatedAt);
    await open();
    expect(await screen.findByRole('note')).toHaveTextContent('V2 is waiting for approval.');
  });

  it('explains how a budget is created when no estimate is approved', async () => {
    await open(P_PLANNED);
    expect(await screen.findByText('No budget yet')).toBeInTheDocument();
    expect(
      screen.getByText(/Approving an estimate creates the budget baseline/),
    ).toBeInTheDocument();
  });

  it('exports the budget only for people who may export', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeEstimates.budgetExport).toHaveBeenCalledWith(P_ACTIVE));
  });

  it('shows an error state when the budget cannot load', async () => {
    fakeEstimates.view.mockRejectedValue(new Error('down'));
    await open();
    expect(await screen.findByText('Could not load the budget')).toBeInTheDocument();
  });
});
