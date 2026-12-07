import { type DocumentSummary, type FolderNode, formatFileSize } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { documentKeys, documentsClient, invalidateDocuments } from '@/data/documents';
import { StaleNotice } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isDocumentStale, showInstant } from './common';

/** One file: its versions, newest first, each with its own Download. */
export function FileDetailsDialog({
  document,
  folderPath,
  onClose,
}: {
  document: DocumentSummary;
  folderPath: string | null;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: documentKeys.file(document.id),
    queryFn: () => documentsClient().get(document.id),
  });
  const [error, setError] = useState<unknown>(null);

  const download = async (versionNo: number, fileName: string) => {
    setError(null);
    try {
      await documentsClient().download(document.id, fileName, versionNo);
    } catch (e) {
      setError(e);
    }
  };

  const versions = [...(query.data?.versions ?? [])].sort((a, b) => b.versionNo - a.versionNo);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogTitle>{document.title}</DialogTitle>
        <DialogDescription>
          {folderPath ? `In ${folderPath}. ` : ''}
          {document.versionCount === 1 ? '1 version.' : `${document.versionCount} versions.`}
        </DialogDescription>
        {query.isPending && <p className="text-sm text-muted-foreground">Loading versions…</p>}
        {query.isError && <ErrorList error={query.error} />}
        {versions.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Versions of {document.title}</caption>
              <thead className="bg-surface-muted text-muted-foreground">
                <tr>
                  {['Version', 'File name', 'Size', 'Uploaded by', 'Date', 'Note', ''].map(
                    (h, i) => (
                      <th key={h || i} scope="col" className="px-3 py-2 font-medium">
                        {h || <span className="sr-only">Download</span>}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {versions.map((v) => (
                  <tr key={v.versionNo} className="align-top">
                    <td className="tabular px-3 py-2">v{v.versionNo}</td>
                    <td className="px-3 py-2 break-all">{v.fileName}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatFileSize(v.sizeBytes)}</td>
                    <td className="px-3 py-2">{v.uploadedByName ?? '—'}</td>
                    <td className="tabular px-3 py-2 whitespace-nowrap">
                      {showInstant(v.uploadedAt)}
                    </td>
                    <td className="px-3 py-2">{v.note ?? ''}</td>
                    <td className="px-3 py-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Download version ${v.versionNo} of ${document.title}`}
                        onClick={() => void download(v.versionNo, v.fileName)}
                      >
                        <Download aria-hidden />
                        Download
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ErrorList error={error} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Change a file's title and, if the project has folders to choose from, the folder it is in. */
export function RenameMoveDialog({
  document,
  folders,
  onClose,
}: {
  document: DocumentSummary;
  folders: FolderNode[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(document.title);
  const [folderId, setFolderId] = useState(document.folderId ?? '');
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: () =>
      documentsClient().update(document.id, {
        ...(title.trim() !== document.title ? { title: title.trim() } : {}),
        ...(folderId && folderId !== document.folderId ? { folderId } : {}),
        expectedUpdatedAt: document.updatedAt,
      }),
    onSuccess: async () => {
      await invalidateDocuments(queryClient);
      toast.success('File saved.');
      onClose();
    },
  });

  const titleError = submitted && title.trim() === '' ? 'Enter a title.' : undefined;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Rename or move {document.title}</DialogTitle>
        <DialogDescription>
          The file name stays as uploaded; only the title and the folder change.
        </DialogDescription>
        <form
          noValidate
          aria-label="Rename or move file"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            if (title.trim() === '') return;
            save.mutate();
          }}
        >
          <FormField label="Title" required error={titleError}>
            <Input
              value={title}
              maxLength={160}
              onChange={(e) => {
                save.reset();
                setTitle(e.target.value);
              }}
            />
          </FormField>
          <FormField label="Folder">
            <NativeSelect value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {save.error && isDocumentStale(save.error) ? (
            <StaleNotice
              what="file"
              onReload={() => {
                void invalidateDocuments(queryClient);
                onClose();
              }}
            />
          ) : (
            <ErrorList error={save.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
