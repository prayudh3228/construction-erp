import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { roleAccess, signIn } from '@/test/fake-auth';
import { PARTY_CLIENT, PARTY_OLD, fakeParties } from '@/test/fake-parties';
import { P_ACTIVE, P_PLANNED, fakeProjectMaster } from '@/test/fake-project-master';
import { currentUrl, renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

/** Planning may edit projects but has no Party master access; this adds viewing parties. */
const planningWithParties = userAccessFor(
  { projects: ['view', 'create', 'edit'], parties: ['view'] },
  false,
);

async function open(id: string, access: Access = roleAccess('planning')) {
  signIn(access, 'Test User');
  const app = renderApp(`/projects/${id}`);
  await screen.findByRole('heading', { level: 1 });
  return app;
}

const clientOfDetails = () => screen.getByText('Client', { selector: 'dt' }).parentElement!;

describe('Project client picker', () => {
  it('lists only active debtors from the party master', async () => {
    const { user } = await open(P_ACTIVE);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    await user.click(await screen.findByLabelText('Client (party master)'));
    expect(
      await screen.findByRole('option', { name: /Riverside Estates Pvt Ltd \(demo client\)/ }),
    ).toBeInTheDocument();
    // Creditors, and parties that are switched off, are not offered.
    expect(screen.queryByRole('option', { name: /Demo Cement Traders/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Old Demo Transport Co/ })).not.toBeInTheDocument();
    expect(fakeParties.clientOptions).toHaveBeenCalled();
  });

  it('saves the chosen client party with the project', async () => {
    const { user } = await open(P_ACTIVE);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    await user.click(await screen.findByLabelText('Client (party master)'));
    await user.click(await screen.findByRole('option', { name: /Riverside Estates/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fakeProjectMaster.update).toHaveBeenCalledTimes(1));
    expect(fakeProjectMaster.update.mock.calls[0]![1]).toMatchObject({
      clientPartyId: PARTY_CLIENT,
    });
    await waitFor(() =>
      expect(
        within(clientOfDetails()).getByText('Riverside Estates Pvt Ltd (demo client)'),
      ).toBeVisible(),
    );
  });

  it('clears the client party with the first entry of the list', async () => {
    const { user } = await open(P_PLANNED);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const picker = await screen.findByLabelText('Client (party master)');
    expect(picker).toHaveTextContent('Riverside Estates Pvt Ltd (demo client)');
    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: 'No party from the master' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fakeProjectMaster.update).toHaveBeenCalledTimes(1));
    expect(fakeProjectMaster.update.mock.calls[0]![1]).toMatchObject({ clientPartyId: null });
  });

  it('keeps a client that is no longer offered visible, so saving does not drop it', async () => {
    fakeProjectMaster.projects = fakeProjectMaster.projects.map((p) =>
      p.id === P_ACTIVE
        ? { ...p, clientPartyId: PARTY_OLD, clientPartyName: 'Old Demo Transport Co' }
        : p,
    );
    const { user } = await open(P_ACTIVE);
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(await screen.findByLabelText('Client (party master)')).toHaveTextContent(
      'Old Demo Transport Co',
    );
  });

  it('is part of the New project form, and is saved on create', async () => {
    signIn(roleAccess('planning'), 'Test User');
    const { user, router } = renderApp('/projects');
    await user.click(await screen.findByRole('button', { name: 'New project' }));
    await user.type(screen.getByLabelText(/^Project code/), 'PRJ-030');
    await user.type(screen.getByLabelText(/^Name/), 'Client Tower');
    await user.type(screen.getByLabelText(/^City/), 'Pune');
    await user.click(await screen.findByLabelText('Client (party master)'));
    await user.click(await screen.findByRole('option', { name: /Riverside Estates/ }));
    await user.click(screen.getByRole('button', { name: 'Create project' }));
    await waitFor(() => expect(fakeProjectMaster.create).toHaveBeenCalledTimes(1));
    expect(fakeProjectMaster.create.mock.calls[0]![0]).toMatchObject({
      clientPartyId: PARTY_CLIENT,
    });
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/projects\/aaaa/));
  });

  it('is not shown, and parties are not loaded, without the right to edit projects', async () => {
    await open(P_ACTIVE, roleAccess('finance'));
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
    expect(fakeParties.clientOptions).not.toHaveBeenCalled();
  });
});

describe('Project page: client link', () => {
  it('links the client party to its page for a user who can view parties', async () => {
    const { user, router } = await open(P_PLANNED, planningWithParties);
    const link = within(clientOfDetails()).getByRole('link', {
      name: 'Riverside Estates Pvt Ltd (demo client)',
    });
    expect(link).toHaveAttribute('href', `/parties/${PARTY_CLIENT}`);
    await user.click(link);
    await waitFor(() => expect(currentUrl(router)).toBe(`/parties/${PARTY_CLIENT}`));
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Riverside Estates Pvt Ltd (demo client)',
      }),
    ).toBeInTheDocument();
  });

  it('shows plain text for a user who cannot view parties', async () => {
    await open(P_PLANNED, roleAccess('planning'));
    const cell = clientOfDetails();
    expect(within(cell).getByText('Riverside Estates Pvt Ltd (demo client)')).toBeInTheDocument();
    expect(within(cell).queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows the free-text client name without a link', async () => {
    await open(P_ACTIVE, planningWithParties);
    const cell = clientOfDetails();
    expect(within(cell).getByText('Demo Realty Limited')).toBeInTheDocument();
    expect(within(cell).queryByRole('link')).not.toBeInTheDocument();
  });
});
