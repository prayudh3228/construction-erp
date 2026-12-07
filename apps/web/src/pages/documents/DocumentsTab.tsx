import { type DocumentSummary, type FolderNode, flattenFolders, folderTree } from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FolderInput,
  FolderPlus,
  FolderX,
  PencilLine,
  Search,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useSession } from '@/app/auth';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { documentKeys, documentsClient, invalidateDocuments } from '@/data/documents';
import { ConfirmDialog } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { FileDetailsDialog, RenameMoveDialog } from './DocumentDialogs';
import { type FileActions, FilesTable } from './FilesTable';
import { type FolderAction, FolderDialog } from './FolderDialog';
import { FolderTree } from './FolderTree';
import { UploadDialog, type UploadMode } from './UploadDialog';

type View = 'files' | 'deleted';

/**
 * A project's documents: folders on the left, the files of the chosen folder on the right.
 * Search looks through the whole project; "Deleted files" lists what can be restored.
 */
export function DocumentsTab({ projectId }: { projectId: string }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const can = (a: 'create' | 'edit' | 'delete') => session?.can('documents', a) ?? false;
  const canCreate = can('create');
  const canEdit = can('edit');
  const canDelete = can('delete');

  const [folderId, setFolderId] = useState<string | null>(null);
  const [view, setView] = useState<View>('files');
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const [uploading, setUploading] = useState<UploadMode | null>(null);
  const [folderAction, setFolderAction] = useState<FolderAction | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<FolderNode | null>(null);
  const [opened, setOpened] = useState<DocumentSummary | null>(null);
  const [renaming, setRenaming] = useState<DocumentSummary | null>(null);
  const [deleting, setDeleting] = useState<DocumentSummary | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const foldersQuery = useQuery({
    queryKey: documentKeys.folders(projectId),
    queryFn: () => documentsClient().listFolders(projectId),
  });
  const tree = useMemo(() => folderTree(foldersQuery.data ?? []), [foldersQuery.data]);
  const flat = useMemo(() => flattenFolders(tree), [tree]);
  const current = flat.find((f) => f.id === folderId) ?? tree[0] ?? null;

  const params =
    view === 'deleted'
      ? { projectId, deleted: true }
      : q
        ? { projectId, q }
        : { projectId, folderId: current?.id };
  const filesQuery = useQuery({
    queryKey: documentKeys.files(params),
    queryFn: () => documentsClient().list(params),
    enabled: view === 'deleted' || q !== '' || current !== null,
  });

  const folderName = (id: string | null) => flat.find((f) => f.id === id)?.path ?? '—';

  if (!session?.can('documents', 'view')) {
    return (
      <EmptyState
        icon={<ShieldAlert aria-hidden />}
        title="You do not have access to Documents"
        description="Ask an Admin if you need it."
      />
    );
  }
  if (foldersQuery.isPending) return <LoadingState label="Loading folders…" rows={4} />;
  if (foldersQuery.isError) {
    return (
      <ErrorState
        title="Could not load the folders"
        description="Check your connection and try again."
        onRetry={() => void foldersQuery.refetch()}
        retrying={foldersQuery.isFetching}
      />
    );
  }

  const search = (e: FormEvent) => {
    e.preventDefault();
    setView('files');
    setQ(draft.trim());
  };
  const clearSearch = () => {
    setDraft('');
    setQ('');
  };

  const download = async (d: DocumentSummary) => {
    setActionError(null);
    try {
      await documentsClient().download(d.id, d.current.fileName);
    } catch (e) {
      setActionError(e);
    }
  };
  const restore = async (d: DocumentSummary) => {
    setActionError(null);
    try {
      await documentsClient().restore(d.id);
      await invalidateDocuments(queryClient);
      toast.success(`"${d.title}" restored.`);
    } catch (e) {
      setActionError(e);
    }
  };

  const actions: FileActions = {
    canEdit,
    canDelete,
    onOpen: setOpened,
    onDownload: (d) => void download(d),
    onRename: setRenaming,
    onNewVersion: (d) => setUploading({ kind: 'version', document: d }),
    onDelete: setDeleting,
    onRestore: (d) => void restore(d),
  };

  const searching = q !== '';
  const heading =
    view === 'deleted'
      ? 'Deleted files'
      : searching
        ? `Search results for "${q}"`
        : (current?.path ?? 'Files');
  const files = filesQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <form role="search" onSubmit={search} className="flex min-w-64 flex-1 gap-2">
          <Input
            type="search"
            aria-label="Search all files in this project"
            placeholder="Search all files in this project…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button type="submit" variant="outline">
            <Search aria-hidden />
            Search
          </Button>
          {searching && (
            <Button variant="ghost" onClick={clearSearch}>
              Clear search
            </Button>
          )}
        </form>
        {canDelete && (
          <Button
            variant={view === 'deleted' ? 'primary' : 'outline'}
            aria-pressed={view === 'deleted'}
            onClick={() => setView(view === 'deleted' ? 'files' : 'deleted')}
          >
            Deleted files
          </Button>
        )}
        {canCreate && (
          <Button
            onClick={() =>
              setUploading({
                kind: 'project',
                projectId,
                folders: flat,
                folderId: current?.id ?? null,
              })
            }
          >
            <Upload aria-hidden />
            Upload file
          </Button>
        )}
      </div>

      {actionError ? <ErrorList error={actionError} /> : null}

      <div className="grid gap-6 md:grid-cols-[16rem_1fr]">
        <nav aria-label="Folders" className="space-y-3">
          {tree.length > 0 ? (
            <FolderTree
              nodes={tree}
              selectedId={current?.id ?? null}
              onSelect={(id) => {
                setFolderId(id);
                setView('files');
                clearSearch();
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">This project has no folders yet.</p>
          )}
          <div className="flex flex-wrap gap-1">
            {canCreate && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setFolderAction({ kind: 'new', parentId: current?.id ?? null })}
              >
                <FolderPlus aria-hidden />
                New folder
              </Button>
            )}
            {canEdit && current && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Rename folder ${current.name}`}
                  onClick={() => setFolderAction({ kind: 'rename', folder: current })}
                >
                  <PencilLine aria-hidden />
                  Rename
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Move folder ${current.name}`}
                  onClick={() => setFolderAction({ kind: 'move', folder: current })}
                >
                  <FolderInput aria-hidden />
                  Move
                </Button>
              </>
            )}
            {canDelete && current && (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Delete folder ${current.name}`}
                onClick={() => setDeletingFolder(current)}
              >
                <FolderX aria-hidden />
                Delete
              </Button>
            )}
          </div>
        </nav>

        <section aria-label="Files" className="min-w-0 space-y-3">
          <h2 className="text-base font-semibold">{heading}</h2>
          {view === 'deleted' && (
            <p className="text-sm text-muted-foreground">
              Deleted files are kept.{' '}
              {canDelete
                ? 'Restore one to bring it back.'
                : 'Ask someone who may delete files to restore one.'}
            </p>
          )}
          {filesQuery.isPending && filesQuery.fetchStatus !== 'idle' ? (
            <LoadingState label="Loading files…" rows={3} />
          ) : filesQuery.isError ? (
            <ErrorState
              title="Could not load the files"
              description="Check your connection and try again."
              onRetry={() => void filesQuery.refetch()}
              retrying={filesQuery.isFetching}
            />
          ) : files.length === 0 ? (
            <EmptyState
              title={
                view === 'deleted'
                  ? 'No deleted files'
                  : searching
                    ? 'No files match your search'
                    : 'No files in this folder'
              }
              description={
                view === 'files' && !searching && canCreate
                  ? 'Use Upload file to add the first one.'
                  : undefined
              }
            />
          ) : (
            <FilesTable
              label={heading}
              files={files}
              deleted={view === 'deleted'}
              showFolder={searching || view === 'deleted'}
              folderName={folderName}
              actions={actions}
            />
          )}
        </section>
      </div>

      {uploading && <UploadDialog mode={uploading} onClose={() => setUploading(null)} />}
      {folderAction && (
        <FolderDialog
          projectId={projectId}
          action={folderAction}
          folders={flat}
          onClose={() => setFolderAction(null)}
          onDone={(id) => {
            setFolderId(id);
            setFolderAction(null);
          }}
        />
      )}
      {deletingFolder && (
        <ConfirmDialog
          title={`Delete folder ${deletingFolder.name}?`}
          description="Only an empty folder can be deleted. Move or delete the files and folders inside it first."
          confirmLabel="Delete folder"
          danger
          onClose={() => setDeletingFolder(null)}
          run={async () => {
            await documentsClient().removeFolder(deletingFolder.id);
            await invalidateDocuments(queryClient);
            toast.success(`Folder "${deletingFolder.name}" deleted.`);
            setDeletingFolder(null);
          }}
        />
      )}
      {opened && (
        <FileDetailsDialog
          document={opened}
          folderPath={opened.folderId ? folderName(opened.folderId) : null}
          onClose={() => setOpened(null)}
        />
      )}
      {renaming && (
        <RenameMoveDialog document={renaming} folders={flat} onClose={() => setRenaming(null)} />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.title}?`}
          description='The file moves to "Deleted files" and can be restored from there.'
          confirmLabel="Delete file"
          danger
          onClose={() => setDeleting(null)}
          run={async () => {
            await documentsClient().remove(deleting.id);
            await invalidateDocuments(queryClient);
            toast.success(`"${deleting.title}" deleted. You can restore it from Deleted files.`);
            setDeleting(null);
          }}
        />
      )}
    </div>
  );
}
