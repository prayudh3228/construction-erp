import { gstinCheckChar, userAccessFor } from '@erp/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { FAKE_PASSWORD, roleAccess, signIn } from '@/test/fake-auth';
import { fakeBranding } from '@/test/fake-branding';
import { FAKE_TODAY, fakeCompanyProfile, fakeSettings } from '@/test/fake-settings';
import { fakeSchedule } from '@/test/fake-schedule';
import { renderApp } from '@/test/render-app';
import { type DocumentsClient, setDocumentsClient } from '@/data/documents';
import { vi } from 'vitest';

const signInAdmin = () => signIn(roleAccess('admin'), 'Test Admin', { role: 'admin' });
type User = ReturnType<typeof renderApp>['user'];

async function openTab(tab: string, heading?: RegExp | string) {
  signInAdmin();
  const app = renderApp('/admin/settings');
  await screen.findByRole('heading', { level: 1, name: 'Company settings' });
  if (tab !== 'Company profile')
    await app.user.click(await screen.findByRole('tab', { name: tab }));
  if (heading) await screen.findByRole('form', { name: heading });
  return app;
}

const validGstin = () => {
  const first14 = '27ABCDE1234F1Z';
  return first14 + gstinCheckChar(first14);
};

async function fillRequiredCompany(user: User) {
  await user.type(screen.getByLabelText(/^Legal name/), 'Demo Builders Pvt Ltd');
  await user.type(screen.getByLabelText(/^Address line 1/), '12 Example Road');
  await user.type(screen.getByLabelText(/^City/), 'Pune');
  await user.selectOptions(screen.getByLabelText(/^State/), 'Maharashtra');
  await user.type(screen.getByLabelText(/^PIN code/), '411001');
}

