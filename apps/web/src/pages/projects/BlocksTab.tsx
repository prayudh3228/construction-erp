import {
  BLOCK_KINDS,
  BLOCK_KIND_LABELS,
  type ProjectBlock,
  createBlockRequestSchema,
  updateBlockRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Plus } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { DataTable } from '@/components/data-table/data-table';
import { Badge } from '@/components/ui/badge';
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
  invalidateProjectData,
  projectMasterClient,
  projectMasterKeys,
} from '@/data/project-master';
import { ErrorList, issueMap } from '../settings/shared';
import { ConfirmDialog } from './common';

type Editing = { kind: 'new' } | { kind: 'edit'; block: ProjectBlock };

export function BlocksTab({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<ProjectBlock | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const query = useQuery({
    queryKey: projectMasterKeys.blocks(projectId),
    queryFn: () => projectMasterClient().listBlocks(projectId),
  });

  const toggle = useMutation({
    mutationFn: (b: ProjectBlock) =>
      projectMasterClient().updateBlock(projectId, b.id, { active: !b.active }),
    onSuccess: () => invalidateProjectData(queryClient),
    onError: setActionError,
  });

  const columns = useMemo<ColumnDef<ProjectBlock, unknown>[]>(
    () => [
      { accessorKey: 'code', header: 'Code', enableHiding: false },
      { accessorKey: 'name', header: 'Name' },
      {
        id: 'kind',
        header: 'Kind',
        accessorFn: (b) => BLOCK_KIND_LABELS[b.kind],
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (b) => (b.active ? 'Active' : 'Switched off'),
        cell: ({ row }) => (
          <Badge tone={row.original.active ? 'success' : 'neutral'}>
            {row.original.active ? 'Active' : 'Switched off'}
          </Badge>
        ),
      },
      ...(canEdit
        ? [
            {
              id: 'actions',
              header: 'Actions',
              enableSorting: false,
              enableGlobalFilter: false,
              cell: ({ row }) => {
                const b = row.original;
                return (
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Edit block ${b.code}`}
                      onClick={() => setDialog({ kind: 'edit', block: b })}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`${b.active ? 'Switch off' : 'Switch on'} block ${b.code}`}
                      onClick={() => {
                        setActionError(null);
                        toggle.mutate(b);
                      }}
                    >
                      {b.active ? 'Switch off' : 'Switch on'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete block ${b.code}`}
                      onClick={() => setDeleting(b)}
                    >
                      Delete
                    </Button>
                  </div>
                );
              },
            } satisfies ColumnDef<ProjectBlock, unknown>,
          ]
        : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toggle.mutate is stable enough here
    [canEdit],
  );

  const addButton = canEdit ? (
    <Button onClick={() => setDialog({ kind: 'new' })}>
      <Plus aria-hidden />
      Add block
    </Button>
  ) : undefined;

  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-muted-foreground">
        Blocks are the towers, wings or phases of a project. They are optional: a project with no
        blocks works as one piece.
      </p>
      {canEdit && query.data && query.data.length > 0 && <div>{addButton}</div>}
      {actionError ? <ErrorList error={actionError} /> : null}
      <DataTable
        label="Blocks"
        columns={columns}
        data={query.data}
        getRowId={(b) => b.id}
        isLoading={query.isPending}
        error={query.isError ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search blocks…"
        empty={{
          title: 'No blocks yet',
          description: canEdit
            ? 'Add a tower, wing or phase if the project is split up.'
            : 'This project has no blocks.',
          action: addButton,
        }}
      />
      {dialog && (
        <BlockDialog projectId={projectId} editing={dialog} onClose={() => setDialog(null)} />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete block ${deleting.code}?`}
          description={`${deleting.name} will be removed from this project. A block that records already use cannot be deleted; switch it off instead.`}
          confirmLabel="Delete block"
          danger
          onClose={() => setDeleting(null)}
          run={async () => {
            await projectMasterClient().removeBlock(projectId, deleting.id);
            await invalidateProjectData(queryClient);
            toast.success(`Block ${deleting.code} deleted.`);
            setDeleting(null);
          }}
        />
      )}
    </div>
  );
}

function BlockDialog({
  projectId,
  editing,
  onClose,
}: {
  projectId: string;
  editing: Editing;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const block = editing.kind === 'edit' ? editing.block : null;
  const [code, setCode] = useState(block?.code ?? '');
  const [name, setName] = useState(block?.name ?? '');
  const [kind, setKind] = useState<string>(block?.kind ?? 'tower');
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      if (block) {
        return projectMasterClient().updateBlock(
          projectId,
          block.id,
          updateBlockRequestSchema.parse({ name, kind }),
        );
      }
      return projectMasterClient().createBlock(
        projectId,
        createBlockRequestSchema.parse({ code, name, kind }),
      );
    },
    onSuccess: async (saved) => {
      await invalidateProjectData(queryClient);
      toast.success(block ? `Block ${saved.code} saved.` : `Block ${saved.code} added.`);
      onClose();
    },
  });

  const parsed = block
    ? updateBlockRequestSchema.safeParse({ name, kind })
    : createBlockRequestSchema.safeParse({ code, name, kind });
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);
  const shown = submitted ? errors : {};

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    save.mutate();
  };

  const title = block ? `Edit block ${block.code}` : 'Add block';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {block ? 'The code cannot be changed.' : 'A short code like T1 or A-WING, and a name.'}
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label={title}>
          <FormField label="Code" required={!block} error={shown.code}>
            <Input
              value={code}
              disabled={Boolean(block)}
              autoComplete="off"
              onChange={(e) => {
                save.reset();
                setCode(e.target.value.toUpperCase());
              }}
            />
          </FormField>
          <FormField label="Name" required error={shown.name}>
            <Input
              value={name}
              onChange={(e) => {
                save.reset();
                setName(e.target.value);
              }}
            />
          </FormField>
          <FormField label="Kind" required error={shown.kind}>
            <NativeSelect value={kind} onChange={(e) => setKind(e.target.value)}>
              {BLOCK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {BLOCK_KIND_LABELS[k]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <ErrorList error={save.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {block ? 'Save block' : 'Add block'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
