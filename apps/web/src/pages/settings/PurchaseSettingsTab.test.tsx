import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeIndents } from '@/test/fake-indents';
import { renderApp } from '@/test/render-app';

async function openTab(access = roleAccess('admin')) {
  signIn(access, 'Test Admin', { role: 'admin' });
  const app = renderApp('/admin/settings');
  await screen.findByRole('heading', { level: 1, name: 'Company settings' });
  await app.user.click(await screen.findByRole('tab', { name: 'Purchase' }));
  await screen.findByRole('form', { name: 'Purchase settings' });
  return app;
}

describe('Company settings: Purchase', () => {
  it('shows the rule in force, with help text for each choice', async () => {
    await openTab();
    expect(screen.getByRole('radio', { name: /Needs the top approver/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Warn only/ })).not.toBeChecked();
    expect(screen.getByText(/follows the normal approval limits/)).toBeInTheDocument();
    expect(screen.getByText(/Not changed yet/)).toBeInTheDocument();
  });

  it('saves a new over-budget rule and shows who changed it', async () => {
    const { user } = await openTab();
    await user.click(screen.getByRole('radio', { name: /Cannot be submitted/ }));
    await user.click(screen.getByRole('button', { name: 'Save purchase settings' }));
    expect(await screen.findByText('Purchase settings saved.')).toBeInTheDocument();
    expect(fakeIndents.settings.indentOverBudget).toBe('block');
    expect(await screen.findByText(/Last changed by Test Admin on/)).toBeInTheDocument();
  });

  it('shows a refused save', async () => {
    const { user } = await openTab();
    fakeIndents.saveSettings.mockRejectedValueOnce(new Error('No way'));
    await user.click(screen.getByRole('radio', { name: /Warn only/ }));
    await user.click(screen.getByRole('button', { name: 'Save purchase settings' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No way');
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
      screen.getByText('You can view these settings but not change them.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save purchase settings' }),
    ).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = await openTab();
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