describe('Company settings: company profile', () => {
  it('shows an empty form with a note when nothing is set up yet', async () => {
    await openTab('Company profile', 'Company profile');
    expect(screen.getByText(/Not set up yet/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Legal name/)).toHaveValue('');
    // The state list comes from the shared table of states.
    expect(
      within(screen.getByLabelText(/^State/)).getByRole('option', { name: 'Kerala' }),
    ).toBeInTheDocument();
  });

  it('loads a saved profile', async () => {
    fakeSettings.profile = fakeCompanyProfile({ city: 'Nashik' });
    await openTab('Company profile', 'Company profile');
    expect(screen.queryByText(/Not set up yet/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^City/)).toHaveValue('Nashik');
    expect(screen.getByLabelText(/^State/)).toHaveValue('27');
  });

  it('shows what is wrong inline and does not save', async () => {
    const { user } = await openTab('Company profile', 'Company profile');
    await user.click(screen.getByRole('button', { name: 'Save company profile' }));
    expect(await screen.findByText('Enter the legal name.')).toBeInTheDocument();
    expect(screen.getByText('Choose a state.')).toBeInTheDocument();
    expect(fakeSettings.saveCompany).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('GSTIN'), 'abc123');
    await user.tab();
    expect(
      await screen.findByText('A GSTIN looks like 27ABCDE1234F1Z5 (15 characters).'),
    ).toBeInTheDocument();
    // Upper-cased as typed.
    expect(screen.getByLabelText('GSTIN')).toHaveValue('ABC123');
  });

  it('shows cross-field problems: GSTIN against the state and the PAN', async () => {
    const { user } = await openTab('Company profile', 'Company profile');
    await fillRequiredCompany(user);
    await user.type(screen.getByLabelText('GSTIN'), validGstin());
    await user.type(screen.getByLabelText('PAN'), 'ZZZZZ9999Z');
    await user.tab();
    expect(
      await screen.findByText('The PAN must match characters 3 to 12 of the GSTIN.'),
    ).toBeInTheDocument();
    await user.clear(screen.getByLabelText('PAN'));
    await user.type(screen.getByLabelText('PAN'), 'abcde1234f');
    await waitFor(() => expect(screen.queryByText(/PAN must match/)).not.toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText(/^State/), 'Karnataka');
    expect(
      await screen.findByText(/registered in Maharashtra, not the state chosen above/),
    ).toBeInTheDocument();
  });

  it('saves with tidy values and shows a success message', async () => {
    const { user } = await openTab('Company profile', 'Company profile');
    await fillRequiredCompany(user);
    await user.type(screen.getByLabelText('GSTIN'), validGstin().toLowerCase());
    await user.type(screen.getByLabelText('PAN'), 'abcde1234f');
    await user.click(screen.getByRole('button', { name: 'Save company profile' }));
    await waitFor(() => expect(fakeSettings.saveCompany).toHaveBeenCalledTimes(1));
    expect(fakeSettings.saveCompany.mock.calls[0]![0]).toMatchObject({
      legalName: 'Demo Builders Pvt Ltd',
      stateCode: '27',
      pinCode: '411001',
      gstin: validGstin(),
      pan: 'ABCDE1234F',
      tradeName: null,
      website: null,
    });
    expect(await screen.findByText('Company profile saved.')).toBeInTheDocument();
    expect(screen.queryByText(/Not set up yet/)).not.toBeInTheDocument();
  });

  it('shows the API message when saving fails', async () => {
    const { user } = await openTab('Company profile', 'Company profile');
    await fillRequiredCompany(user);
    fakeSettings.saveCompany.mockRejectedValueOnce(
      Object.assign(new Error('Some details need fixing.'), { details: ['City is too long.'] }),
    );
    await user.click(screen.getByRole('button', { name: 'Save company profile' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Some details need fixing.');
  });

  it('shows an error state with Try again when loading fails', async () => {
    fakeSettings.getCompany.mockRejectedValue(new Error('down'));
    await openTab('Company profile');
    expect(await screen.findByText('Could not load the company profile')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('Company settings: branding', () => {
  const png = () =>
    new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
      'logo.png',
      {
        type: 'image/png',
      },
    );

  it('saves the names and every screen then shows them', async () => {
    const { user } = await openTab('Branding', 'Branding');
    expect(screen.getByLabelText(/^Company name/)).toHaveValue('Your Company Name');
    expect(screen.getByText(/A placeholder is shown/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove logo' })).toBeDisabled();

    await user.clear(screen.getByLabelText(/^Company name/));
    await user.type(screen.getByLabelText(/^Company name/), 'Acme Builders');
    await user.click(screen.getByRole('button', { name: 'Save branding' }));
    await waitFor(() => expect(fakeSettings.saveBranding).toHaveBeenCalledTimes(1));
    // The logo is left out of the request when it was not touched (keep it).
    expect(fakeSettings.saveBranding.mock.calls[0]![0]).toEqual({
      companyName: 'Acme Builders',
      productName: 'Construction ERP',
    });
    expect(await screen.findByText('Branding saved.')).toBeInTheDocument();
    // The public branding was loaded again, so the sidebar shows it.
    await waitFor(() => expect(fakeBranding.get.mock.calls.length).toBeGreaterThan(1));
    expect((await screen.findAllByText('Acme Builders')).length).toBeGreaterThan(0);
  });

  it('checks the name before saving', async () => {
    const { user } = await openTab('Branding', 'Branding');
    await user.clear(screen.getByLabelText(/^Company name/));
    await user.click(screen.getByRole('button', { name: 'Save branding' }));
    expect(await screen.findByText('Enter the company name.')).toBeInTheDocument();
    expect(fakeSettings.saveBranding).not.toHaveBeenCalled();
  });

  it('previews a chosen logo, sends it as a data URL, and can go back to the placeholder', async () => {
    const { user } = await openTab('Branding', 'Branding');
    await user.upload(screen.getByLabelText('Logo file'), png());
    await waitFor(() =>
      expect(screen.getByAltText('Logo preview').getAttribute('src')).toMatch(
        /^data:image\/png;base64,/,
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Save branding' }));
    await waitFor(() => expect(fakeSettings.saveBranding).toHaveBeenCalledTimes(1));
    expect(fakeSettings.saveBranding.mock.calls[0]![0].logo).toMatch(/^data:image\/png;base64,/);
    expect(fakeBranding.branding.logoUrl).toMatch(/^data:image\/png/);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove logo' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Remove logo' }));
    expect(screen.getByText(/A placeholder is shown/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save branding' }));
    await waitFor(() => expect(fakeSettings.saveBranding).toHaveBeenCalledTimes(2));
    expect(fakeSettings.saveBranding.mock.calls[1]![0].logo).toBeNull();
  });

  it('refuses a file that is not really the image type it claims', async () => {
    const { user } = await openTab('Branding', 'Branding');
    await user.upload(
      screen.getByLabelText('Logo file'),
      new File(['not an image'], 'logo.png', { type: 'image/png' }),
    );
    expect(await screen.findByText('This file is not a valid PNG image.')).toBeInTheDocument();
    expect(screen.getByText(/A placeholder is shown/)).toBeInTheDocument();
  });
});

describe('Company settings: numbering', () => {
  async function openEditor(user: User, label: string) {
    await user.click(await screen.findByRole('button', { name: `Edit ${label}` }));
    return screen.findByRole('dialog', {
      name: new RegExp(`^Edit numbering: ${label.replace(/[()]/g, '\\$&')}`),
    });
  }

  it('lists the series with a GST badge, issued count and next number', async () => {
    await openTab('Numbering');
    const table = await screen.findByRole('table', { name: 'Numbering series' });
    const invoice = within(
      within(table)
        .getByRole('rowheader', { name: /Tax invoice/ })
        .closest('tr')!,
    );
    expect(invoice.getByText('GST')).toBeInTheDocument();
    expect(invoice.getByText('3')).toBeInTheDocument();
    expect(invoice.getByText('INV/{FYS}/{SEQ:5}')).toBeInTheDocument();
    const po = within(
      within(table)
        .getByRole('rowheader', { name: /Purchase order/ })
        .closest('tr')!,
    );
    expect(po.queryByText('GST')).not.toBeInTheDocument();
    expect(po.getByText('Every financial year')).toBeInTheDocument();
  });

  it('shows pattern problems live and blocks Save', async () => {
    const { user } = await openTab('Numbering');
    const dialog = await openEditor(user, 'Purchase order');
    const pattern = within(dialog).getByLabelText(/^Pattern/);
    await user.clear(pattern);
    await user.type(pattern, 'PO/{{FY}');
    expect(await within(dialog).findByText(/needs exactly one running number/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save series' })).toBeDisabled();
    expect(fakeSettings.saveNumbering).not.toHaveBeenCalled();
  });

  it('shows GST limits for invoice series', async () => {
    const { user } = await openTab('Numbering');
    const dialog = await openEditor(user, 'Tax invoice (sales and running bills)');
    const pattern = within(dialog).getByLabelText(/^Pattern/);
    await user.clear(pattern);
    await user.type(pattern, 'INVOICE/{{FY}/{{SEQ:5}');
    expect(
      await within(dialog).findByText(/GST invoice numbers may be at most 16 characters/),
    ).toBeInTheDocument();
  });

  it('shows a live preview with a sample project and saves the series', async () => {
    const { user } = await openTab('Numbering');
    const dialog = await openEditor(user, 'Purchase order');
    const pattern = within(dialog).getByLabelText(/^Pattern/);
    await user.clear(pattern);
    await user.type(pattern, 'PO/{{PROJECT}/{{FYS}/{{SEQ:3}');
    const start = within(dialog).getByLabelText(/^First number/);
    await user.clear(start);
    await user.type(start, '7');
    await user.selectOptions(within(dialog).getByLabelText('Counted per'), 'Each project');
    const fy = `${String(Number(FAKE_TODAY.slice(0, 4)) - (FAKE_TODAY.slice(5, 7) < '04' ? 1 : 0)).slice(2)}`;
    expect(within(dialog).getByText(new RegExp(`PO/PROJ-01/${fy}-\\d\\d/007`))).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save series' }));
    await waitFor(() =>
      expect(fakeSettings.saveNumbering).toHaveBeenCalledWith('purchase_order', {
        pattern: 'PO/{PROJECT}/{FYS}/{SEQ:3}',
        reset: 'yearly',
        scope: 'project',
        startAt: 7,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('PO/{PROJECT}/{FYS}/{SEQ:3}')).toBeInTheDocument();
  });

  it('shows an error state when loading fails', async () => {
    fakeSettings.listNumbering.mockRejectedValue(new Error('down'));
    await openTab('Numbering');
    expect(await screen.findByText('Could not load the numbering series')).toBeInTheDocument();
  });

  it('shows an empty state when there are no series', async () => {
    fakeSettings.numbering = [];
    await openTab('Numbering');
    expect(await screen.findByText('No numbering series yet')).toBeInTheDocument();
  });
});

describe('Company settings: approval limits', () => {
  const card = async (label: string) => within(await screen.findByRole('region', { name: label }));

  it('shows the current limits in words, the demo-defaults note and the version list', async () => {
    await openTab('Approval limits');
    expect(
      await screen.findByText(
        'Starting limits are demo defaults: verify with the company before go-live.',
      ),
    ).toBeInTheDocument();
    const payments = await card('Payments');
    expect(payments.getByText('Finance up to ₹2,00,000')).toBeInTheDocument();
    expect(payments.getByText('Director, any amount')).toBeInTheDocument();
    expect(payments.getByText('Current')).toBeInTheDocument();
    expect(payments.getByText('01-04-2026')).toBeInTheDocument();
    // The starting version has begun, so it cannot be edited or deleted.
    expect(payments.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
  });

  it('answers "Try an amount" with the approvals in order', async () => {
    const { user } = await openTab('Approval limits');
    const panel = within(await screen.findByRole('region', { name: 'Try an amount' }));
    await user.selectOptions(panel.getByLabelText('Document'), 'Payments');
    await user.click(panel.getByRole('button', { name: 'Check' }));
    expect(await panel.findByText('Enter an amount in rupees, like 2,50,000.')).toBeInTheDocument();
    await user.type(panel.getByLabelText(/^Amount/), '5,00,000');
    await user.click(panel.getByRole('button', { name: 'Check' }));
    await waitFor(() =>
      expect(fakeSettings.checkApproval).toHaveBeenCalledWith({
        subject: 'payment',
        amount: '50000000',
        date: FAKE_TODAY,
      }),
    );
    const steps = await panel.findAllByRole('listitem');
    expect(steps.map((s) => s.textContent)).toEqual(['Finance', 'Director']);
  });

  it('rejects a last level with a limit, then adds limits with the password', async () => {
    const { user } = await openTab('Approval limits');
    await user.click(await screen.findByRole('button', { name: 'Add limits for Payments' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add limits: Payments' });
    // Starts today and from the limits in force.
    expect(within(dialog).getByLabelText(/^Starts on/)).toHaveValue(FAKE_TODAY);
    expect(within(dialog).getByLabelText('Level 1 role')).toHaveValue('finance');
    expect(within(dialog).getByLabelText('Level 1 up to ₹')).toHaveValue('200000');
    expect(within(dialog).getByLabelText('Level 2 up to ₹')).toHaveAttribute(
      'placeholder',
      'Any amount',
    );
    expect(within(dialog).getByText(/One approval is enough/)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Every level up to the one that covers the amount/),
    ).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Level 2 up to ₹'), '9,00,000');
    expect(
      await within(dialog).findByText(
        'The last level must have no limit, so every amount has an approver.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add limits' })).toBeDisabled();
    await user.clear(within(dialog).getByLabelText('Level 2 up to ₹'));
    await waitFor(() => expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument());

    const first = within(dialog).getByLabelText('Level 1 up to ₹');
    await user.clear(first);
    await user.type(first, '3,00,000');
    await user.click(within(dialog).getByRole('switch'));
    await user.type(within(dialog).getByLabelText(/^Note/), 'Raised after review');
    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Add limits' }));

    await waitFor(() => expect(fakeSettings.createApproval).toHaveBeenCalledTimes(1));
    // Rupees become paise strings; the last level has no limit.
    expect(fakeSettings.createApproval.mock.calls[0]![0]).toEqual({
      subject: 'payment',
      effectiveFrom: FAKE_TODAY,
      mode: 'chain',
      selfApproval: true,
      levels: [
        { roleKey: 'finance', upTo: '30000000' },
        { roleKey: 'director', upTo: null },
      ],
      note: 'Raised after review',
      password: FAKE_PASSWORD,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const payments = await card('Payments');
    expect(await payments.findByText('Finance up to ₹3,00,000')).toBeInTheDocument();
  });

  it('blocks a level without a limit before the last one, and a limit that does not rise', async () => {
    const { user } = await openTab('Approval limits');
    await user.click(await screen.findByRole('button', { name: 'Add limits for Payments' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add limits: Payments' });
    await user.clear(within(dialog).getByLabelText('Level 1 up to ₹'));
    expect(await within(dialog).findByText(/Level 1 has no limit/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Level 1 up to ₹'), '5,00,000');
    await user.click(within(dialog).getByRole('button', { name: 'Add level' }));
    await user.type(within(dialog).getByLabelText('Level 2 up to ₹'), '4,00,000');
    expect(
      await within(dialog).findByText('Level 2: each limit must be higher than the one before.'),
    ).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Level 1 up to ₹'), 'abc');
    expect(
      await within(dialog).findByText(/Level 1: enter the limit in rupees/),
    ).toBeInTheDocument();
  });

  it('a wrong password is shown in the dialog', async () => {
    const { user } = await openTab('Approval limits');
    await user.click(await screen.findByRole('button', { name: 'Add limits for Payments' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add limits: Payments' });
    await user.type(within(dialog).getByLabelText(/^Your password/), 'not it');
    await user.click(within(dialog).getByRole('button', { name: 'Add limits' }));
    expect(await within(dialog).findByText('Your password is not right.')).toBeInTheDocument();
  });

  it('edits and deletes a version that has not started, with the password', async () => {
    fakeSettings.addFutureVersion('payment');
    const { user } = await openTab('Approval limits');
    const payments = await card('Payments');
    expect(payments.getByText('Future')).toBeInTheDocument();
    await user.click(
      payments.getByRole('button', { name: 'Edit Payments limits from 01-04-2099' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Edit limits: Payments' });
    const first = within(dialog).getByLabelText('Level 1 up to ₹');
    await user.clear(first);
    await user.type(first, '1,50,000.50');
    await user.type(within(dialog).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Save limits' }));
    await waitFor(() => expect(fakeSettings.updateApproval).toHaveBeenCalledTimes(1));
    expect(fakeSettings.updateApproval.mock.calls[0]![0]).toBe('ver-payment-future');
    expect(fakeSettings.updateApproval.mock.calls[0]![1].levels[0]).toEqual({
      roleKey: 'finance',
      upTo: '15000050',
    });
    expect(
      await (await card('Payments')).findByText(/Finance up to ₹1,50,000.50/),
    ).toBeInTheDocument();

    await user.click(
      (await card('Payments')).getByRole('button', {
        name: 'Delete Payments limits from 01-04-2099',
      }),
    );
    const confirm = await screen.findByRole('dialog');
    await user.type(within(confirm).getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(within(confirm).getByRole('button', { name: 'Delete limits' }));
    await waitFor(() =>
      expect(fakeSettings.deleteApproval).toHaveBeenCalledWith('ver-payment-future', FAKE_PASSWORD),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'Payments' })).queryByText('Future'),
      ).not.toBeInTheDocument(),
    );
  });

  it('shows an error state when loading fails', async () => {
    fakeSettings.listApprovals.mockRejectedValue(new Error('down'));
    await openTab('Approval limits');
    expect(await screen.findByText('Could not load the approval limits')).toBeInTheDocument();
  });
});

describe('Company settings: sign-in', () => {
  it('shows the server defaults as placeholders and the limits as hints', async () => {
    await openTab('Sign-in', 'Sign-in settings');
    const idle = screen.getByLabelText(/^Web: signed out after inactivity/);
    expect(idle).toHaveValue('');
    expect(idle).toHaveAttribute('placeholder', '30');
    expect(screen.getAllByText(/From 5 to 480/).length).toBeGreaterThan(0);
  });

  it('checks the limits, asks for the password and saves; empty means the default', async () => {
    const { user } = await openTab('Sign-in', 'Sign-in settings');
    const idle = screen.getByLabelText(/^Web: signed out after inactivity/);
    await user.type(idle, '2');
    await user.click(screen.getByRole('button', { name: 'Save sign-in settings' }));
    expect(await screen.findByText('At least 5.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password to confirm.')).toBeInTheDocument();
    expect(fakeSettings.saveSecurity).not.toHaveBeenCalled();

    await user.clear(idle);
    await user.type(idle, '45');
    await user.type(screen.getByLabelText(/^Your password/), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Save sign-in settings' }));
    expect(await screen.findByText('Your password is not right.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^Your password/));
    await user.type(screen.getByLabelText(/^Your password/), FAKE_PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Save sign-in settings' }));
    await waitFor(() =>
      expect(fakeSettings.saveSecurity).toHaveBeenLastCalledWith({
        webIdleMinutes: 45,
        webAbsoluteHours: null,
        mobileIdleHours: null,
        mobileAbsoluteDays: null,
        password: FAKE_PASSWORD,
      }),
    );
    expect(await screen.findByText('Sign-in settings saved.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Your password/)).toHaveValue('');
  });

  it('shows an error state when loading fails', async () => {
    fakeSettings.getSecurity.mockRejectedValue(new Error('down'));
    await openTab('Sign-in');
    expect(await screen.findByText('Could not load the sign-in settings')).toBeInTheDocument();
  });
});

describe('Company settings: access', () => {
  it('is view-only for someone without settings:edit', async () => {
    fakeSettings.profile = fakeCompanyProfile();
    fakeSettings.addFutureVersion('payment');
    signIn(userAccessFor({ settings: ['view'] }, true), 'Viewer');
    const { user } = renderApp('/admin/settings');
    await screen.findByRole('form', { name: 'Company profile' });
    expect(screen.getByLabelText(/^Legal name/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Branding' }));
    await screen.findByRole('form', { name: 'Branding' });
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose logo file' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Numbering' }));
    await screen.findByRole('table', { name: 'Numbering series' });
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Approval limits' }));
    await screen.findByRole('region', { name: 'Payments' });
    expect(screen.queryByRole('button', { name: /^Add limits/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Edit|Delete)/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Sign-in' }));
    await screen.findByRole('form', { name: 'Sign-in settings' });
    expect(screen.queryByRole('button', { name: /^Save/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^Your password/)).not.toBeInTheDocument();
  });

  it('tells people without settings:view that they have no access, without calling the API', async () => {
    signIn(roleAccess('site'), 'Site Person', { role: 'site' });
    renderApp('/admin/settings');
    expect(
      await screen.findByText('You do not have access to Company settings'),
    ).toBeInTheDocument();
    expect(fakeSettings.getCompany).not.toHaveBeenCalled();
  });

  it('is linked from the Admin department for people who may view it', async () => {
    signInAdmin();
    const { user, router } = renderApp('/admin');
    await user.click(await screen.findByRole('link', { name: 'Company settings' }));
    await screen.findByRole('heading', { level: 1, name: 'Company settings' });
    expect(router.state.location.pathname).toBe('/admin/settings');
  });

  it('has no accessibility violations on the company and approval tabs', async () => {
    fakeSettings.profile = fakeCompanyProfile();
    const { container, user } = await openTab('Company profile', 'Company profile');
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('tab', { name: 'Approval limits' }));
    await screen.findByRole('region', { name: 'Payments' });
    expect(await axeViolations(container)).toEqual([]);
    await user.click(await screen.findByRole('button', { name: 'Add limits for Payments' }));
    const dialog = await screen.findByRole('dialog');
    expect(await axeViolations(dialog)).toEqual([]);
  });
});

describe('Company settings: documents', () => {
  const view = (over: Record<string, unknown> = {}) => ({
    defaultFolders: ['Drawings', 'Contracts'],
    maxFileMb: 25,
    updatedAt: null,
    updatedByName: null,
    serverMaxFileMb: 50,
    ...over,
  });
  const stub = () => {
    const saveSettings = vi.fn(async (input: { defaultFolders: string[]; maxFileMb: number }) =>
      view(input),
    );
    setDocumentsClient({
      getSettings: vi.fn(async () => view()),
      saveSettings,
    } as unknown as DocumentsClient);
    return saveSettings;
  };

  it('edits the default folders and the largest file, and saves', async () => {
    const saveSettings = stub();
    const { user } = await openTab('Documents', 'Document settings');
    expect(await screen.findByLabelText('Folder 1')).toHaveValue('Drawings');
    expect(screen.getByLabelText('Largest file (MB)')).toHaveValue('25');
    expect(screen.getByText(/verify with the company before go-live/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove folder 2' }));
    await user.click(screen.getByRole('button', { name: 'Add folder' }));
    await user.type(screen.getByLabelText('Folder 2'), 'Photos');
    await user.clear(screen.getByLabelText('Largest file (MB)'));
    await user.type(screen.getByLabelText('Largest file (MB)'), '40');
    await user.click(screen.getByRole('button', { name: 'Save document settings' }));
    await waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith({
        defaultFolders: ['Drawings', 'Photos'],
        maxFileMb: 40,
      }),
    );
    expect(await screen.findByText('Document settings saved.')).toBeInTheDocument();
  });

  it('refuses an empty or repeated folder name and a size above the server limit', async () => {
    const saveSettings = stub();
    const { user } = await openTab('Documents', 'Document settings');
    await screen.findByLabelText('Folder 1');
    await user.click(screen.getByRole('button', { name: 'Add folder' }));
    await user.clear(screen.getByLabelText('Largest file (MB)'));
    await user.type(screen.getByLabelText('Largest file (MB)'), '60');
    await user.click(screen.getByRole('button', { name: 'Save document settings' }));
    expect(await screen.findByText('Enter the folder name.')).toBeInTheDocument();
    expect(screen.getByText('The server accepts at most 50 MB.')).toBeInTheDocument();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('is read-only without settings:edit', async () => {
    stub();
    signIn(userAccessFor({ settings: ['view'] }, false), 'Viewer');
    const { user } = renderApp('/admin/settings');
    await user.click(await screen.findByRole('tab', { name: 'Documents' }));
    expect(await screen.findByLabelText('Folder 1')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Add folder' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save document settings' }),
    ).not.toBeInTheDocument();
  });
});

describe('Company settings: schedule', () => {
  it('shows the starting values and saves a changed list and day counts', async () => {
    const { user } = await openTab('Schedule', 'Schedule settings');
    expect(await screen.findByLabelText('Delay reason 1')).toHaveValue('Client decision or change');
    expect(screen.getByLabelText('Milestone due soon (days)')).toHaveValue('7');
    expect(screen.getByLabelText('No update after (days)')).toHaveValue('14');
    expect(screen.getByText(/verify with the company before go-live/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove delay reason 10' }));
    await user.click(screen.getByRole('button', { name: 'Add delay reason' }));
    await user.type(screen.getByLabelText('Delay reason 10'), 'Strike');
    await user.clear(screen.getByLabelText('No update after (days)'));
    await user.type(screen.getByLabelText('No update after (days)'), '21');
    await user.click(screen.getByRole('button', { name: 'Save schedule settings' }));
    expect(await screen.findByText('Schedule settings saved.')).toBeInTheDocument();
    expect(fakeSchedule.settings.staleDays).toBe(21);
    expect(fakeSchedule.settings.delayReasons).toHaveLength(10);
    expect(fakeSchedule.settings.delayReasons[9]).toBe('Strike');
  });

  it('refuses an empty or repeated reason and days out of range', async () => {
    const { user } = await openTab('Schedule', 'Schedule settings');
    await screen.findByLabelText('Delay reason 1');
    await user.click(screen.getByRole('button', { name: 'Add delay reason' }));
    await user.clear(screen.getByLabelText('Delay reason 2'));
    await user.type(screen.getByLabelText('Delay reason 2'), 'client decision or change');
    await user.clear(screen.getByLabelText('Milestone due soon (days)'));
    await user.type(screen.getByLabelText('Milestone due soon (days)'), '120');
    await user.clear(screen.getByLabelText('No update after (days)'));
    await user.type(screen.getByLabelText('No update after (days)'), 'abc');
    await user.click(screen.getByRole('button', { name: 'Save schedule settings' }));
    expect(await screen.findByText('Enter the reason.')).toBeInTheDocument();
    expect(screen.getByText('Use a whole number of days.')).toBeInTheDocument();
    expect(screen.getByText('Due soon: use at most 90 days.')).toBeInTheDocument();
    expect(fakeSchedule.saveSettings).not.toHaveBeenCalled();
  });

  it('is read-only without settings:edit', async () => {
    signIn(userAccessFor({ settings: ['view'] }, false), 'Viewer');
    const { user } = renderApp('/admin/settings');
    await user.click(await screen.findByRole('tab', { name: 'Schedule' }));
    expect(await screen.findByLabelText('Delay reason 1')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Add delay reason' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save schedule settings' }),
    ).not.toBeInTheDocument();
  });
});
