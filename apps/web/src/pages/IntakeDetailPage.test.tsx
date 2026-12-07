import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import {
  INTAKE_APPROVED,
  INTAKE_DECLINED,
  INTAKE_OPEN,
  UNKNOWN_INTAKE,
  fakeIntakes,
} from '@/test/fake-intakes';
import { currentUrl, renderApp } from '@/test/render-app';

type Role = Parameters<typeof roleAccess>[0];

async function open(id: string, role: Role = 'director') {
  signIn(roleAccess(role), 'Test User', { role });
  const app = renderApp(`/intakes/${id}`);
  await screen.findByRole('heading', { level: 1 });
  await screen.findByRole('heading', { level: 2, name: 'Decision' });
  return app;
}
const buttons = () => screen.queryAllByRole('button').map((b) => b.textContent);

describe('Intake page', () => {
  it('shows the header and the details', async () => {
    await open(INTAKE_OPEN);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Demo Logistics Warehouse' }),
    ).toBeInTheDocument();
    expect(screen.getByText('INT/2026-27/0001')).toBeInTheDocument();
    expect(screen.getAllByText('Open').length).toBeGreaterThan(0);
    expect(screen.getByText('Tender')).toBeInTheDocument();
    expect(screen.getByText('Maharashtra')).toBeInTheDocument();
    expect(screen.getByText('₹18,50,00,000.00')).toBeInTheDocument();
    expect(screen.getByText('20-11-2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Project intake' })).toHaveAttribute(
      'href',
      '/intakes',
    );
  });

  it('says so when the intake does not exist, or the user has no access', async () => {
    signIn(roleAccess('director'), 'Director', { role: 'director' });
    renderApp(`/intakes/${UNKNOWN_INTAKE}`);
    expect(await screen.findByText('Intake not found')).toBeInTheDocument();
  });

  it('refuses a user without documents access', async () => {
    signIn(roleAccess('admin'), 'Admin', { role: 'admin' });
    renderApp(`/intakes/${INTAKE_OPEN}`);
    expect(await screen.findByText('You do not have access to Project intake')).toBeInTheDocument();
    expect(fakeIntakes.get).not.toHaveBeenCalled();
  });

  it('lets the Director approve an open intake', async () => {
    const { user } = await open(INTAKE_OPEN);
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const form = await screen.findByRole('form', { name: 'Approve intake' });
    await user.click(within(form).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(fakeIntakes.decide).toHaveBeenCalled());
    expect(fakeIntakes.decide.mock.calls[0]![1]).toMatchObject({ decision: 'approve' });
    expect(await screen.findByText(/Approved by Test User on/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
  });

  it('needs a reason to decline, and shows it afterwards', async () => {
    const { user } = await open(INTAKE_OPEN);
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    const form = await screen.findByRole('form', { name: 'Decline intake' });
    await user.click(within(form).getByRole('button', { name: 'Decline' }));
    expect(await within(form).findByText('Write down the reason.')).toBeInTheDocument();
    expect(fakeIntakes.decide).not.toHaveBeenCalled();
    await user.type(within(form).getByLabelText(/^Reason/), 'Too far from our sites');
    await user.click(within(form).getByRole('button', { name: 'Decline' }));
    expect(await screen.findByText(/Declined by Test User on/)).toBeInTheDocument();
    expect(screen.getByText('Too far from our sites')).toBeInTheDocument();
  });

  it('needs a reason to reopen a declined intake', async () => {
    const { user } = await open(INTAKE_DECLINED);
    expect(screen.getByText(/Night work only/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    const form = await screen.findByRole('form', { name: 'Reopen intake' });
    await user.click(within(form).getByRole('button', { name: 'Reopen' }));
    expect(await within(form).findByText('Write down the reason.')).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Reason/), 'Client came back with a new date');
    await user.click(within(form).getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(fakeIntakes.decide).toHaveBeenCalled());
    expect(await screen.findByText('No decision yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('shows the server answer when the intake changed under the decision', async () => {
    const { user } = await open(INTAKE_OPEN);
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const form = await screen.findByRole('form', { name: 'Approve intake' });
    fakeIntakes.intakes = fakeIntakes.intakes.map((i) =>
      i.id === INTAKE_OPEN ? { ...i, updatedAt: '2026-12-01T00:00:00.000Z' } : i,
    );
    await user.click(within(form).getByRole('button', { name: 'Approve' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(/Someone else changed/);
    expect(within(form).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('gives no decision buttons to a role without approve, even for Planning', async () => {
    await open(INTAKE_OPEN, 'planning');
    expect(buttons()).not.toContain('Approve');
    expect(buttons()).not.toContain('Decline');
    expect(screen.getByText(/Only a Director/)).toBeInTheDocument();
    // The details are still there, and Planning can edit an open intake.
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('edits an open intake and sends the time it was read', async () => {
    const { user } = await open(INTAKE_OPEN, 'planning');
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('form', { name: 'Edit intake' });
    const title = within(form).getByLabelText(/^Title/);
    expect(title).toHaveValue('Demo Logistics Warehouse');
    expect(within(form).getByLabelText(/^Estimated value/)).toHaveValue('185000000');
    await user.clear(title);
    await user.type(title, 'Demo Logistics Park');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(fakeIntakes.update).toHaveBeenCalled());
    expect(fakeIntakes.update.mock.calls[0]![1]).toMatchObject({
      title: 'Demo Logistics Park',
      expectedUpdatedAt: '2026-11-01T09:00:00.000Z',
      estimatedValue: '18500000000',
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Demo Logistics Park' }),
    ).toBeInTheDocument();
  });

  it('asks to reload when someone else changed the intake', async () => {
    const { user } = await open(INTAKE_OPEN, 'planning');
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('form', { name: 'Edit intake' });
    await fakeIntakes.update(INTAKE_OPEN, {
      city: 'Thane',
      expectedUpdatedAt: '2026-11-01T09:00:00.000Z',
    });
    await user.type(within(form).getByLabelText(/^Title/), ' II');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Someone else changed this intake/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reload' }));
    const fresh = await screen.findByRole('form', { name: 'Edit intake' });
    await waitFor(() => expect(within(fresh).getByLabelText(/^City/)).toHaveValue('Thane'));
  });

  it('does not offer Edit once the intake is decided', async () => {
    await open(INTAKE_APPROVED, 'planning');
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.getByText(/Only an open intake can be edited/)).toBeInTheDocument();
  });

  it('lets Planning make a project from an approved intake', async () => {
    const { user } = await open(INTAKE_APPROVED, 'planning');
    await user.click(screen.getByRole('button', { name: 'Make project' }));
    const form = await screen.findByRole('form', { name: 'Make project' });
    expect(within(form).getByLabelText(/^Project name/)).toHaveValue(
      'Example Public School, New Wing',
    );
    expect(within(form).getByText(/capital letters, digits or hyphens/)).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Project code/), '!');
    await user.click(within(form).getByRole('button', { name: 'Make project' }));
    expect(await within(form).findByText(/Use 2 to 12 capital letters/)).toBeInTheDocument();
    expect(fakeIntakes.convert).not.toHaveBeenCalled();

    await user.clear(within(form).getByLabelText(/^Project code/));
    await user.type(within(form).getByLabelText(/^Project code/), 'sch-01');
    expect(within(form).getByLabelText(/^Project code/)).toHaveValue('SCH-01');
    await user.click(within(form).getByRole('button', { name: 'Make project' }));
    await waitFor(() => expect(fakeIntakes.convert).toHaveBeenCalled());
    expect(fakeIntakes.convert.mock.calls[0]![1]).toMatchObject({ code: 'SCH-01' });

    const link = await screen.findByRole('link', { name: 'SCH-01' });
    expect(link.getAttribute('href')).toMatch(/^\/projects\/00000008/);
    expect(screen.getByText(/Made into project/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make project' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete intake' })).not.toBeInTheDocument();
  });

  it('does not offer Make project to the Director (no documents edit) or on an open intake', async () => {
    await open(INTAKE_APPROVED, 'director');
    expect(buttons()).not.toContain('Make project');
    expect(buttons()).toContain('Reopen');
  });

  it('does not offer Make project on an open intake', async () => {
    await open(INTAKE_OPEN, 'planning');
    expect(buttons()).not.toContain('Make project');
  });

  it('hides every change button from a view-only user', async () => {
    signIn(userAccessFor({ documents: ['view'] }, false), 'Viewer');
    renderApp(`/intakes/${INTAKE_OPEN}`);
    await screen.findByRole('heading', { level: 2, name: 'Decision' });
    for (const name of ['Approve', 'Decline', 'Edit', 'Delete intake', 'Make project'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('deletes an open intake after a confirmation and returns to the list', async () => {
    const { user, router } = await open(INTAKE_OPEN, 'planning');
    await user.click(screen.getByRole('button', { name: 'Delete intake' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete intake' }));
    await waitFor(() => expect(fakeIntakes.remove).toHaveBeenCalledWith(INTAKE_OPEN));
    await waitFor(() => expect(currentUrl(router)).toBe('/intakes'));
  });

  it('cannot delete an approved intake', async () => {
    await open(INTAKE_APPROVED, 'planning');
    expect(buttons()).not.toContain('Delete intake');
  });

  it('has no accessibility violations', async () => {
    const { container } = await open(INTAKE_OPEN, 'planning');
    expect(await axeViolations(container)).toEqual([]);
  });
});
