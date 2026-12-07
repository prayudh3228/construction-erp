import { PARTY_IMPORT_MAX_ROWS } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { saveBlob } from '@/api/download';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeParties } from '@/test/fake-parties';
import { renderApp } from '@/test/render-app';

vi.mock('@/api/download', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  saveBlob: vi.fn(),
}));

const HEADER = 'Tally ledger name,Legal name,Group';
const FRESH = 'ZZ Import Fresh,ZZ Import Fresh Ltd,Sundry Creditors';
const BAD_GROUP = 'ZZ Import Bad,ZZ Import Bad Ltd,No Such Group';
// Same legal name as an existing party: a possible duplicate, not an error.
const DUPLICATE = 'ZZ Steel Again,Demo Steel Mart Limited,Sundry Creditors';

const csv = (lines: string[], name = 'parties.csv') =>
  new File([lines.join('\n')], name, { type: 'text/csv' });

async function openImport() {
  signIn(roleAccess('finance'), 'Test User', { role: 'finance' });
  const app = renderApp('/parties');
  await app.user.click(await screen.findByRole('button', { name: 'Import' }));
  const dialog = await screen.findByRole('dialog', { name: 'Import parties' });
  return { ...app, dialog };
}

const choose = async (
  app: Awaited<ReturnType<typeof openImport>>,
  file: File,
): Promise<HTMLElement> => {
  await app.user.upload(within(app.dialog).getByLabelText(/^Party file/), file);
  return app.dialog;
};

const reportRow = (dialog: HTMLElement, name: RegExp) =>
  within(within(dialog).getByRole('region', { name: 'Import report' })).getByRole('row', { name });

