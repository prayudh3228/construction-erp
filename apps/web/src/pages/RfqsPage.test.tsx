import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { showMasterProjects } from '@/test/fake-indents';
import { P_ACTIVE } from '@/test/fake-project-master';
import { fakeRfqs } from '@/test/fake-rfqs';
import { currentUrl, renderApp } from '@/test/render-app';

function open(access = roleAccess('purchase')) {
  showMasterProjects();
  signIn(access, 'Purchase User');
  return renderApp('/rfqs');
}

describe('RFQs list', () => {
  it('lists RFQs with their status and quotes received', async () => {
    const sent = fakeRfqs.seed({
      number: 'RFQ/2026-27/0001',
      status: 'sent',
      vendors: ['Demo Cement Traders', 'Demo Hardware Store'],
    });
    fakeRfqs.seedQuote(sent, 'Demo Cement Traders', ['500000', '40000']);
    open();
    const table = await screen.findByRole('table', { name: 'RFQs' });
    const row = await within(table).findByRole('row', { name: /RFQ\/2026-27\/0001/ });
    expect(within(row).getByText('Out for quotes')).toBeInTheDocument();
    expect(within(row).getByText('1 of 2')).toBeInTheDocument();
  });

  it('starts an RFQ from approved indent lines and opens it', async () => {
    const { user, router } = open();
    await user.click(await screen.findByRole('button', { name: 'New RFQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'New RFQ' });
    await user.selectOptions(within(dialog).getByLabelText(/^Project/), P_ACTIVE);
    await user.type(within(dialog).getByLabelText(/^Title/), 'Blocks for A1');
    await user.click(await within(dialog).findByRole('checkbox', { name: /AAC blocks/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Demo Cement Traders/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Start RFQ' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Draft RFQ' })).toBeInTheDocument();
    expect(currentUrl(router)).toMatch(/^\/rfqs\/rfq-/);
    expect(fakeRfqs.create).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: P_ACTIVE, indentLineIds: ['il-1'] }),
    );
  });

  it('needs a title before starting', async () => {
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'New RFQ' }));
    const dialog = await screen.findByRole('dialog', { name: 'New RFQ' });
    await user.selectOptions(within(dialog).getByLabelText(/^Project/), P_ACTIVE);
    await user.click(within(dialog).getByRole('button', { name: 'Start RFQ' }));
    await waitFor(() => expect(within(dialog).getAllByText(/title/i).length).toBeGreaterThan(1));
    expect(fakeRfqs.create).not.toHaveBeenCalled();
  });

  it('is view-only for the Director: no New RFQ', async () => {
    fakeRfqs.seed({ number: 'RFQ/2026-27/0001', status: 'sent', vendors: ['Demo Cement Traders'] });
    open(roleAccess('director'));
    await screen.findByRole('row', { name: /RFQ\/2026-27\/0001/ });
    expect(screen.queryByRole('button', { name: 'New RFQ' })).not.toBeInTheDocument();
  });

  it('says so when the role has no access', async () => {
    open(roleAccess('site'));
    expect(await screen.findByText('You do not have access to RFQs')).toBeInTheDocument();
    expect(fakeRfqs.list).not.toHaveBeenCalled();
  });

  it('has no axe violations', async () => {
    fakeRfqs.seed({ number: 'RFQ/2026-27/0001', status: 'sent', vendors: ['Demo Cement Traders'] });
    const { container } = open();
    await screen.findByRole('row', { name: /RFQ\/2026-27\/0001/ });
    expect(await axeViolations(container)).toEqual([]);
  });
});
