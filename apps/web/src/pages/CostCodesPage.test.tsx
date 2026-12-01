import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeProjectMaster } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

async function open(role: Parameters<typeof roleAccess>[0] = 'planning') {
  signIn(roleAccess(role), 'Test User', { role });
  const app = renderApp('/cost-codes');
  await screen.findByRole('heading', { level: 1, name: 'Cost codes' });
  await screen.findByRole('table', { name: 'Cost codes' });
  return app;
}

describe('Standard cost codes page', () => {
  it('lists the standard codes indented by level and hides project codes', async () => {
    await open();
    const table = screen.getByRole('table', { name: 'Cost codes' });
    expect(within(table).getByText('03.02')).toBeInTheDocument();
    expect(within(table).queryByText('03.90')).not.toBeInTheDocument();
    const heading = within(table).getByRole('row', { name: /^03 / });
    const leaf = within(table).getByRole('row', { name: /03\.01/ });
    const pad = (row: HTMLElement) => within(row).getAllByRole('cell')[0]!.style.paddingLeft;
    expect(parseFloat(pad(leaf))).toBeGreaterThan(parseFloat(pad(heading)));
  });

  it('adds a code and refuses one whose heading is missing', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Add cost code' }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add code' }));
    expect(await within(dialog).findByText(/Use up to four parts/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Code/), '05.01');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Bricks');
    await user.click(within(dialog).getByRole('button', { name: 'Add code' }));
    expect(await within(dialog).findByText(/The heading 05 does not exist/)).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Code/));
    await user.type(within(dialog).getByLabelText(/^Code/), '05');
    await user.clear(within(dialog).getByLabelText(/^Name/));
    await user.type(within(dialog).getByLabelText(/^Name/), 'Masonry');
    await user.click(within(dialog).getByRole('button', { name: 'Add code' }));
    expect(await screen.findByText('Masonry')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Add cost code' }));
    dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Code/), '05.01');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Bricks');
    await user.click(within(dialog).getByRole('button', { name: 'Add code' }));
    expect(await screen.findByText('Bricks')).toBeInTheDocument();
  });

  it('edits a code, switches it off and on, and refuses deleting a heading', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Edit 02' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/^Code/)).toBeDisabled();
    const name = within(dialog).getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, 'Excavation');
    await user.click(within(dialog).getByRole('button', { name: 'Save code' }));
    expect(await screen.findByText('Excavation')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Switch off 02' }));
    expect(await screen.findByRole('button', { name: 'Switch on 02' })).toBeInTheDocument();
    expect(screen.getByText('Switched off')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete 03' }));
    const confirm = await screen.findByRole('dialog');
    await user.click(within(confirm).getByRole('button', { name: 'Delete code' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(/has codes under it/);
  });

  it('exports CSV with the permission', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(fakeProjectMaster.exportCostCodesCsv).toHaveBeenCalled());
  });

  it('is read-only for Finance', async () => {
    await open('finance');
    expect(screen.queryByRole('button', { name: 'Add cost code' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit 02' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
  });

  it('tells a user without access', async () => {
    signIn(userAccessFor({}, false), 'Nobody');
    renderApp('/cost-codes');
    expect(await screen.findByText('You do not have access to Cost codes')).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container, user } = await open();
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Add cost code' }));
    await screen.findByRole('form', { name: 'Add cost code' });
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
