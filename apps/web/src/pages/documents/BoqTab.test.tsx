import { type Paise, formatINR, fromPaiseString, userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { saveBlob } from '@/api/download';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeBoq } from '@/test/fake-documents';
import { P_ACTIVE } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

vi.mock('@/api/download', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  saveBlob: vi.fn(),
}));

type Access = Parameters<typeof signIn>[0];

async function open(access: Access = roleAccess('planning')) {
  signIn(access, 'Test User');
  const app = renderApp(`/projects/${P_ACTIVE}`);
  await app.user.click(await screen.findByRole('tab', { name: 'BOQ' }));
  await screen.findByRole('region', { name: 'BOQ revisions' });
  return app;
}

const csv = (lines: string[], name = 'boq.csv') =>
  new File([lines.join('\n')], name, { type: 'text/csv' });
const HEADER = 'Item no,Description,Unit,Quantity,Rate';

const revisions = () => within(screen.getByRole('region', { name: 'BOQ revisions' }));
const lines = () => within(screen.getByRole('region', { name: 'BOQ lines' }));
const approvedId = () => fakeBoq.boqs.find((b) => b.summary.projectId === P_ACTIVE)!.summary.id;

async function importDialog(app: Awaited<ReturnType<typeof open>>, file: File) {
  await app.user.click(screen.getByRole('button', { name: 'Import from Excel' }));
  const dialog = await screen.findByRole('dialog', { name: 'Import BOQ from Excel' });
  await app.user.upload(within(dialog).getByLabelText(/^BOQ file/), file);
  return dialog;
}

