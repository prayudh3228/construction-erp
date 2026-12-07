import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { meQuery } from '@/app/auth';
import { axeViolations } from '@/test/axe';
import { roleAccess, signIn } from '@/test/fake-auth';
import { fakeDocuments } from '@/test/fake-documents';
import { IntakePapers } from './IntakePapers';

const INTAKE = '77777777-7777-4777-8777-777777777777';
const pdf = (name = 'tender-notice.pdf') =>
  new File(['%PDF-1.4 notice'], name, { type: 'application/pdf' });

async function show(props: { canUpload: boolean; locked: boolean }, role = roleAccess('planning')) {
  signIn(role, 'Test User');
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await queryClient.fetchQuery(meQuery);
  const user = userEvent.setup();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <IntakePapers intakeId={INTAKE} {...props} />
    </QueryClientProvider>,
  );
  return { user, ...utils };
}

describe('IntakePapers', () => {
  it('uploads a paper and lists it', async () => {
    const { user } = await show({ canUpload: true, locked: false });
    expect(await screen.findByText('No papers yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Upload paper' }));
    const dialog = await screen.findByRole('dialog', { name: 'Upload a file' });
    // An intake's papers have no folder to choose.
    expect(within(dialog).queryByLabelText('Folder')).not.toBeInTheDocument();
    await user.upload(within(dialog).getByLabelText(/^File/), pdf());
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Upload' })).toBeEnabled(),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText('tender-notice')).toBeInTheDocument();
    expect(fakeDocuments.upload.mock.calls[0]![0]).toEqual({ intakeId: INTAKE });
    expect(screen.getByText(/tender-notice\.pdf/)).toBeInTheDocument();
  });

  it('downloads and deletes a paper', async () => {
    const paper = await fakeDocuments.upload({ intakeId: INTAKE }, pdf());
    const { user } = await show({ canUpload: true, locked: false });
    await user.click(await screen.findByRole('button', { name: 'Download tender-notice' }));
    expect(fakeDocuments.download).toHaveBeenCalledWith(paper.id, 'tender-notice.pdf');
    await user.click(screen.getByRole('button', { name: 'Delete tender-notice' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete tender-notice?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete paper' }));
    expect(await screen.findByText('No papers yet')).toBeInTheDocument();
  });

  it('is read-only once locked and says where the papers went', async () => {
    await fakeDocuments.upload({ intakeId: INTAKE }, pdf());
    const { container } = await show({ canUpload: true, locked: true });
    expect(await screen.findByText('tender-notice')).toBeInTheDocument();
    expect(
      screen.getByText(/moved to the project.s .Tender\s+and intake. folder/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload paper' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete tender-notice' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download tender-notice' })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('hides Upload without permission and Delete for the site role', async () => {
    await fakeDocuments.upload({ intakeId: INTAKE }, pdf());
    await show({ canUpload: false, locked: false }, roleAccess('site'));
    expect(await screen.findByText('tender-notice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload paper' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete tender-notice' })).not.toBeInTheDocument();
  });
});
