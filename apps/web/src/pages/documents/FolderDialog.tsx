import { type FolderNode } from '@erp/shared';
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
import { documentsClient, invalidateDocuments } from '@/data/documents';
import { ErrorList } from '../settings/shared';

export type FolderAction =
  | { kind: 'new'; parentId: string | null }
  | { kind: 'rename'; folder: FolderNode }
  | { kind: 'move'; folder: FolderNode };

/** New folder, rename, or move: one small form. The server's reasons (too deep, name taken) are shown as they come. */
export function FolderDialog({
  projectId,
  action,
  folders,
  onClose,
  onDone,
}: {
  projectId: string;
  action: FolderAction;
  /** Every folder of the project, flattened in display order. */
  folders: FolderNode[];
  onClose: () => void;
  onDone: (folderId: string) => void;
}) {
  const queryClient = useQueryClient();
  const current = action.kind === 'new' ? null : action.folder;
  const [name, setName] = useState(current?.name ?? '');
  const [parentId, setParentId] = useState(
    action.kind === 'new' ? (action.parentId ?? '') : (current?.parentId ?? ''),
  );
  const [submitted, setSubmitted] = useState(false);

  // A folder cannot go inside itself or one of its own folders.
  const outside = (f: FolderNode): boolean => {
    if (!current) return true;
    return f.id !== current.id && !f.path.startsWith(`${current.path} / `);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (action.kind === 'new') {
        return documentsClient().createFolder({
          projectId,
          ...(parentId ? { parentId } : {}),
          name: name.trim(),
        });
      }
      if (action.kind === 'rename') {
        return documentsClient().updateFolder(action.folder.id, { name: name.trim() });
      }
      return documentsClient().updateFolder(action.folder.id, { parentId: parentId || null });
    },
    onSuccess: async (saved) => {
      await invalidateDocuments(queryClient);
      toast.success(
        action.kind === 'new'
          ? `Folder "${saved.name}" added.`
          : action.kind === 'rename'
            ? `Folder renamed to "${saved.name}".`
            : `Folder "${saved.name}" moved.`,
      );
      onDone(saved.id);
    },
  });

  const title =
    action.kind === 'new'
      ? 'New folder'
      : action.kind === 'rename'
        ? `Rename folder ${action.folder.name}`
        : `Move folder ${action.folder.name}`;
  const nameError =
    submitted && action.kind !== 'move' && name.trim() === ''
      ? 'Enter the folder name.'
      : undefined;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {action.kind === 'move'
            ? 'Choose where the folder, with everything inside it, should go.'
            : 'Folders can go up to three levels deep.'}
        </DialogDescription>
        <form
          noValidate
          aria-label={title}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            if (action.kind !== 'move' && name.trim() === '') return;
            save.mutate();
          }}
        >
          {action.kind !== 'move' && (
            <FormField label="Folder name" required error={nameError}>
              <Input
                value={name}
                maxLength={60}
                autoComplete="off"
                onChange={(e) => {
                  save.reset();
                  setName(e.target.value);
                }}
              />
            </FormField>
          )}
          {action.kind !== 'rename' && (
            <FormField label={action.kind === 'new' ? 'Inside' : 'Move to'}>
              <NativeSelect
                value={parentId}
                onChange={(e) => {
                  save.reset();
                  setParentId(e.target.value);
                }}
              >
                <option value="">Top level</option>
                {folders.filter(outside).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.path}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          )}
          <ErrorList error={save.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {action.kind === 'new' ? 'Add folder' : action.kind === 'rename' ? 'Rename' : 'Move'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
