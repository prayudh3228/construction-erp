import {
  ALLOWED_FILE_ACCEPT,
  type DocumentSummary,
  type FolderNode,
  fileProblem,
  formatFileSize,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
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
import {
  type UploadTarget,
  documentKeys,
  documentsClient,
  invalidateDocuments,
} from '@/data/documents';
import { ErrorList, ProblemList } from '../settings/shared';
import { StaleNotice } from '../projects/common';
import { isDocumentStale, readHead } from './common';

export type UploadMode =
  /** A new file in a folder of a project (the folder can be chosen). */
  | { kind: 'project'; projectId: string; folders: FolderNode[]; folderId: string | null }
  /** A new file among an intake's papers. */
  | { kind: 'intake'; intakeId: string }
  /** A new version of a file. */
  | { kind: 'version'; document: DocumentSummary };

/** Tells the person about files that are copies of ones already kept. */
export function warnSameContent(saved: DocumentSummary): void {
  const same = saved.sameContentAs ?? [];
  if (same.length > 0) {
    toast.warning(
      `"${saved.title}" has the same contents as ${same.map((s) => `"${s.title}"`).join(', ')}. It was saved anyway.`,
    );
  }
}

/**
 * Choose a file, check its size and kind here (the server checks again), add an optional title
 * and note, send it. Used for a new file in a folder, an intake paper and a new version.
 */
export function UploadDialog({ mode, onClose }: { mode: UploadMode; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [folderId, setFolderId] = useState(mode.kind === 'project' ? (mode.folderId ?? '') : '');
  const [checking, setChecking] = useState(false);
  const [needFile, setNeedFile] = useState(false);

  const isVersion = mode.kind === 'version';
  const heading = isVersion ? `New version of ${mode.document.title}` : 'Upload a file';

  const send = useMutation({
    mutationFn: async (f: File): Promise<DocumentSummary> => {
      const options = {
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      if (mode.kind === 'version') {
        return documentsClient().addVersion(
          mode.document.id,
          f,
          mode.document.updatedAt,
          note.trim() || undefined,
        );
      }
      const target: UploadTarget =
        mode.kind === 'intake'
          ? { intakeId: mode.intakeId }
          : { projectId: mode.projectId, folderId };
      return documentsClient().upload(target, f, options);
    },
    onSuccess: async (saved) => {
      await invalidateDocuments(queryClient);
      toast.success(
        isVersion ? `Version ${saved.current.versionNo} saved.` : `"${saved.title}" uploaded.`,
      );
      warnSameContent(saved);
      onClose();
    },
  });

  const choose = async (chosen: File | undefined) => {
    send.reset();
    setNeedFile(false);
    setFile(null);
    setProblem(null);
    if (!chosen) return;
    setChecking(true);
    try {
      const limits = await queryClient.fetchQuery({
        queryKey: documentKeys.limits,
        queryFn: () => documentsClient().limits(),
        staleTime: 60_000,
      });
      const found = fileProblem(
        chosen.name,
        chosen.size,
        limits.maxFileBytes,
        await readHead(chosen),
      );
      setProblem(found);
      if (!found) setFile(chosen);
    } catch {
      // The server checks the file again, so a failed pre-check is not a reason to stop.
      setFile(chosen);
    } finally {
      setChecking(false);
    }
  };

  const noFolder = mode.kind === 'project' && folderId === '';

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{heading}</DialogTitle>
        <DialogDescription>
          {isVersion
            ? 'The earlier versions stay and can still be downloaded.'
            : 'PDF, images, drawings, Office files, CSV, text or ZIP.'}
        </DialogDescription>
        <form
          noValidate
          aria-label={heading}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!file) {
              setNeedFile(true);
              return;
            }
            setNeedFile(true);
            if (noFolder) return;
            send.mutate(file);
          }}
        >
          <FormField label="File" required hint={file ? `${formatFileSize(file.size)}` : undefined}>
            <Input
              type="file"
              accept={ALLOWED_FILE_ACCEPT}
              disabled={send.isPending}
              onChange={(e) => void choose(e.target.files?.[0])}
            />
          </FormField>
          {checking && (
            <p role="status" className="text-sm text-muted-foreground">
              Checking the file…
            </p>
          )}
          <ProblemList problems={problem ? [problem] : []} />
          {needFile && !problem && !file && <ProblemList problems={['Choose a file first.']} />}
          {mode.kind === 'project' && (
            <FormField
              label="Folder"
              required
              error={needFile && noFolder ? 'Choose a folder.' : undefined}
            >
              <NativeSelect value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                <option value="">Choose a folder…</option>
                {mode.folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.path}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          )}
          {!isVersion && (
            <FormField label="Title" hint="Optional. Leave empty to use the file name.">
              <Input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
            </FormField>
          )}
          <FormField label="Note" hint="Optional, up to 300 characters.">
            <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </FormField>
          {send.error && isDocumentStale(send.error) ? (
            <StaleNotice
              what="file"
              onReload={() => {
                void invalidateDocuments(queryClient);
                onClose();
              }}
            />
          ) : (
            <ErrorList error={send.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={send.isPending} disabled={checking || problem !== null}>
              {isVersion ? 'Upload version' : 'Upload'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
