import { type Role, getDepartment, normalizeGrants } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { FAKE_PASSWORD, roleAccess, signIn } from '@/test/fake-auth';
import { fakeRoles } from '@/test/fake-roles';
import { fakeUsers } from '@/test/fake-users';
import { renderApp } from '@/test/render-app';

const signInAdmin = () =>
  signIn(roleAccess('admin'), 'Test Admin', {
    role: 'admin',
    mfa: { enabled: true, required: true },
  });

async function openPage() {
  signInAdmin();
  const app = renderApp('/admin/roles');
  await screen.findByRole('table', { name: 'Roles' });
  return app;
}

type User = ReturnType<typeof renderApp>['user'];

/** Opens a role's editor from the list. */
async function openRole(user: User, name: string) {
  const list = screen.getByRole('table', { name: 'Roles' });
  await user.click(within(list).getByRole('button', { name }));
  return screen.findByRole('region', { name: new RegExp(`: ${name}$`) });
}

const checkbox = (label: string) => screen.getByRole('checkbox', { name: label });

async function confirmWithPassword(user: User, password: string, button: string) {
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText(/^Your password/), password);
  await user.click(within(dialog).getByRole('button', { name: button }));
  return dialog;
}

describe('Roles admin screen', () => {
  it('lists roles with type, projects, two-factor, active users and permission counts', async () => {
    await openPage();
    const admin = within(screen.getByRole('button', { name: 'Admin' }).closest('tr')!);
    expect(admin.getByText('Built in')).toBeInTheDocument();
    expect(admin.getByText('Required')).toBeInTheDocument();
    expect(admin.getAllByText('Yes').length).toBeGreaterThan(0);
    const site = within(screen.getByRole('button', { name: 'Site' }).closest('tr')!);
    expect(site.getByText('Optional')).toBeInTheDocument();
    expect(site.getByText('2')).toBeInTheDocument();
  });

  it('shows the matrix grouped by department, with dashes where an action does not exist', async () => {
    const { user } = await openPage();
    await openRole(user, 'Finance');
    expect(
      within(screen.getByRole('region', { name: 'Permission matrix' })).getByText(
        getDepartment('hr').label,
      ),
    ).toBeInTheDocument();
    // Vendor bank details has no Approve action; Payroll does.
    expect(screen.queryByRole('checkbox', { name: 'Vendor bank details: Approve' })).toBeNull();
    expect(checkbox('Payroll: Approve')).toBeInTheDocument();
    expect(screen.getByText('Vendor bank details').closest('th')).toHaveTextContent('Sensitive');
    // The matrix scrolls inside its own box instead of widening the page on a phone.
    expect(screen.getByRole('region', { name: 'Permission matrix' })).toHaveClass(
      'overflow-x-auto',
    );
  });

  it('saves matrix changes as normalized grants with the password', async () => {
    const { user } = await openPage();
    await openRole(user, 'Finance');
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();

    await user.click(checkbox('Quality: View'));
    await user.click(checkbox('Quality: Create'));
    expect(save).toBeEnabled();
    await user.click(save);
    await confirmWithPassword(user, FAKE_PASSWORD, 'Save changes');

    await waitFor(() => expect(fakeRoles.update).toHaveBeenCalledTimes(1));
    const [key, input] = fakeRoles.update.mock.calls[0]!;
    expect(key).toBe('finance');
    expect(input.password).toBe(FAKE_PASSWORD);
    expect(input.grants?.quality).toEqual(['view', 'create']);
    expect(input.grants).toEqual(normalizeGrants(input.grants as Role['grants']));
    expect(input).not.toHaveProperty('name');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('a wrong password is shown in the dialog and nothing changes', async () => {
    const { user } = await openPage();
    await openRole(user, 'Finance');
    await user.click(checkbox('Quality: View'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await confirmWithPassword(user, 'not it', 'Save changes');
    expect(await within(dialog).findByText('Your password is not right.')).toBeInTheDocument();
    expect(fakeRoles.roles.find((r) => r.key === 'finance')?.grants.quality).toBeUndefined();
  });

  it('a name change alone needs no password', async () => {
    const { user } = await openPage();
    await openRole(user, 'Finance');
    const name = screen.getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, 'Accounts');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(fakeRoles.update).toHaveBeenCalledWith('finance', { name: 'Accounts' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('the row shortcut ticks every action the module offers', async () => {
    const { user } = await openPage();
    await openRole(user, 'Site');
    await user.click(checkbox('Safety: All'));
    for (const a of ['View', 'Create', 'Edit', 'Approve', 'Delete', 'Export']) {
      expect(checkbox(`Safety: ${a}`)).toBeChecked();
    }
    await user.click(checkbox('Safety: All'));
    expect(checkbox('Safety: View')).not.toBeChecked();
  });

  it('shows guard-rail problems live and disables Save', async () => {
    const { user } = await openPage();
    await openRole(user, 'Admin');
    await user.click(checkbox('Users: Edit'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Admin must keep Users: Edit');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await user.click(checkbox('Users: Edit'));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('warns when a change adds sensitive permissions', async () => {
    const { user } = await openPage();
    await openRole(user, 'Finance');
    expect(screen.queryByText(/sensitive information/)).not.toBeInTheDocument();
    await user.click(checkbox('Payroll: View'));
    const warning = await screen.findByRole('status');
    expect(warning).toHaveTextContent('This gives access to sensitive information');
    expect(warning).toHaveTextContent('Payroll: View');
  });

  it('is read-only for someone who may only view roles', async () => {
    signIn(roleAccess('director'), 'Director', { role: 'director' });
    const { user } = renderApp('/admin/roles');
    await screen.findByRole('table', { name: 'Roles' });
    expect(screen.queryByRole('button', { name: 'Add role' })).not.toBeInTheDocument();
    await openRole(user, 'Finance');
    expect(checkbox('Payroll: View')).toBeDisabled();
    expect(screen.getByLabelText(/^Name/)).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Sees all projects' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete role' })).not.toBeInTheDocument();
  });

  it('tells people without roles:view that they have no access, without calling the API', async () => {
    signIn(roleAccess('site'), 'Site Person', { role: 'site' });
    renderApp('/admin/roles');
    expect(
      await screen.findByText('You do not have access to Roles and permissions'),
    ).toBeInTheDocument();
    expect(fakeRoles.list).not.toHaveBeenCalled();
  });

  it('adds a role by copying another, saving with the password; it then shows on the Users screen', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('button', { name: 'Add role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add role' });
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(
      within(dialog).getByText('Use 2 to 40 lower-case letters, digits or underscores.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Enter a name.')).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/^Key/), 'site_supervisor');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Site Supervisor');
    await user.selectOptions(within(dialog).getByLabelText('Copy permissions from'), 'Site');
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText(/New role: Site Supervisor/)).toBeInTheDocument();
    expect(checkbox('Quality: Edit')).toBeChecked();
    expect(fakeRoles.create).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Create role' }));
    await confirmWithPassword(user, FAKE_PASSWORD, 'Create role');

    await waitFor(() => expect(fakeRoles.create).toHaveBeenCalledTimes(1));
    const site = fakeRoles.roles.find((r) => r.key === 'site')!;
    expect(fakeRoles.create.mock.calls[0]![0]).toMatchObject({
      key: 'site_supervisor',
      name: 'Site Supervisor',
      grants: site.grants,
      password: FAKE_PASSWORD,
    });
    const list = screen.getByRole('table', { name: 'Roles' });
    const row = (await within(list).findByRole('button', { name: 'Site Supervisor' })).closest(
      'tr',
    )!;
    expect(within(row).getByText('Added')).toBeInTheDocument();
    expect(fakeUsers.roleOptionList.some((r) => r.key === 'site_supervisor')).toBe(true);
  });

  it('a taken key is refused before anything is sent', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('button', { name: 'Add role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add role' });
    await user.type(within(dialog).getByLabelText(/^Key/), 'site');
    await user.type(within(dialog).getByLabelText(/^Name/), 'Another');
    await user.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(within(dialog).getByText('That key is already used.')).toBeInTheDocument();
  });

  describe('delete', () => {
    const added = (userCount: number): Role => ({
      key: 'temp_role',
      name: 'Temp Role',
      description: '',
      system: false,
      allProjects: false,
      requiresMfa: false,
      grants: { quality: ['view'] },
      userCount,
      updatedAt: '2026-11-01T09:00:00.000Z',
    });

    it('is not offered for built-in roles', async () => {
      const { user } = await openPage();
      await openRole(user, 'Finance');
      expect(screen.queryByRole('button', { name: 'Delete role' })).not.toBeInTheDocument();
    });

    it('deletes an unused added role with the password', async () => {
      fakeRoles.roles = [...fakeRoles.roles, added(0)];
      const { user } = await openPage();
      await openRole(user, 'Temp Role');
      await user.click(screen.getByRole('button', { name: 'Delete role' }));
      await confirmWithPassword(user, FAKE_PASSWORD, 'Delete role');
      await waitFor(() =>
        expect(fakeRoles.remove).toHaveBeenCalledWith('temp_role', FAKE_PASSWORD),
      );
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Temp Role' })).not.toBeInTheDocument(),
      );
    });

    it('explains when people still hold the role', async () => {
      fakeRoles.roles = [...fakeRoles.roles, added(2)];
      const { user } = await openPage();
      await openRole(user, 'Temp Role');
      await user.click(screen.getByRole('button', { name: 'Delete role' }));
      const dialog = await confirmWithPassword(user, FAKE_PASSWORD, 'Delete role');
      expect(
        await within(dialog).findByText(/Some people still hold this role/),
      ).toBeInTheDocument();
      // The role is still there behind the open dialog.
      expect(screen.getByRole('button', { name: 'Temp Role', hidden: true })).toBeInTheDocument();
    });
  });

  it('has no accessibility violations, with the list, the editor and a dialog open', async () => {
    const { user, container } = await openPage();
    expect(await axeViolations(container)).toEqual([]);
    await openRole(user, 'Finance');
    await user.click(checkbox('Payroll: View'));
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await axeViolations(await screen.findByRole('dialog'))).toEqual([]);
  });
});
