import { userAccessFor } from '@erp/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axeViolations } from '@/test/axe';
import { fakeDocuments } from '@/test/fake-documents';
import { roleAccess, signIn } from '@/test/fake-auth';
import { P_ACTIVE } from '@/test/fake-project-master';
import { renderApp } from '@/test/render-app';

type Access = Parameters<typeof signIn>[0];

const pdf = (name = 'site-plan.pdf', body = 'plan one') =>
  new File([`%PDF-1.4 ${body}`], name, { type: 'application/pdf' });

async function open(access: Access = roleAccess('planning')) {
  signIn(access, 'Test User');
  const app = renderApp(`/projects/${P_ACTIVE}`);
  await app.user.click(await screen.findByRole('tab', { name: 'Documents' }));
  await screen.findByRole('navigation', { name: 'Folders' });
  return app;
}

const folders = () => screen.getByRole('navigation', { name: 'Folders' });
const folderButton = (name: string) =>
  within(folders()).getByRole('button', { name: new RegExp(`^${name}`) });

async function seedFile(folder = 'Drawings', file = pdf()) {
  const f = fakeDocuments.folderByName(P_ACTIVE, folder);
  return fakeDocuments.upload({ projectId: P_ACTIVE, folderId: f.id }, file);
}

describe('Project page: Documents tab', () => {
  it('lists the default folders with their file counts', async () => {
    await seedFile('Drawings');
    const { user } = await open();
    for (const name of ['Tender and intake', 'Drawings', 'Site photos', 'Correspondence']) {
      expect(folderButton(name)).toBeInTheDocument();
    }
    expect(folderButton('Drawings')).toHaveTextContent('Files: 1');
    expect(screen.getByText('No files in this folder')).toBeInTheDocument();
    await user.click(folderButton('Drawings'));
    expect(await screen.findByRole('button', { name: 'Details of site-plan' })).toBeInTheDocument();
    expect(screen.getByText('site-plan.pdf')).toBeInTheDocument();
    expect(screen.getByText('v1')).toBeInTheDocument();
  });

  it('shows an access message without documents view', async () => {
    signIn(userAccessFor({ projects: ['view'] }, true), 'Test User');
    const app = renderApp(`/projects/${P_ACTIVE}`);
    await app.user.click(await screen.findByRole('tab', { name: 'Documents' }));
    expect(await screen.findByText('You do not have access to Documents')).toBeInTheDocument();
    await app.user.click(screen.getByRole('tab', { name: 'BOQ' }));
    expect(await screen.findByText('You do not have access to Documents')).toBeInTheDocument();
  });

  it('uploads a PDF into the chosen folder', async () => {
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(screen.getByRole('button', { name: 'Upload file' }));
    const dialog = await screen.findByRole('dialog', { name: 'Upload a file' });
    await user.upload(within(dialog).getByLabelText(/^File/), pdf());
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Upload' })).toBeEnabled(),
    );
    await user.type(within(dialog).getByLabelText(/^Note/), 'First issue');
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await screen.findByRole('button', { name: 'Details of site-plan' })).toBeInTheDocument();
    expect(fakeDocuments.upload).toHaveBeenCalledTimes(1);
    expect(fakeDocuments.upload.mock.calls[0]![2]).toMatchObject({ note: 'First issue' });
    expect(folderButton('Drawings')).toHaveTextContent('Files: 1');
  });

  it('refuses an .exe before sending it', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Upload file' }));
    const dialog = await screen.findByRole('dialog', { name: 'Upload a file' });
    const exe = new File(['MZ\x90\x00 program'], 'setup.exe', { type: 'application/octet-stream' });
    // The browser's accept filter is bypassed on purpose: a renamed file can still get here.
    fireEvent.change(within(dialog).getByLabelText(/^File/), { target: { files: [exe] } });
    expect(
      await within(dialog).findByText(/Files of type ".exe" are not accepted/),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Upload' })).toBeDisabled();
    expect(fakeDocuments.upload).not.toHaveBeenCalled();
  });

  it('refuses a file that is not what its name says', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Upload file' }));
    const dialog = await screen.findByRole('dialog', { name: 'Upload a file' });
    const fake = new File(['just text'], 'drawing.pdf', { type: 'application/pdf' });
    await user.upload(within(dialog).getByLabelText(/^File/), fake);
    expect(await within(dialog).findByText(/not a real \.pdf file/)).toBeInTheDocument();
  });

  it('warns when the same contents are already kept', async () => {
    await seedFile('Drawings', pdf('first.pdf', 'same bytes'));
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(screen.getByRole('button', { name: 'Upload file' }));
    const dialog = await screen.findByRole('dialog', { name: 'Upload a file' });
    await user.upload(within(dialog).getByLabelText(/^File/), pdf('second.pdf', 'same bytes'));
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Upload' })).toBeEnabled(),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await screen.findByText(/has the same contents as "first"/)).toBeInTheDocument();
  });

  it('renames a file and moves it to another folder', async () => {
    await seedFile('Drawings');
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(await screen.findByRole('button', { name: 'Rename or move site-plan' }));
    const dialog = await screen.findByRole('dialog', { name: /Rename or move/ });
    const title = within(dialog).getByLabelText(/^Title/);
    await user.clear(title);
    await user.type(title, 'Ground floor plan');
    await user.selectOptions(within(dialog).getByLabelText('Folder'), 'Correspondence');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fakeDocuments.update).toHaveBeenCalledTimes(1));
    expect(fakeDocuments.update.mock.calls[0]![1]).toMatchObject({ title: 'Ground floor plan' });
    // It left the Drawings folder.
    expect(await screen.findByText('No files in this folder')).toBeInTheDocument();
    await user.click(folderButton('Correspondence'));
    expect(
      await screen.findByRole('button', { name: 'Details of Ground floor plan' }),
    ).toBeInTheDocument();
  });

  it('tells the person when a file changed under them', async () => {
    const doc = await seedFile('Drawings');
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(await screen.findByRole('button', { name: 'Rename or move site-plan' }));
    const dialog = await screen.findByRole('dialog', { name: /Rename or move/ });
    fakeDocuments.touch(doc.id);
    await user.type(within(dialog).getByLabelText(/^Title/), ' v2');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /Someone else changed this file/,
    );
    expect(within(dialog).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('adds a version and downloads an earlier one from the details', async () => {
    await seedFile('Drawings');
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(await screen.findByRole('button', { name: 'New version of site-plan' }));
    const dialog = await screen.findByRole('dialog', { name: /New version of site-plan/ });
    await user.upload(within(dialog).getByLabelText(/^File/), pdf('site-plan-r2.pdf', 'plan two'));
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Upload version' })).toBeEnabled(),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Upload version' }));
    expect(await screen.findByText('v2')).toBeInTheDocument();
    expect(fakeDocuments.addVersion.mock.calls[0]![2]).toEqual(expect.any(String));

    await user.click(screen.getByRole('button', { name: 'Details of site-plan' }));
    const details = await screen.findByRole('dialog', { name: 'site-plan' });
    await user.click(
      await within(details).findByRole('button', { name: 'Download version 1 of site-plan' }),
    );
    expect(fakeDocuments.download).toHaveBeenCalledWith(expect.any(String), 'site-plan.pdf', 1);
    expect(within(details).getByText('site-plan-r2.pdf')).toBeInTheDocument();
  });

  it('deletes a file and restores it from Deleted files', async () => {
    await seedFile('Drawings');
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(await screen.findByRole('button', { name: 'Delete site-plan' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete site-plan?' });
    expect(confirm).toHaveTextContent('can be restored');
    await user.click(within(confirm).getByRole('button', { name: 'Delete file' }));
    expect(await screen.findByText('No files in this folder')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Deleted files' }));
    expect(await screen.findByRole('button', { name: 'Restore site-plan' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore site-plan' }));
    expect(await screen.findByText('No deleted files')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deleted files' }));
    expect(await screen.findByRole('button', { name: 'Details of site-plan' })).toBeInTheDocument();
  });

  it('searches the whole project, not only the open folder', async () => {
    await seedFile('Drawings', pdf('tower-section.pdf', 'a'));
    await seedFile('Correspondence', pdf('letter.pdf', 'b'));
    const { user } = await open();
    await user.type(screen.getByRole('searchbox', { name: /Search all files/ }), 'tower');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(
      await screen.findByRole('button', { name: 'Details of tower-section' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Details of letter' })).not.toBeInTheDocument();
    expect(fakeDocuments.list).toHaveBeenLastCalledWith({ projectId: P_ACTIVE, q: 'tower' });
    expect(screen.getByRole('columnheader', { name: 'Folder' })).toBeInTheDocument();
  });

  it('adds, renames and moves folders and shows the server reason when it refuses', async () => {
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    let dialog = await screen.findByRole('dialog', { name: 'New folder' });
    await user.type(within(dialog).getByLabelText(/^Folder name/), 'Structural');
    await user.click(within(dialog).getByRole('button', { name: 'Add folder' }));
    expect(
      await within(folders()).findByRole('button', { name: /^Structural/ }),
    ).toBeInTheDocument();

    // A third level is fine, a fourth is too deep.
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    dialog = await screen.findByRole('dialog', { name: 'New folder' });
    await user.type(within(dialog).getByLabelText(/^Folder name/), 'Level three');
    await user.click(within(dialog).getByRole('button', { name: 'Add folder' }));
    await within(folders()).findByRole('button', { name: /^Level three/ });
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    dialog = await screen.findByRole('dialog', { name: 'New folder' });
    await user.type(within(dialog).getByLabelText(/^Folder name/), 'Level four');
    await user.click(within(dialog).getByRole('button', { name: 'Add folder' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/at most 3 levels/);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Rename folder Level three' }));
    dialog = await screen.findByRole('dialog', { name: /Rename folder/ });
    const name = within(dialog).getByLabelText(/^Folder name/);
    await user.clear(name);
    await user.type(name, 'Details');
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(await within(folders()).findByRole('button', { name: /^Details/ })).toBeInTheDocument();
  });

  it('will not delete a folder that still has files', async () => {
    await seedFile('Drawings');
    const { user } = await open();
    await user.click(folderButton('Drawings'));
    await user.click(screen.getByRole('button', { name: 'Delete folder Drawings' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete folder Drawings?' });
    await user.click(within(confirm).getByRole('button', { name: 'Delete folder' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(/not empty/);
    // An empty one goes.
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await user.click(folderButton('Site photos'));
    await user.click(screen.getByRole('button', { name: 'Delete folder Site photos' }));
    const ok = await screen.findByRole('dialog', { name: 'Delete folder Site photos?' });
    await user.click(within(ok).getByRole('button', { name: 'Delete folder' }));
    await waitFor(() =>
      expect(
        within(folders()).queryByRole('button', { name: /^Site photos/ }),
      ).not.toBeInTheDocument(),
    );
  });

  it('lets the site role look and upload (Phase 29, A170), not change or delete', async () => {
    await seedFile('Drawings');
    const { user } = await open(roleAccess('site'));
    await user.click(folderButton('Drawings'));
    expect(await screen.findByRole('button', { name: 'Download site-plan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload file' })).toBeInTheDocument();
    for (const name of [
      'Delete site-plan',
      'New version of site-plan',
      'Rename or move site-plan',
      'Rename folder Drawings',
      'Delete folder Drawings',
      // Deleted files are for those who may delete (the API refuses the list otherwise).
      'Deleted files',
    ]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('has no accessibility violations', async () => {
    await seedFile('Drawings');
    const { user, container } = await open();
    await user.click(folderButton('Drawings'));
    await screen.findByRole('button', { name: 'Details of site-plan' });
    expect(await axeViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Upload file' }));
    await screen.findByRole('dialog', { name: 'Upload a file' });
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