describe('Project page: BOQ tab', () => {
  it('shows the revisions and the lines of the latest one, headings bold and indented', async () => {
    await open();
    const row = revisions().getByRole('row', { name: /R0/ });
    expect(within(row).getByText('Current (approved)')).toBeInTheDocument();
    expect(within(row).getByText('Demo Director')).toBeInTheDocument();
    expect(await lines().findByText('Excavation in all soils up to 3 m depth')).toBeInTheDocument();
    const heading = lines().getByText('Earthwork');
    expect(heading).toHaveClass('font-semibold');
    expect(lines().getByText('Excavation in all soils up to 3 m depth')).not.toHaveClass(
      'font-semibold',
    );
    expect(lines().getByText('4200')).toBeInTheDocument();
    expect(lines().getByText('1850.5')).toBeInTheDocument();
    expect(lines().getByText('02.01')).toBeInTheDocument();
    expect(lines().queryByRole('columnheader', { name: 'Rate' })).not.toBeInTheDocument();
    // The plain view never asks for rates.
    expect(fakeBoq.get).toHaveBeenCalledWith(approvedId(), false);
  });

  it.each([
    ['planning', roleAccess('planning'), true],
    ['director', roleAccess('director'), true],
    ['site', roleAccess('site'), false],
  ])('the Show rates switch for %s', async (_name, access, visible) => {
    await open(access);
    await lines().findByText('Earthwork');
    if (visible) {
      expect(screen.getByRole('checkbox', { name: 'Show rates' })).toBeInTheDocument();
      expect(screen.getByText(/recorded in the audit log/)).toBeInTheDocument();
    } else {
      expect(screen.queryByRole('checkbox', { name: 'Show rates' })).not.toBeInTheDocument();
      expect(screen.queryByText(/recorded in the audit log/)).not.toBeInTheDocument();
    }
  });

  it('shows rates, amounts, heading subtotals and the grand total when asked', async () => {
    const { user } = await open();
    await lines().findByText('Earthwork');
    await user.click(screen.getByRole('checkbox', { name: 'Show rates' }));
    expect(await lines().findByRole('columnheader', { name: 'Rate' })).toBeInTheDocument();
    expect(lines().getByRole('columnheader', { name: 'Amount' })).toBeInTheDocument();
    expect(fakeBoq.get).toHaveBeenCalledWith(approvedId(), true);
    // 4200 x 310 + 1850.5 x 165 = 16,07,332.50 under the Earthwork heading.
    expect(lines().getByText('₹16,07,332.50')).toBeInTheDocument();
    expect(lines().getByText('₹310.00')).toBeInTheDocument();
    const detail = await fakeBoq.get(approvedId(), true);
    const grand = formatINR(fromPaiseString(detail.total!) as Paise);
    const total = lines().getByRole('row', { name: /Grand total/ });
    expect(total).toHaveTextContent(grand);
    // Switching it off goes back to the plain view.
    await user.click(screen.getByRole('checkbox', { name: 'Show rates' }));
    await waitFor(() =>
      expect(lines().queryByRole('columnheader', { name: 'Rate' })).not.toBeInTheDocument(),
    );
  });

  it('gives the site role no approve, delete or export actions', async () => {
    // Since Phase 29 Site holds documents create (phone photo uploads, A170), which also opens
    // BOQ import and revision; see OPEN_QUESTIONS Q15.
    await open(roleAccess('site'));
    await lines().findByText('Earthwork');
    for (const name of [/Approve/, /Delete draft/, /Export/]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('imports a CSV file: report first, then a new draft revision', async () => {
    const app = await open();
    const dialog = await importDialog(
      app,
      csv([HEADER, '9,Boundary wall', '9.1,Brick masonry (test),cum,12.5,6000', ',Total,,,']),
    );
    expect(await within(dialog).findByText(/boq\.csv: 3 lines checked\./)).toHaveTextContent(
      '1 item, 1 heading, 1 skipped, 0 errors',
    );
    expect(within(dialog).getByText('Total in the file:', { exact: false })).toHaveTextContent(
      '₹75,000.00',
    );
    const report = within(within(dialog).getByRole('region', { name: 'Import report' }));
    expect(
      within(report.getByRole('row', { name: /Brick masonry/ })).getByText('Item'),
    ).toBeInTheDocument();
    expect(
      within(report.getByRole('row', { name: /Boundary wall/ })).getByText('Heading'),
    ).toBeInTheDocument();
    expect(
      within(report.getByRole('row', { name: /Total/ })).getByText('Skipped'),
    ).toBeInTheDocument();
    expect(fakeBoq.importRows.mock.calls[0]![0]).toMatchObject({
      projectId: P_ACTIVE,
      dryRun: true,
      sourceFileName: 'boq.csv',
    });
    // Nothing saved yet.
    expect(fakeBoq.boqs.filter((b) => b.summary.projectId === P_ACTIVE)).toHaveLength(1);

    await app.user.click(within(dialog).getByRole('button', { name: 'Import 2 lines' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Import BOQ from Excel' }),
      ).not.toBeInTheDocument(),
    );
    expect(fakeBoq.importRows.mock.calls[1]![0]).toMatchObject({ dryRun: false });
    const r1 = await revisions().findByRole('row', { name: /R1/ });
    expect(within(r1).getByText('Draft')).toBeInTheDocument();
    // The new draft is the one shown.
    expect(await lines().findByText('Brick masonry (test)')).toBeInTheDocument();
  });

  it('blocks the import while any line has an error', async () => {
    const app = await open();
    const dialog = await importDialog(
      app,
      csv([HEADER, '9.1,Brick masonry,cum,12.5', '9.2,Plaster,,10', '9.3,Paint,sqm,abc']),
    );
    expect(await within(dialog).findByText(/2 errors/)).toBeInTheDocument();
    expect(within(dialog).getByText('Unit is missing.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Quantity "abc" is not a number/)).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Fix the errors in the file');
    expect(within(dialog).queryByRole('button', { name: /^Import \d/ })).not.toBeInTheDocument();
    expect(fakeBoq.importRows).toHaveBeenCalledTimes(1);
  });

  it('says what is missing when the header row is not there', async () => {
    const app = await open();
    const dialog = await importDialog(app, csv(['Name,Count', 'Wall,3']));
    expect(await within(dialog).findByText(/needs a "Description" column/)).toBeInTheDocument();
    expect(within(dialog).getByText(/needs a "Quantity" column/)).toBeInTheDocument();
    expect(fakeBoq.importRows).not.toHaveBeenCalled();
  });

  it('offers to replace the lines of an open draft', async () => {
    const draft = await fakeBoq.revise(approvedId());
    const app = await open();
    await app.user.click(screen.getByRole('button', { name: 'Import from Excel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import BOQ from Excel' });
    await app.user.upload(
      within(dialog).getByLabelText(/^BOQ file/),
      csv([HEADER, '1.1,Only line,cum,5']),
    );
    const replace = await within(dialog).findByRole('checkbox', {
      name: 'Replace the lines of draft R1',
    });
    expect(replace).toBeChecked();
    await waitFor(() => expect(fakeBoq.importRows).toHaveBeenCalledTimes(1));
    expect(fakeBoq.importRows.mock.calls[0]![0]).toMatchObject({
      boqId: draft.id,
      expectedUpdatedAt: draft.updatedAt,
    });
    await app.user.click(await within(dialog).findByRole('button', { name: 'Replace draft R1' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Import BOQ from Excel' }),
      ).not.toBeInTheDocument(),
    );
    expect(await lines().findByText('Only line')).toBeInTheDocument();
    expect(fakeBoq.boqs.filter((b) => b.summary.projectId === P_ACTIVE)).toHaveLength(2);
  });

  it('warns people who may not import rates, and offers the template', async () => {
    const app = await open(
      userAccessFor({ projects: ['view'], documents: ['view', 'create'] }, true),
    );
    await app.user.click(screen.getByRole('button', { name: 'Import from Excel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import BOQ from Excel' });
    expect(within(dialog).getByText(/must not have Rate or Amount columns/)).toBeInTheDocument();
    await app.user.click(within(dialog).getByRole('button', { name: 'Download template' }));
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'boq-import-template.csv');
    expect(screen.queryByRole('checkbox', { name: 'Show rates' })).not.toBeInTheDocument();
  });

  it('edits a line of a draft and keeps the new version stamp', async () => {
    const draft = await fakeBoq.revise(approvedId());
    const app = await open();
    await lines().findByText('Earthwork');
    await app.user.click(lines().getByRole('button', { name: 'Edit line 1.1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit line 1.1' });
    // Without Show rates the rate is not editable.
    expect(within(dialog).queryByLabelText(/^Rate/)).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Turn on Show rates/)).toBeInTheDocument();
    const quantity = within(dialog).getByLabelText(/^Quantity/);
    await app.user.clear(quantity);
    await app.user.type(quantity, '5000');
    await app.user.selectOptions(
      within(dialog).getByLabelText('Cost code'),
      '03.01 Foundation concrete',
    );
    await app.user.click(within(dialog).getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(fakeBoq.updateItem).toHaveBeenCalledTimes(1));
    expect(fakeBoq.updateItem.mock.calls[0]![2]).toMatchObject({
      quantity: '5000',
      expectedUpdatedAt: draft.updatedAt,
    });
    expect(fakeBoq.updateItem.mock.calls[0]![2]).not.toHaveProperty('rate');
    expect(await lines().findByText('5000')).toBeInTheDocument();
    expect(lines().getAllByText('03.01')).toHaveLength(2);
    // A second edit uses the stamp the first one returned, so it is not stale.
    await app.user.click(lines().getByRole('button', { name: 'Edit line 1.2' }));
    const second = await screen.findByRole('dialog', { name: 'Edit line 1.2' });
    await app.user.click(within(second).getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(fakeBoq.updateItem).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Someone else changed this BOQ/)).not.toBeInTheDocument();
  });

  it('changes a rate in rupees when rates are shown and the person may edit tender pricing', async () => {
    await fakeBoq.revise(approvedId());
    const app = await open();
    await lines().findByText('Earthwork');
    await app.user.click(screen.getByRole('checkbox', { name: 'Show rates' }));
    await lines().findByRole('columnheader', { name: 'Rate' });
    await app.user.click(lines().getByRole('button', { name: 'Edit line 1.1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit line 1.1' });
    const rate = within(dialog).getByLabelText(/^Rate/);
    expect(rate).toHaveValue('310.00');
    await app.user.clear(rate);
    await app.user.type(rate, '12.5x');
    await app.user.click(within(dialog).getByRole('button', { name: 'Save line' }));
    expect(
      await within(dialog).findByText('Enter the rate in rupees, like 1250.50.'),
    ).toBeInTheDocument();
    await app.user.clear(rate);
    await app.user.type(rate, '325.50');
    await app.user.click(within(dialog).getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(fakeBoq.updateItem).toHaveBeenCalledTimes(1));
    expect(fakeBoq.updateItem.mock.calls[0]![2]).toMatchObject({ rate: '32550' });
    expect(await lines().findByText('₹325.50')).toBeInTheDocument();
  });

  it('edits a heading level', async () => {
    await fakeBoq.revise(approvedId());
    const app = await open();
    await lines().findByText('Earthwork');
    await app.user.click(lines().getByRole('button', { name: 'Edit heading 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit heading' });
    expect(within(dialog).queryByLabelText(/^Quantity/)).not.toBeInTheDocument();
    await app.user.selectOptions(within(dialog).getByLabelText('Level'), '2');
    await app.user.click(within(dialog).getByRole('button', { name: 'Save line' }));
    await waitFor(() =>
      expect(fakeBoq.updateItem.mock.calls[0]![2]).toMatchObject({
        level: 2,
        description: 'Earthwork',
      }),
    );
  });

  it('shows the reload hint when the BOQ changed under the editor', async () => {
    const draft = await fakeBoq.revise(approvedId());
    const app = await open();
    await lines().findByText('Earthwork');
    await app.user.click(lines().getByRole('button', { name: 'Edit line 1.1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit line 1.1' });
    fakeBoq.touch(draft.id);
    await app.user.click(within(dialog).getByRole('button', { name: 'Save line' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /Someone else changed this BOQ/,
    );
  });

  it('does not offer line edits on an approved revision', async () => {
    const app = await open();
    await lines().findByText('Earthwork');
    expect(lines().queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
    // Even with a draft open, the approved one stays read-only.
    await fakeBoq.revise(approvedId());
    await app.queryClient.invalidateQueries({ queryKey: ['boqs'] });
    await app.user.click(await revisions().findByRole('button', { name: 'Show R0' }));
    await lines().findByText('Earthwork');
    expect(lines().queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it('approves a draft: it becomes current and the old one is superseded', async () => {
    await fakeBoq.revise(approvedId());
    const app = await open(roleAccess('director'));
    // The director may approve but not edit.
    expect(screen.queryByRole('button', { name: 'Edit line 1.1' })).not.toBeInTheDocument();
    await app.user.click(await screen.findByRole('button', { name: 'Approve R1' }));
    const confirm = await screen.findByRole('dialog', { name: 'Approve R1?' });
    expect(confirm).toHaveTextContent('becomes the current BOQ');
    expect(confirm).toHaveTextContent('superseded');
    await app.user.click(within(confirm).getByRole('button', { name: 'Approve R1' }));
    await waitFor(() =>
      expect(
        within(revisions().getByRole('row', { name: /R1/ })).getByText('Current (approved)'),
      ).toBeInTheDocument(),
    );
    expect(
      within(revisions().getByRole('row', { name: /R0/ })).getByText('Superseded'),
    ).toBeInTheDocument();
    expect(fakeBoq.approve).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Approve R1' })).not.toBeInTheDocument();
  });

  it('hides Approve from planning, who may edit but not approve', async () => {
    await fakeBoq.revise(approvedId());
    await open();
    await screen.findByRole('button', { name: 'Edit line 1.1' });
    expect(screen.queryByRole('button', { name: 'Approve R1' })).not.toBeInTheDocument();
  });

  it('starts a new revision from an approved one, only when no draft exists', async () => {
    const app = await open(
      userAccessFor({ projects: ['view'], documents: ['view', 'create', 'delete'] }, true),
    );
    await app.user.click(await screen.findByRole('button', { name: 'New revision from R0' }));
    const confirm = await screen.findByRole('dialog', { name: 'Start R1 from R0?' });
    await app.user.click(within(confirm).getByRole('button', { name: 'Start R1' }));
    expect(await revisions().findByRole('row', { name: /R1/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New revision from/ })).not.toBeInTheDocument();
    // The draft can be deleted by someone who may delete.
    await app.user.click(await screen.findByRole('button', { name: 'Delete draft R1' }));
    const del = await screen.findByRole('dialog', { name: 'Delete draft R1?' });
    await app.user.click(within(del).getByRole('button', { name: 'Delete draft' }));
    await waitFor(() =>
      expect(revisions().queryByRole('row', { name: /R1/ })).not.toBeInTheDocument(),
    );
    expect(await screen.findByRole('button', { name: 'New revision from R0' })).toBeInTheDocument();
  });

  it('exports CSV, with rates only for those who may export tender pricing', async () => {
    const app = await open();
    await app.user.click(await screen.findByRole('button', { name: 'Export CSV' }));
    expect(fakeBoq.exportCsv).toHaveBeenLastCalledWith(approvedId(), false);
    await app.user.click(screen.getByRole('button', { name: 'Export with rates' }));
    expect(fakeBoq.exportCsv).toHaveBeenLastCalledWith(approvedId(), true);
  });

  it('only lets Director-like access export without rates when tender pricing export is missing', async () => {
    await open(userAccessFor({ projects: ['view'], documents: ['view', 'export'] }, true));
    expect(await screen.findByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export with rates' })).not.toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    await fakeBoq.revise(approvedId());
    const app = await open();
    await app.user.click(screen.getByRole('checkbox', { name: 'Show rates' }));
    await lines().findByRole('columnheader', { name: 'Rate' });
    expect(await axeViolations(app.container)).toEqual([]);
    await app.user.click(lines().getByRole('button', { name: 'Edit line 1.1' }));
    await screen.findByRole('dialog', { name: 'Edit line 1.1' });
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
