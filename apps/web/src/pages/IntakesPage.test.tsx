import { userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { INTAKE_OPEN, fakeIntakes } from '@/test/fake-intakes';
import { PARTY_CLIENT } from '@/test/fake-parties';
import { currentUrl, renderApp } from '@/test/render-app';

async function open(role: Parameters<typeof roleAccess>[0] = 'planning') {
  signIn(roleAccess(role), 'Test User', { role });
  const app = renderApp('/intakes');
  await screen.findByRole('heading', { level: 1, name: 'Project intake' });
  return app;
}

describe('Project intake list', () => {
  it('lists intakes with number, title, type, client, dates, value and status', async () => {
    await open();
    const table = await screen.findByRole('table', { name: 'Intakes' });
    const row = within(table).getByRole('row', { name: /Demo Logistics Warehouse/ });
    expect(within(row).getByText('INT/2026-27/0001')).toBeInTheDocument();
    expect(within(row).getByText('Contract')).toBeInTheDocument();
    expect(within(row).getByText('Riverside Estates Pvt Ltd (demo client)')).toBeInTheDocument();
    expect(within(row).getByText('20-11-2026')).toBeInTheDocument();
    expect(within(row).getByText('18-12-2026')).toBeInTheDocument();
    expect(within(row).getByText('₹18,50,00,000.00')).toBeInTheDocument();
    expect(within(row).getByText('Open')).toBeInTheDocument();
    // A typed client name, and no value or due date.
    const mall = within(table).getByRole('row', { name: /Sample Mall Renovation/ });
    expect(within(mall).getByText('Sample Retail Developers (demo)')).toBeInTheDocument();
    expect(within(mall).getByText('Declined')).toBeInTheDocument();
    const dev = within(table).getByRole('row', { name: /Hill Road Plotted Development/ });
    expect(within(dev).getAllByText('—').length).toBeGreaterThan(1);
  });

  it('filters by status and searches', async () => {
    const { user } = await open();
    const table = await screen.findByRole('table', { name: 'Intakes' });
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'Approved');
    expect(within(table).getByText('Example Public School, New Wing')).toBeInTheDocument();
    expect(within(table).queryByText('Demo Logistics Warehouse')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), '');
    await user.type(screen.getByRole('searchbox'), 'hill road');
    expect(within(table).getByText('Hill Road Plotted Development')).toBeInTheDocument();
    expect(within(table).queryByText('Sample Mall Renovation')).not.toBeInTheDocument();
  });

  it('opens an intake from its row', async () => {
    const { user, router } = await open();
    await user.click(await screen.findByRole('button', { name: 'Open INT/2026-27/0001' }));
    await waitFor(() => expect(currentUrl(router)).toBe(`/intakes/${INTAKE_OPEN}`));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Demo Logistics Warehouse' }),
    ).toBeInTheDocument();
  });

  it('shows the buttons the role may use', async () => {
    await open('planning');
    expect(screen.getByRole('button', { name: 'New intake' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
  });

  it('hides New intake and Export for a view-only role', async () => {
    signIn(userAccessFor({ documents: ['view'] }, false), 'Viewer');
    renderApp('/intakes');
    await screen.findByRole('table', { name: 'Intakes' });
    expect(screen.queryByRole('button', { name: 'New intake' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument();
  });

  it('exports for roles that may', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'Export' }));
    await waitFor(() => expect(fakeIntakes.exportCsv).toHaveBeenCalled());
  });

  it('tells a user without access, without loading anything', async () => {
    signIn(roleAccess('admin'), 'Admin', { role: 'admin' });
    renderApp('/intakes');
    expect(await screen.findByText('You do not have access to Project intake')).toBeInTheDocument();
    expect(fakeIntakes.list).not.toHaveBeenCalled();
  });

  it('shows an empty state', async () => {
    fakeIntakes.intakes = [];
    await open();
    expect(await screen.findByText('No intakes yet')).toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    fakeIntakes.list.mockRejectedValue(new Error('down'));
    const { user } = await open();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    fakeIntakes.list.mockImplementation(async () => fakeIntakes.intakes);
    await user.click(retry);
    expect(await screen.findByRole('table', { name: 'Intakes' })).toBeInTheDocument();
  });

  it('checks the form, then records a new intake and opens it', async () => {
    const { user, router } = await open();
    await user.click(await screen.findByRole('button', { name: 'New intake' }));
    const form = await screen.findByRole('form', { name: 'New intake' });
    await user.click(within(form).getByRole('button', { name: 'Record intake' }));
    expect(await within(form).findByText('Enter a short name for the work.')).toBeInTheDocument();
    expect(within(form).getByText('Enter the city.')).toBeInTheDocument();
    expect(fakeIntakes.create).not.toHaveBeenCalled();

    await user.type(within(form).getByLabelText(/^Title/), 'Demo Cold Store');
    await user.type(within(form).getByLabelText(/^City/), 'Pune');
    await user.type(within(form).getByLabelText(/^Estimated value/), 'abc');
    expect(
      await within(form).findByText(/Enter the amount in rupees, for example 1850000/),
    ).toBeInTheDocument();
    await user.clear(within(form).getByLabelText(/^Estimated value/));
    await user.type(within(form).getByLabelText(/^Estimated value/), '1850000.50');
    await user.selectOptions(within(form).getByLabelText(/^Source/), 'Referral');
    await user.click(within(form).getByRole('button', { name: /^Client \(party master\)/ }));
    await user.click(await screen.findByRole('option', { name: /Riverside Estates/ }));
    await user.click(within(form).getByRole('button', { name: 'Record intake' }));

    await waitFor(() => expect(fakeIntakes.create).toHaveBeenCalled());
    expect(fakeIntakes.create.mock.calls[0]![0]).toMatchObject({
      title: 'Demo Cold Store',
      city: 'Pune',
      source: 'referral',
      type: 'contract',
      estimatedValue: '185000050',
      clientPartyId: PARTY_CLIENT,
    });
    await waitFor(() => expect(currentUrl(router)).toMatch(/^\/intakes\/00000007/));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Demo Cold Store' }),
    ).toBeInTheDocument();
  });

  it('shows what the dates must be', async () => {
    const { user } = await open();
    await user.click(await screen.findByRole('button', { name: 'New intake' }));
    const form = await screen.findByRole('form', { name: 'New intake' });
    await user.type(within(form).getByLabelText(/^Title/), 'Demo Work');
    await user.type(within(form).getByLabelText(/^City/), 'Pune');
    await user.type(within(form).getByLabelText(/^Estimated start/), '2027-05-01');
    await user.type(within(form).getByLabelText(/^Estimated completion/), '2027-04-01');
    await user.click(within(form).getByRole('button', { name: 'Record intake' }));
    expect(
      await within(form).findByText('The completion date is before the start date.'),
    ).toBeInTheDocument();
    expect(fakeIntakes.create).not.toHaveBeenCalled();
  });

  it('has no accessibility violations, including the new intake dialog', async () => {
    const { container, user } = await open();
    await screen.findByRole('table', { name: 'Intakes' });
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'New intake' }));
    await screen.findByRole('form', { name: 'New intake' });
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
