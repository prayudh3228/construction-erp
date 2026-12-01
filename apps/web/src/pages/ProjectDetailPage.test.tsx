import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import {
  P_ACTIVE,
  P_NO_DATES,
  P_PLANNED,
  UNKNOWN_PROJECT,
  fakeProjectMaster,
} from '@/test/fake-project-master';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

async function open(id: string, access: Access = roleAccess('planning'), tab?: string) {
  signIn(access, 'Test User');
  const app = renderApp(`/projects/${id}`);
  await screen.findByRole('heading', { level: 1 });
  if (tab) await app.user.click(await screen.findByRole('tab', { name: tab }));
  return app;
}

describe('Project page: header and details', () => {
  it('shows the code, name, badges and a link back to the Project master', async () => {
    await open(P_ACTIVE);
    expect(screen.getByRole('heading', { level: 1, name: 'Riverside Towers' })).toBeInTheDocument();
    expect(screen.getAllByText('PRJ-001').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Project master' })).toHaveAttribute(
      'href',
      '/projects',
    );
    expect(screen.getByText('Demo Realty Limited')).toBeInTheDocument();
    expect(screen.getByText('15-01-2026')).toBeInTheDocument();
  });

  it('shows a not-found state for an unknown project', async () => {
    signIn(roleAccess('planning'));
    renderApp(`/projects/${UNKNOWN_PROJECT}`);
    expect(await screen.findByText('Project not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the Project master' })).toBeInTheDocument();
  });

  it('is read-only for Finance', async () => {
    await open(P_ACTIVE, roleAccess('finance'));
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
    expect(screen.getByText(/view this project but not edit it/)).toBeInTheDocument();
  });

  it('edits details; the code is fixed and the type is locked once started', async () => {
    const { user } = await open(P_ACTIVE);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(screen.getByLabelText('Project code')).toBeDisabled();
    expect(screen.getByLabelText(/^Type/)).toBeDisabled();
    expect(
      screen.getByText('The type can only change while the project is planned.'),
    ).toBeInTheDocument();
    const city = screen.getByLabelText(/^City/);
    await user.clear(city);
    await user.type(city, 'Mumbai');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fakeProjectMaster.update).toHaveBeenCalledTimes(1));
    expect(fakeProjectMaster.update.mock.calls[0]![1]).toMatchObject({ city: 'Mumbai' });
    expect(fakeProjectMaster.update.mock.calls[0]![1]).not.toHaveProperty('type');
    expect(await screen.findByText('Mumbai')).toBeInTheDocument();
  });

  it('lets a planned project change its type', async () => {
    const { user } = await open(P_PLANNED);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const type = screen.getByLabelText(/^Type/);
    expect(type).toBeEnabled();
    await user.selectOptions(type, 'Contract');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(fakeProjectMaster.update.mock.calls[0]![1]).toMatchObject({ type: 'contract' }),
    );
  });

  it('shows validation errors inline and does not save', async () => {
    const { user } = await open(P_ACTIVE);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    await user.clear(screen.getByLabelText(/^Name/));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter the project name.')).toBeInTheDocument();
    expect(fakeProjectMaster.update).not.toHaveBeenCalled();
  });

  it('explains a stale save and reloads the latest copy', async () => {
    const { user } = await open(P_ACTIVE);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    fakeProjectMaster.touch(P_ACTIVE);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Someone else changed this project/);
    await user.click(within(alert).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fakeProjectMaster.update).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: 'Edit project' })).not.toBeInTheDocument(),
    );
  });
});

