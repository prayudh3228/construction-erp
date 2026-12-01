import {
  type CostCodeView,
  createCostCodeRequestSchema,
  updateCostCodeRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useSession } from '@/app/auth';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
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
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import {
  invalidateProjectData,
  projectMasterClient,
  projectMasterKeys,
} from '@/data/project-master';
import { ErrorList, issueMap } from '../settings/shared';
import { ConfirmDialog, Textarea } from './common';

type Dialog_ = { kind: 'new' } | { kind: 'edit'; code: CostCodeView };

/**
 * The cost code tree. With a project id: the company standard codes plus that project's own
 * (only the project's own can be changed here). Without: the company standard list, editable.
 */
export function CostCodesPanel({ projectId }: { projectId: string | null }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Dialog_ | null>(null);
  const [deleting, setDeleting] = useState<CostCodeView | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);

  const query = useQuery({
    queryKey: projectMasterKeys.costCodes(projectId ?? undefined),
    queryFn: () => projectMasterClient().listCostCodes(projectId ?? undefined),
  });

  const toggle = useMutation({
    mutationFn: (c: CostCodeView) =>
      projectMasterClient().updateCostCode(c.id, { active: !c.active }),
    onSuccess: () => invalidateProjectData(queryClient),
    onError: setActionError,
  });

  const can = (a: 'create' | 'edit' | 'delete' | 'export') =>
    session?.can('cost_codes', a) ?? false;
  const canCreate = can('create');
  const canEdit = can('edit');
  const canDelete = can('delete');
  const isOwn = (c: CostCodeView) => c.projectId === projectId;
  const showActions = (canEdit || canDelete) && (query.data ?? []).some(isOwn);

  const runExport = async () => {
    setExporting(true);
    setActionError(null);
    try {
      await projectMasterClient().exportCostCodesCsv(projectId ?? undefined);
    } catch (e) {
      setActionError(e);
    } finally {
      setExporting(false);
    }
  };

  const noun = projectId ? 'project code' : 'cost code';
  const toolbar = (
    <div className="flex flex-wrap gap-2">
      {canCreate && (
        <Button onClick={() => setDialog({ kind: 'new' })}>
          <Plus aria-hidden />
          {projectId ? 'Add project code' : 'Add cost code'}
        </Button>
      )}
      {can('export') && (
        <Button variant="outline" onClick={() => void runExport()} loading={exporting}>
          {!exporting && <Download aria-hidden />}
          Export CSV
        </Button>
      )}
    </div>
  );

  let body;
  if (query.isPending) body = <LoadingState label="Loading cost codes…" rows={5} />;
  else if (query.isError) {
    body = (
      <ErrorState
        title="Could not load cost codes"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  } else if (query.data.length === 0) {
    body = (
      <EmptyState
        title="No cost codes yet"
        description={canCreate ? 'Add the first heading, like 01 Preliminaries.' : undefined}
      />
    );
  } else {
    body = (
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full border-collapse text-sm" aria-label="Cost codes">
          <thead className="bg-surface-muted text-left text-muted-foreground">
            <tr>
              <th scope="col" className="h-10 border-b border-border px-3 font-medium">
                Code
              </th>
              <th scope="col" className="h-10 border-b border-border px-3 font-medium">
                Name
              </th>
              <th scope="col" className="h-10 border-b border-border px-3 font-medium">
                Unit
              </th>
              {projectId && (
                <th scope="col" className="h-10 border-b border-border px-3 font-medium">
                  Source
                </th>
              )}
              <th scope="col" className="h-10 border-b border-border px-3 font-medium">
                Notes
              </th>
              {showActions && (
                <th scope="col" className="h-10 border-b border-border px-3 font-medium">
                  Actions
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {query.data.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-b-0">
                <td
                  className="tabular px-3 py-2 whitespace-nowrap"
                  style={{ paddingLeft: `${0.75 + (c.level - 1) * 1.25}rem` }}
                >
                  <span className={c.hasChildren ? 'font-semibold' : undefined}>{c.code}</span>
                </td>
                <td className={`px-3 py-2 ${c.hasChildren ? 'font-semibold' : ''}`}>{c.name}</td>
                <td className="px-3 py-2">{c.unit ?? '—'}</td>
                {projectId && (
                  <td className="px-3 py-2">
                    <Badge tone={c.projectId ? 'brand' : 'neutral'}>
                      {c.projectId ? 'Project' : 'Standard'}
                    </Badge>
                  </td>
                )}
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    {c.hasChildren && <Badge tone="info">Heading</Badge>}
                    {!c.active && <Badge tone="warning">Switched off</Badge>}
                  </div>
                </td>
                {showActions && (
                  <td className="px-3 py-2">
                    {isOwn(c) && (
                      <div className="flex gap-1">
                        {canEdit && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Edit ${c.code}`}
                              onClick={() => setDialog({ kind: 'edit', code: c })}
                            >
                              Edit
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`${c.active ? 'Switch off' : 'Switch on'} ${c.code}`}
                              onClick={() => {
                                setActionError(null);
                                toggle.mutate(c);
                              }}
                            >
                              {c.active ? 'Switch off' : 'Switch on'}
                            </Button>
                          </>
                        )}
                        {canDelete && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${c.code}`}
                            onClick={() => setDeleting(c)}
                          >
                            Delete
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-muted-foreground">
        {projectId
          ? 'The company standard codes, plus the extra codes of this project. Records can be booked only to active codes with nothing under them.'
          : 'Dotted codes: 03 is a heading, 03.02 sits under it, 03.02.01 under that (up to four levels). Records can be booked only to active codes with nothing under them.'}
      </p>
      {toolbar}
      {actionError ? <ErrorList error={actionError} /> : null}
      {body}
      {dialog && (
        <CostCodeDialog
          projectId={projectId}
          editing={dialog}
          noun={noun}
          onClose={() => setDialog(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.code}?`}
          description={`${deleting.code} ${deleting.name} will be removed. A code that has codes under it, or that records already use, cannot be deleted; switch it off instead.`}
          confirmLabel="Delete code"
          danger
          onClose={() => setDeleting(null)}
          run={async () => {
            await projectMasterClient().removeCostCode(deleting.id);
            await invalidateProjectData(queryClient);
            toast.success(`Cost code ${deleting.code} deleted.`);
            setDeleting(null);
          }}
        />
      )}
    </div>
  );
}

function CostCodeDialog({
  projectId,
  editing,
  noun,
  onClose,
}: {
  projectId: string | null;
  editing: Dialog_;
  noun: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const existing = editing.kind === 'edit' ? editing.code : null;
  const [code, setCode] = useState(existing?.code ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [unit, setUnit] = useState(existing?.unit ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [submitted, setSubmitted] = useState(false);

  const parsed = existing
    ? updateCostCodeRequestSchema.safeParse({ name, unit, description })
    : createCostCodeRequestSchema.safeParse({
        ...(projectId ? { projectId } : {}),
        code,
        name,
        unit,
        description,
      });
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);
  const shown = submitted ? errors : {};

  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new Error('Check the form.');
      return existing
        ? projectMasterClient().updateCostCode(
            existing.id,
            parsed.data as Parameters<ReturnType<typeof projectMasterClient>['updateCostCode']>[1],
          )
        : projectMasterClient().createCostCode(
            parsed.data as Parameters<ReturnType<typeof projectMasterClient>['createCostCode']>[0],
          );
    },
    onSuccess: async (saved) => {
      await invalidateProjectData(queryClient);
      toast.success(existing ? `Cost code ${saved.code} saved.` : `Cost code ${saved.code} added.`);
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    save.mutate();
  };

  const title = existing ? `Edit ${existing.code}` : `Add ${noun}`;
  const reset = () => save.reset();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {existing
            ? 'The code and its place in the tree cannot be changed. Delete it and add it again while it is unused.'
            : 'Use dotted codes, like 03.02 under the heading 03. The heading must exist first (add 03 before 03.02).'}
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label={title}>
          <FormField label="Code" required={!existing} error={shown.code}>
            <Input
              value={code}
              disabled={Boolean(existing)}
              autoComplete="off"
              onChange={(e) => {
                reset();
                setCode(e.target.value.toUpperCase());
              }}
            />
          </FormField>
          <FormField label="Name" required error={shown.name}>
            <Input
              value={name}
              onChange={(e) => {
                reset();
                setName(e.target.value);
              }}
            />
          </FormField>
          <FormField label="Unit" error={shown.unit} hint="Like cum, sqm, kg or nos. Optional.">
            <Input
              value={unit}
              onChange={(e) => {
                reset();
                setUnit(e.target.value);
              }}
            />
          </FormField>
          <FormField label="Description" error={shown.description}>
            <Textarea
              value={description}
              onChange={(e) => {
                reset();
                setDescription(e.target.value);
              }}
            />
          </FormField>
          <ErrorList error={save.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {existing ? 'Save code' : 'Add code'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
