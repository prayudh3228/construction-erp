import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { FAKE_PASSWORD, signIn } from '@/test/fake-auth';
import { TEMP_PASSWORD, fakeUsers } from '@/test/fake-users';
import { currentUrl, renderApp } from '@/test/render-app';

const signInAdmin = () =>
  signIn({ all: true }, 'Test Admin', { role: 'admin', mfa: { enabled: true, required: true } });

async function openPage() {
  signInAdmin();
  const app = renderApp('/admin/users');
  await screen.findByText('Meera Iyer');
  return app;
}

type User = ReturnType<typeof renderApp>['user'];

async function openMenu(user: User, name: string) {
  await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
}

async function pick(user: User, name: string, item: string) {
  await openMenu(user, name);
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

const rowOf = (name: string) => screen.getByText(name).closest('tr')!;

describe('Users admin screen', () => {
  it('lists users with role, status badges, two-factor and last sign-in', async () => {
    await openPage();
    const table = screen.getByRole('table', { name: 'Users' });
    expect(within(table).getByText('meera.iyer')).toBeInTheDocument();

    const meera = within(rowOf('Meera Iyer'));
    expect(meera.getByText('Finance')).toBeInTheDocument();
    expect(meera.getByText('Active')).toBeInTheDocument();
    expect(meera.getByText('Locked')).toBeInTheDocument();
    expect(meera.getByText('On')).toBeInTheDocument();
    expect(meera.getByText('20-11-2026')).toBeInTheDocument();

    const ravi = within(rowOf('Ravi Kumar'));
    expect(ravi.getByText('Must change password')).toBeInTheDocument();
    expect(ravi.getByText('Never')).toBeInTheDocument();
    expect(ravi.getByText('Off')).toBeInTheDocument();

    expect(within(rowOf('Old Timer')).getByText('Deactivated')).toBeInTheDocument();
  });

  it('filters by role and status, and searches name, username and email', async () => {
    const { user } = await openPage();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'Deactivated');
    expect(screen.getByText('Old Timer')).toBeInTheDocument();
    expect(screen.queryByText('Meera Iyer')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'All statuses');

    await user.selectOptions(screen.getByLabelText('Filter by role'), 'Finance');
    expect(screen.getByText('Meera Iyer')).toBeInTheDocument();
    expect(screen.queryByText('Ravi Kumar')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by role'), 'All roles');

    await user.type(screen.getByRole('searchbox'), 'test.admin@example');
    expect(
      within(screen.getByRole('table', { name: 'Users' })).getByText('Test Admin'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Ravi Kumar')).not.toBeInTheDocument();
  });

  it('shows non-admins that only Admins can manage users, without calling the API', async () => {
    signIn({ all: true }, 'Site Person', { role: 'site' });
    renderApp('/admin/users');
    expect(await screen.findByText('Only Admins can manage users')).toBeInTheDocument();
    expect(fakeUsers.list).not.toHaveBeenCalled();
  });

  it('add user: validates inline, then shows the temporary password once', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add user' });
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    expect(within(dialog).getByText('Enter a name.')).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Use 3 to 50 lower-case letters/, { selector: 'p:not([id$=hint])' }),
    ).toBeInTheDocument();
    expect(fakeUsers.create).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Username/), 'sunita.rao');
    await user.type(within(dialog).getByLabelText(/^Display name/), 'Sunita Rao');
    await user.type(within(dialog).getByLabelText(/^Email/), 'not-an-email');
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    expect(within(dialog).getByText('Enter a valid email address.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Email/));
    await user.selectOptions(within(dialog).getByLabelText(/^Role/), 'Purchase');
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    expect(within(dialog).getByText('Enter your password.')).toBeInTheDocument();
    expect(fakeUsers.create).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));

    const temp = await screen.findByRole('dialog', { name: 'Temporary password for Sunita Rao' });
    expect(within(temp).getByText(TEMP_PASSWORD)).toBeInTheDocument();
    expect(temp).toHaveTextContent('It will not be shown again.');
    expect(fakeUsers.create).toHaveBeenCalledWith({
      username: 'sunita.rao',
      displayName: 'Sunita Rao',
      role: 'purchase',
      password: FAKE_PASSWORD,
    });

    await user.click(within(temp).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByText(TEMP_PASSWORD)).not.toBeInTheDocument());
    expect(await screen.findByText('Sunita Rao')).toBeInTheDocument();
  });

  it('add user: a taken username is shown inline in the dialog', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add user' });
    await user.type(within(dialog).getByLabelText(/^Username/), 'ravi.kumar');
    await user.type(within(dialog).getByLabelText(/^Display name/), 'Another Ravi');
    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    expect(await within(dialog).findByText('That username is already taken.')).toBeInTheDocument();
    expect(screen.queryByText(TEMP_PASSWORD)).not.toBeInTheDocument();
  });

  it('add user: a wrong password shows the message and creates nothing', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add user' });
    await user.type(within(dialog).getByLabelText(/^Username/), 'sunita.rao');
    await user.type(within(dialog).getByLabelText(/^Display name/), 'Sunita Rao');
    await user.type(within(dialog).getByLabelText(/^Your password/), 'wrong');
    await user.click(within(dialog).getByRole('button', { name: 'Add user' }));
    expect(await within(dialog).findByText('Your password is not right.')).toBeInTheDocument();
    expect(fakeUsers.users.some((u) => u.username === 'sunita.rao')).toBe(false);
    expect(screen.queryByText(TEMP_PASSWORD)).not.toBeInTheDocument();
  });

  it('edit: changes the name, and removes the email when it is emptied', async () => {
    const { user } = await openPage();
    await pick(user, 'Meera Iyer', 'Edit');
    const dialog = await screen.findByRole('dialog', { name: 'Edit Meera Iyer' });
    await user.clear(within(dialog).getByLabelText(/^Display name/));
    await user.type(within(dialog).getByLabelText(/^Display name/), 'Meera Nair');
    await user.clear(within(dialog).getByLabelText(/^Email/));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Meera Nair')).toBeInTheDocument();
    expect(fakeUsers.update).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', {
      displayName: 'Meera Nair',
      email: null,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('edit: changing the role shows the password field and needs it', async () => {
    const { user } = await openPage();
    await pick(user, 'Ravi Kumar', 'Edit');
    const dialog = await screen.findByRole('dialog', { name: 'Edit Ravi Kumar' });
    expect(within(dialog).queryByLabelText(/^Your password/)).not.toBeInTheDocument();

    await user.selectOptions(within(dialog).getByLabelText(/^Role/), 'Purchase');
    expect(within(dialog).getByLabelText(/^Your password/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Enter your password.')).toBeInTheDocument();
    expect(fakeUsers.update).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Your password/), 'wrong');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Your password is not right.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Your password/));
    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf('Ravi Kumar')).getByText('Purchase')).toBeVisible());
    expect(fakeUsers.update).toHaveBeenLastCalledWith('22222222-2222-4222-8222-222222222222', {
      role: 'purchase',
      password: FAKE_PASSWORD,
    });
  });

  it('deactivate: asks first, then deactivates', async () => {
    const { user } = await openPage();
    await pick(user, 'Ravi Kumar', 'Deactivate');
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate Ravi Kumar?' });
    expect(dialog).toHaveTextContent('signed out everywhere immediately');
    expect(fakeUsers.deactivate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(within(rowOf('Ravi Kumar')).getByText('Deactivated')).toBeVisible());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('reactivate: asks for the admin password, then shows a new temporary password', async () => {
    const { user } = await openPage();
    await pick(user, 'Old Timer', 'Reactivate');
    const dialog = await screen.findByRole('dialog', { name: 'Reactivate Old Timer?' });
    expect(dialog).toHaveTextContent('sign in again with a new temporary password');
    expect(fakeUsers.reactivate).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Reactivate' }));
    expect(within(dialog).getByText('Enter your password to confirm.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Your password/), 'wrong');
    await user.click(within(dialog).getByRole('button', { name: 'Reactivate' }));
    expect(await within(dialog).findByText('Your password is not right.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Your password/));
    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Reactivate' }));
    const temp = await screen.findByRole('dialog', { name: 'Temporary password for Old Timer' });
    expect(within(temp).getByText(TEMP_PASSWORD)).toBeInTheDocument();
    await user.click(within(temp).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(within(rowOf('Old Timer')).getByText('Active')).toBeVisible());
  });

  it('deactivated rows offer Reactivate but not Reset password', async () => {
    const { user } = await openPage();
    await openMenu(user, 'Old Timer');
    expect(await screen.findByRole('menuitem', { name: 'Reactivate' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Reset password' })).not.toBeInTheDocument();
  });

  it('reset password: needs the admin password; wrong shows the message, right shows the temporary password', async () => {
    const { user } = await openPage();
    await pick(user, 'Ravi Kumar', 'Reset password');
    const dialog = await screen.findByRole('dialog', { name: 'Reset password for Ravi Kumar?' });

    await user.click(within(dialog).getByRole('button', { name: 'Reset password' }));
    expect(within(dialog).getByText('Enter your password to confirm.')).toBeInTheDocument();
    expect(fakeUsers.resetPassword).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/^Your password/), 'wrong');
    await user.click(within(dialog).getByRole('button', { name: 'Reset password' }));
    expect(await within(dialog).findByText('Your password is not right.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Your password/));
    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Reset password' }));
    const temp = await screen.findByRole('dialog', { name: 'Temporary password for Ravi Kumar' });
    expect(within(temp).getByText(TEMP_PASSWORD)).toBeInTheDocument();
  });

  it('reset two-factor: only offered when it is on, and needs the admin password', async () => {
    const { user } = await openPage();
    await openMenu(user, 'Ravi Kumar');
    expect(screen.queryByRole('menuitem', { name: 'Reset two-factor' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await pick(user, 'Meera Iyer', 'Reset two-factor');
    const dialog = await screen.findByRole('dialog', { name: 'Reset two-factor for Meera Iyer?' });
    await user.type(within(dialog).getByLabelText(/^Your password/), 'wrong');
    await user.click(within(dialog).getByRole('button', { name: 'Reset two-factor' }));
    expect(await within(dialog).findByText('Your password is not right.')).toBeInTheDocument();

    await user.clear(within(dialog).getByLabelText(/^Your password/));
    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Reset two-factor' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(within(rowOf('Meera Iyer')).getByText('Off')).toBeVisible());
  });

  it('unlock: only offered when locked, and clears the badge', async () => {
    const { user } = await openPage();
    await openMenu(user, 'Ravi Kumar');
    expect(screen.queryByRole('menuitem', { name: 'Unlock' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await pick(user, 'Meera Iyer', 'Unlock');
    await waitFor(() =>
      expect(within(rowOf('Meera Iyer')).queryByText('Locked')).not.toBeInTheDocument(),
    );
    expect(fakeUsers.unlock).toHaveBeenCalled();
  });

  it('your own row hides the actions the API refuses, and locks your role', async () => {
    const { user } = await openPage();
    await openMenu(user, 'Test Admin');
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    for (const name of ['Deactivate', 'Reset password', 'Reset two-factor']) {
      expect(screen.queryByRole('menuitem', { name })).not.toBeInTheDocument();
    }
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Test Admin' });
    expect(within(dialog).getByLabelText(/^Role/)).toBeDisabled();
  });

  it('is reached from the Admin department page', async () => {
    signInAdmin();
    const { user, router } = renderApp('/admin');
    await user.click(await screen.findByRole('link', { name: 'Manage users' }));
    await screen.findByRole('heading', { level: 1, name: 'Users' });
    expect(currentUrl(router)).toBe('/admin/users');
    expect(await screen.findByText('Meera Iyer')).toBeInTheDocument();
  });

  it('has no accessibility violations, with the list and with a dialog open', async () => {
    const { container, user } = await openPage();
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add user' });
    expect(await axeViolations(dialog)).toEqual([]);
  });
});