describe('Project page: status', () => {
  it('shows the status facts, but no buttons for Planning', async () => {
    await open(P_ACTIVE, roleAccess('planning'), 'Status');
    expect(screen.getByText('20-01-2026')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Put on hold' })).not.toBeInTheDocument();
    expect(screen.getByText(/Only a Director/)).toBeInTheDocument();
  });

  it('lets a Director put a project on hold only with a reason', async () => {
    const { user } = await open(P_ACTIVE, roleAccess('director'), 'Status');
    expect(screen.getByRole('button', { name: 'Mark completed' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Put on hold' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Put on hold' }));
    expect(await within(dialog).findByText('Write down the reason.')).toBeInTheDocument();
    expect(fakeProjectMaster.changeStatus).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/^Reason/), 'Monsoon');
    await user.click(within(dialog).getByRole('button', { name: 'Put on hold' }));
    await waitFor(() => expect(fakeProjectMaster.changeStatus).toHaveBeenCalledTimes(1));
    expect(fakeProjectMaster.changeStatus.mock.calls[0]![1]).toMatchObject({
      status: 'on_hold',
      reason: 'Monsoon',
    });
    expect(await screen.findByRole('button', { name: 'Resume work' })).toBeInTheDocument();
    expect(screen.getByText('Monsoon')).toBeInTheDocument();
  });

  it('warns before sending when the dates are missing', async () => {
    const { user } = await open(P_NO_DATES, roleAccess('director'), 'Status');
    await user.click(screen.getByRole('button', { name: 'Start project' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(/Enter the estimated start and completion dates/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Start project' })).toBeDisabled();
  });

  it('starts a planned project with dates', async () => {
    const { user } = await open(P_PLANNED, roleAccess('director'), 'Status');
    await user.click(screen.getByRole('button', { name: 'Start project' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Start project' }));
    expect(await screen.findByRole('button', { name: 'Mark completed' })).toBeInTheDocument();
  });

  it('explains a stale status change', async () => {
    const { user } = await open(P_PLANNED, roleAccess('director'), 'Status');
    await user.click(screen.getByRole('button', { name: 'Start project' }));
    const dialog = await screen.findByRole('dialog');
    fakeProjectMaster.touch(P_PLANNED);
    await user.click(within(dialog).getByRole('button', { name: 'Start project' }));
    expect(
      await within(dialog).findByText(/Someone else changed this project/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
});

describe('Project page: blocks', () => {
  it('adds a block, rejects a repeated code and deletes a block', async () => {
    const { user } = await open(P_ACTIVE, roleAccess('planning'), 'Blocks');
    const table = await screen.findByRole('table', { name: 'Blocks' });
    expect(within(table).getByText('Tower 1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add block' }));
    let dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add block' }));
    expect(await within(dialog).findByText('Enter the name.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Code/), 't1');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Another');
    await user.click(within(dialog).getByRole('button', { name: 'Add block' }));
    expect(
      await within(dialog).findByText('This project already has a block T1.'),
    ).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Code/));
    await user.type(within(dialog).getByLabelText(/^Code/), 'T2');
    await user.click(within(dialog).getByRole('button', { name: 'Add block' }));
    expect(await within(table).findByText('Another')).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Delete block T2' }));
    dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete block' }));
    await waitFor(() => expect(within(table).queryByText('Another')).not.toBeInTheDocument());
  });

  it('switches a block off', async () => {
    const { user } = await open(P_ACTIVE, roleAccess('planning'), 'Blocks');
    await user.click(await screen.findByRole('button', { name: 'Switch off block T1' }));
    expect(await screen.findByRole('button', { name: 'Switch on block T1' })).toBeInTheDocument();
  });

  it('is read-only for Finance', async () => {
    await open(P_ACTIVE, roleAccess('finance'), 'Blocks');
    await screen.findByRole('table', { name: 'Blocks' });
    expect(screen.queryByRole('button', { name: 'Add block' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete block T1' })).not.toBeInTheDocument();
  });
});

describe('Project page: cost codes', () => {
  it('shows standard and project codes as a tree, editable only for own codes', async () => {
    await open(P_ACTIVE, roleAccess('planning'), 'Cost codes');
    const table = await screen.findByRole('table', { name: 'Cost codes' });
    expect(within(table).getByText('03.90')).toBeInTheDocument();
    expect(
      within(within(table).getByRole('row', { name: /03\.90/ })).getByText('Project'),
    ).toBeInTheDocument();
    expect(
      within(within(table).getByRole('row', { name: /03\.01/ })).getByText('Standard'),
    ).toBeInTheDocument();
    expect(
      within(within(table).getByRole('row', { name: /^03 / })).getByText('Heading'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit 03.90' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit 03.01' })).not.toBeInTheDocument();
  });

  it('adds a project code under a standard heading', async () => {
    const { user } = await open(P_ACTIVE, roleAccess('planning'), 'Cost codes');
    await user.click(await screen.findByRole('button', { name: 'Add project code' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Code/), '03.91');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Special grout');
    await user.click(within(dialog).getByRole('button', { name: 'Add code' }));
    expect(await screen.findByText('Special grout')).toBeInTheDocument();
    expect(fakeProjectMaster.createCostCode.mock.calls[0]![0]).toMatchObject({
      projectId: P_ACTIVE,
      code: '03.91',
    });
  });

  it('shows the server message when the heading is missing', async () => {
    const { user } = await open(P_ACTIVE, roleAccess('planning'), 'Cost codes');
    await user.click(await screen.findByRole('button', { name: 'Add project code' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/^Code/), '09.01');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Orphan');
    await user.click(within(dialog).getByRole('button', { name: 'Add code' }));
    expect(await within(dialog).findByText(/The heading 09 does not exist/)).toBeInTheDocument();
  });

  it('is read-only for Finance', async () => {
    await open(P_ACTIVE, roleAccess('finance'), 'Cost codes');
    await screen.findByRole('table', { name: 'Cost codes' });
    expect(screen.queryByRole('button', { name: 'Add project code' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit 03.90' })).not.toBeInTheDocument();
  });
});

describe('Project page: delete and access', () => {
  it('offers Delete only for a planned project with the permission', async () => {
    await open(P_PLANNED, roleAccess('planning'));
    expect(screen.queryByRole('button', { name: 'Delete project' })).not.toBeInTheDocument();
  });

  it('deletes a planned project after confirming', async () => {
    const { user, router } = await open(P_PLANNED, { all: true });
    await user.click(screen.getByRole('button', { name: 'Delete project' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete project' }));
    await waitFor(() => expect(currentUrl(router)).toBe('/projects'));
    expect(fakeProjectMaster.remove).toHaveBeenCalledWith(P_PLANNED);
  });

  it('hides Delete once the project has started', async () => {
    await open(P_ACTIVE, { all: true });
    expect(screen.queryByRole('button', { name: 'Delete project' })).not.toBeInTheDocument();
  });

  it('tells a user without access', async () => {
    signIn(userAccessFor({}, false));
    renderApp(`/projects/${P_ACTIVE}`);
    expect(
      await screen.findByText('You do not have access to the Project master'),
    ).toBeInTheDocument();
  });

  it('has no accessibility violations on the tabs', async () => {
    const { container, user } = await open(P_ACTIVE, roleAccess('director'));
    expect(await axeViolations(container)).toEqual([]);
    for (const tab of ['Status', 'Blocks', 'Cost codes']) {
      await user.click(screen.getByRole('tab', { name: tab }));
      await screen.findByRole('tabpanel');
      await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
      expect(await axeViolations(container)).toEqual([]);
    }
  });
});