describe('Party import', () => {
  it('is only offered to roles that may create parties', async () => {
    signIn(roleAccess('hr'), 'Test User', { role: 'hr' });
    renderApp('/parties');
    expect(
      await screen.findByText('You do not have access to the Party master'),
    ).toBeInTheDocument();
  });

  it('checks a chosen CSV file and reports ready, error and duplicate rows, saving nothing', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv([HEADER, FRESH, BAD_GROUP, DUPLICATE]));
    expect(await within(dialog).findByText(/parties\.csv: 3 rows checked\./)).toHaveTextContent(
      '1 ready, 1 possible duplicate, 1 error.',
    );
    expect(fakeParties.importParties).toHaveBeenCalledTimes(1);
    expect(fakeParties.importParties.mock.calls[0]![0]).toMatchObject({
      dryRun: true,
      rows: [
        { line: 2, values: { tallyName: 'ZZ Import Fresh', group: 'Sundry Creditors' } },
        { line: 3 },
        { line: 4 },
      ],
    });
    expect(within(reportRow(dialog, /ZZ Import Fresh/)).getByText('Ready')).toBeInTheDocument();
    const bad = reportRow(dialog, /ZZ Import Bad/);
    expect(within(bad).getByText('Error')).toBeInTheDocument();
    expect(within(bad).getByText('The group "No Such Group" does not exist.')).toBeInTheDocument();
    const dup = reportRow(dialog, /ZZ Steel Again/);
    expect(within(dup).getByText('Possible duplicate')).toBeInTheDocument();
    expect(within(dup).getByText(/Demo Steel Mart/)).toBeInTheDocument();
    expect(fakeParties.parties.some((p) => p.tallyName === 'ZZ Import Fresh')).toBe(false);
  });

  it('blocks the import while any row has an error', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv([HEADER, FRESH, BAD_GROUP]));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Fix the errors in the file and choose it again.',
    );
    expect(within(dialog).getByRole('button', { name: 'Import 1 party' })).toBeDisabled();
    // Fixing the file and choosing it again works.
    await app.user.click(within(dialog).getByRole('button', { name: 'Choose another file' }));
    await choose(app, csv([HEADER, FRESH]));
    const go = await within(dialog).findByRole('button', { name: 'Import 1 party' });
    expect(go).toBeEnabled();
  });

  it('imports the ready rows and reports what was created', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv([HEADER, FRESH, DUPLICATE]));
    await within(dialog).findByText(/2 rows checked/);
    // The duplicate is not imported unless ticked.
    await app.user.click(within(dialog).getByRole('button', { name: 'Import 1 party' }));
    expect(await within(dialog).findByText('1 party created, 1 skipped.')).toBeInTheDocument();
    expect(fakeParties.importParties).toHaveBeenCalledTimes(2);
    expect(fakeParties.importParties.mock.calls[1]![0]).toMatchObject({
      dryRun: false,
      acceptDuplicateLines: [],
    });
    expect(within(reportRow(dialog, /ZZ Import Fresh/)).getByText('Created')).toBeInTheDocument();
    expect(within(reportRow(dialog, /ZZ Steel Again/)).getByText('Skipped')).toBeInTheDocument();
    expect(fakeParties.parties.some((p) => p.tallyName === 'ZZ Import Fresh')).toBe(true);
    expect(fakeParties.parties.some((p) => p.tallyName === 'ZZ Steel Again')).toBe(false);

    // The dialog's corner X is also called Close; the footer button has visible text.
    const close = within(dialog)
      .getAllByRole('button', { name: 'Close' })
      .find((b) => b.textContent === 'Close')!;
    await app.user.click(close);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Import parties' })).not.toBeInTheDocument(),
    );
    // The list shows the new party without a reload (search, as the table is paged).
    await app.user.type(await screen.findByRole('searchbox'), 'ZZ Import Fresh');
    expect(await screen.findByRole('button', { name: 'Open ZZ Import Fresh' })).toBeInTheDocument();
  });

  it('imports a possible duplicate only after "Import anyway" is ticked', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv([HEADER, FRESH, DUPLICATE]));
    await within(dialog).findByText(/2 rows checked/);
    const tick = within(dialog).getByRole('checkbox', { name: /Import anyway/ });
    expect(tick).not.toBeChecked();
    await app.user.click(tick);
    expect(tick).toBeChecked();
    await app.user.click(within(dialog).getByRole('button', { name: 'Import 2 parties' }));
    expect(await within(dialog).findByText('2 parties created, 0 skipped.')).toBeInTheDocument();
    expect(fakeParties.importParties.mock.calls[1]![0]).toMatchObject({
      dryRun: false,
      acceptDuplicateLines: [3],
    });
    expect(fakeParties.parties.some((p) => p.tallyName === 'ZZ Steel Again')).toBe(true);
  });

  it('cannot import when only unticked duplicates are left', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv([HEADER, DUPLICATE]));
    await within(dialog).findByText(/1 row checked/);
    expect(within(dialog).getByRole('button', { name: 'Import 0 parties' })).toBeDisabled();
    await app.user.click(within(dialog).getByRole('checkbox', { name: /Import anyway/ }));
    expect(within(dialog).getByRole('button', { name: 'Import 1 party' })).toBeEnabled();
  });

  it('says which required column is missing, and sends nothing', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv(['Tally ledger name,Legal name', 'A,A Ltd']));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The first row needs a "Group" column.',
    );
    expect(fakeParties.importParties).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole('button', { name: /^Import \d/ })).not.toBeInTheDocument();
  });

  it('refuses a file with more than the most rows allowed', async () => {
    const app = await openImport();
    const lines = [HEADER];
    for (let i = 0; i <= PARTY_IMPORT_MAX_ROWS; i++) {
      lines.push(`ZZ Many ${i},ZZ Many ${i} Ltd,Sundry Creditors`);
    }
    const dialog = await choose(app, csv(lines));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      `Import at most ${PARTY_IMPORT_MAX_ROWS} rows at a time; split the file.`,
    );
    expect(fakeParties.importParties).not.toHaveBeenCalled();
  });

  it('says so when the file has no rows', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv([HEADER]));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The file has no rows to import.',
    );
  });

  it('downloads the template as CSV with the columns and an example row', async () => {
    const app = await openImport();
    await app.user.click(within(app.dialog).getByRole('button', { name: 'Download template' }));
    expect(saveBlob).toHaveBeenCalledTimes(1);
    const [blob, name] = vi.mocked(saveBlob).mock.calls[0]!;
    expect(name).toBe('party-import-template.csv');
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
    expect(text).toContain('Tally ledger name,Legal name,Group');
    expect(text).toContain('Demo Steel Traders');
  });

  it('shows the server answer when the final import is refused', async () => {
    const app = await openImport();
    const dialog = await choose(app, csv([HEADER, FRESH]));
    const go = await within(dialog).findByRole('button', { name: 'Import 1 party' });
    fakeParties.importParties.mockRejectedValueOnce(
      Object.assign(new Error('The file has errors. Nothing was imported.'), {
        name: 'ApiRequestError',
        status: 409,
        code: 'PARTY_IMPORT_REFUSED',
        details: [],
      }),
    );
    await app.user.click(go);
    expect(await within(dialog).findByText(/Nothing was imported/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/parties? created/)).not.toBeInTheDocument();
  });

  it('has no accessibility violations on the report', async () => {
    const app = await openImport();
    await choose(app, csv([HEADER, FRESH, BAD_GROUP, DUPLICATE]));
    await within(app.dialog).findByText(/3 rows checked/);
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
