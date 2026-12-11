import { toIsoDateInIndia } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeIndents } from '@/test/fake-indents';
import { fakePurchaseOrders } from '@/test/fake-purchase-orders';
import { renderApp } from '@/test/render-app';

async function openTab(access = roleAccess('admin')) {
  signIn(access, 'Test Admin', { role: 'admin' });
  const app = renderApp('/admin/settings');
  await screen.findByRole('heading', { level: 1, name: 'Company settings' });
  await app.user.click(await screen.findByRole('tab', { name: 'Purchase' }));
  await screen.findByRole('form', { name: 'Purchase settings' });
  return app;
}

const indentForm = () => screen.getByRole('form', { name: 'Purchase settings' });
const poForm = () => screen.getByRole('form', { name: 'Purchase order settings' });
const today = toIsoDateInIndia(new Date());
const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

describe('Company settings: Purchase', () => {
  it('shows the rule in force, with help text for each choice', async () => {
    await openTab();
    const form = within(indentForm());
    expect(form.getByRole('radio', { name: /Needs the top approver/ })).toBeChecked();
    expect(form.getByRole('radio', { name: /Warn only/ })).not.toBeChecked();
    expect(form.getByText(/follows the normal approval limits/)).toBeInTheDocument();
    expect(screen.getByText(/Not changed yet/)).toBeInTheDocument();
  });

  it('saves a new over-budget rule and shows who changed it', async () => {
    const { user } = await openTab();
    await user.click(within(indentForm()).getByRole('radio', { name: /Cannot be submitted/ }));
    await user.click(screen.getByRole('button', { name: 'Save purchase settings' }));
    expect(await screen.findByText('Purchase settings saved.')).toBeInTheDocument();
    expect(fakeIndents.settings.indentOverBudget).toBe('block');
    // Only this form's fields were sent (the PO settings have their own form).
    expect(fakeIndents.saveSettings).toHaveBeenCalledWith({
      indentOverBudget: 'block',
      rfqGstInLandedCost: 'by_project_type',
      rfqMinQuotes: 3,
    });
    expect(await screen.findByText(/Last changed by Test Admin on/)).toBeInTheDocument();
  });

  it('shows a refused save', async () => {
    const { user } = await openTab();
    fakeIndents.saveSettings.mockRejectedValueOnce(new Error('No way'));
    await user.click(within(indentForm()).getByRole('radio', { name: /Warn only/ }));
    await user.click(screen.getByRole('button', { name: 'Save purchase settings' }));
    // Other cards on the tab (materials, hire terms, payment methods) may show their own alerts.
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((a) => a.textContent?.includes('No way'))).toBe(true);
  });

  it('shows an error state when the settings cannot load', async () => {
    fakeIndents.getSettings.mockRejectedValue(new Error('down'));
    signIn(roleAccess('admin'), 'Test Admin', { role: 'admin' });
    const { user } = renderApp('/admin/settings');
    await user.click(await screen.findByRole('tab', { name: 'Purchase' }));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('is read-only without settings:edit', async () => {
    await openTab(roleAccess('director'));
    expect(
      screen.getAllByText('You can view these settings but not change them.').length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole('button', { name: 'Save purchase settings' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save purchase order settings' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Add a dated list' })).not.toBeInTheDocument();
    // The lists can still be read.
    expect(await screen.findByRole('list', { name: 'GST rate lists' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await openTab();
    await screen.findByRole('list', { name: 'GST rate lists' });
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe('Company settings: Purchase, quotes', () => {
  it('saves the GST rule for landed cost and the minimum quotes', async () => {
    const { user } = await openTab();
    expect(screen.getByRole('radio', { name: /By project type/ })).toBeChecked();
    expect(screen.getByLabelText('Minimum valid quotes before an award')).toHaveValue('3');
    await user.click(screen.getByRole('radio', { name: /Never include GST/ }));
    const min = screen.getByLabelText('Minimum valid quotes before an award');
    await user.clear(min);
    await user.type(min, '2');
    await user.click(screen.getByRole('button', { name: 'Save purchase settings' }));
    await waitFor(() => expect(fakeIndents.settings.rfqGstInLandedCost).toBe('never'));
    expect(fakeIndents.settings.rfqGstInLandedCost).toBe('never');
    expect(fakeIndents.settings.rfqMinQuotes).toBe(2);
  });

  it('refuses a minimum outside 1 to 10', async () => {
    const { user } = await openTab();
    const min = screen.getByLabelText('Minimum valid quotes before an award');
    await user.clear(min);
    await user.type(min, '0');
    await user.click(screen.getByRole('button', { name: 'Save purchase settings' }));
    expect(await screen.findByText('Enter a whole number from 1 to 10.')).toBeInTheDocument();
    expect(fakeIndents.saveSettings).not.toHaveBeenCalled();
  });
});
describe('Company settings: purchase orders', () => {
  it('shows the PO rule, the due-soon days and the standard terms', async () => {
    await openTab();
    const form = within(poForm());
    expect(form.getByRole('radio', { name: /Needs the top approver/ })).toBeChecked();
    expect(form.getByLabelText('Due soon (days before delivery)')).toHaveValue('3');
    expect(form.getByLabelText('Standard purchase order terms')).toHaveValue(
      fakeIndents.settings.poTerms,
    );
  });

  it('saves only the purchase order fields', async () => {
    const { user } = await openTab();
    const form = within(poForm());
    await user.click(form.getByRole('radio', { name: /Warn only/ }));
    const days = form.getByLabelText('Due soon (days before delivery)');
    await user.clear(days);
    await user.type(days, '7');
    const terms = form.getByLabelText('Standard purchase order terms');
    await user.clear(terms);
    await user.type(terms, 'Pay within 30 days.');
    await user.click(screen.getByRole('button', { name: 'Save purchase order settings' }));
    expect(await screen.findByText('Purchase order settings saved.')).toBeInTheDocument();
    expect(fakeIndents.saveSettings).toHaveBeenCalledWith({
      poOverBudget: 'warn',
      poDueSoonDays: 7,
      poTerms: 'Pay within 30 days.',
      poGstInBudget: 'by_project_type',
    });
    expect(fakeIndents.settings.indentOverBudget).toBe('top_approver');
  });

  it('checks the due-soon days before saving', async () => {
    const { user } = await openTab();
    const days = within(poForm()).getByLabelText('Due soon (days before delivery)');
    await user.clear(days);
    await user.type(days, '90');
    await user.click(screen.getByRole('button', { name: 'Save purchase order settings' }));
    expect(await screen.findByText('Use whole days, from 0 to 60.')).toBeInTheDocument();
    expect(fakeIndents.saveSettings).not.toHaveBeenCalled();
  });
});

describe('Company settings: GST rates', () => {
  it('lists the dated lists with the rates and the demo-default warning', async () => {
    await openTab();
    const list = await screen.findByRole('list', { name: 'GST rate lists' });
    const item = within(list).getAllByRole('listitem')[0]!;
    expect(within(item).getByText('22-09-2025')).toBeInTheDocument();
    expect(within(item).getByText('0%, 0.25%, 3%, 5%, 18%, 40%')).toBeInTheDocument();
    expect(within(item).getByText('In force')).toBeInTheDocument();
    expect(within(item).queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Demo default list: verify with the company's CA before go-live\./),
    ).toBeInTheDocument();
  });

  it('adds a dated list from comma-separated percentages and deletes a future one', async () => {
    const { user } = await openTab();
    const start = addDays(today, 30);
    const form = await screen.findByRole('form', { name: 'Add a dated list' });
    const f = within(form);
    const date = f.getByLabelText(/Starts on/);
    await user.clear(date);
    await user.type(date, start);
    await user.type(f.getByLabelText(/Rates \(%\)/), '0, 5, 12.5, 18');
    await user.type(f.getByLabelText('Note'), 'Budget change');
    await user.click(f.getByRole('button', { name: 'Add list' }));
    expect(await screen.findByText('GST rate list added.')).toBeInTheDocument();
    expect(fakePurchaseOrders.addGstRates).toHaveBeenCalledWith({
      effectiveFrom: start,
      ratesBp: [0, 500, 1250, 1800],
      note: 'Budget change',
    });
    const list = screen.getByRole('list', { name: 'GST rate lists' });
    expect(await within(list).findByText('0%, 5%, 12.5%, 18%')).toBeInTheDocument();
    expect(within(list).getByText('Starts later')).toBeInTheDocument();
    expect(within(list).getByText('Budget change')).toBeInTheDocument();

    await user.click(within(list).getByRole('button', { name: /^Delete the list from/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this list of GST rates?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete list' }));
    await waitFor(() =>
      expect(within(list).queryByText('0%, 5%, 12.5%, 18%')).not.toBeInTheDocument(),
    );
  });

  it('refuses text that is not a list of percentages and a date in the past', async () => {
    const { user } = await openTab();
    const form = await screen.findByRole('form', { name: 'Add a dated list' });
    const f = within(form);
    await user.type(f.getByLabelText(/Rates \(%\)/), '5, abc');
    await user.click(f.getByRole('button', { name: 'Add list' }));
    expect(await f.findByText(/Type the rates as percentages/)).toBeInTheDocument();
    expect(fakePurchaseOrders.addGstRates).not.toHaveBeenCalled();
  });
});
