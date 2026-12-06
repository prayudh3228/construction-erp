import {
  PARTY_GROUP_MAX_DEPTH,
  PARTY_NATURE_LABELS,
  type PartyGroup,
  createPartyGroupRequestSchema,
  updatePartyGroupRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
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
import { Input, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient, partyKeys } from '@/data/parties';
import { ConfirmDialog } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';

type Panel = { kind: 'add'; parentId: string } | { kind: 'rename'; group: PartyGroup };

/**
 * The party groups as a tree (Tally style: everything sits under Sundry Creditors or Sundry
 * Debtors). Add a group under another, rename, switch off and on, delete empty ones. The two
 * main groups cannot be changed.
 */
export function GroupsDialog({
  onClose,
  canCreate,
  canEdit,
  canDelete,
}: {
  onClose: () => void;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const queryClient = useQueryClient();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [deleting, setDeleting] = useState<PartyGroup | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  const query = useQuery({
    queryKey: partyKeys.groups,
    queryFn: () => partiesClient().listGroups(),
  });
  const toggle = useMutation({
    mutationFn: (g: PartyGroup) => partiesClient().updateGroup(g.id, { active: !g.active }),
    onSuccess: () => invalidatePartyData(queryClient),
    onError: setActionError,
  });

  const groups = [...(query.data ?? [])].sort((a, b) => a.path.localeCompare(b.path, 'en-IN'));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogTitle>Party groups</DialogTitle>
        <DialogDescription>
          Every party sits in one group, as in Tally. Groups sit under Sundry Creditors (we pay
          them) or Sundry Debtors (they pay us).
        </DialogDescription>

        {panel && (
          <GroupForm
            key={panel.kind === 'rename' ? panel.group.id : `add-${panel.parentId}`}
            panel={panel}
            groups={groups}
            onDone={() => setPanel(null)}
          />
        )}
        {actionError ? <ErrorList error={actionError} /> : null}

        {query.isPending ? (
          <LoadingState label="Loading groups…" />
        ) : query.isError ? (
          <ErrorState
            title="Could not load the groups"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : groups.length === 0 ? (
          <EmptyState title="No groups yet" description="The main groups come with the system." />
        ) : (
          <ul
            className="divide-y divide-border rounded-lg border border-border"
            aria-label="Groups"
          >
            {groups.map((g) => (
              <li
                key={g.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
                style={{ paddingLeft: `${0.75 + (g.depth - 1) * 1.25}rem` }}
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span className={g.system ? 'font-semibold' : ''}>{g.name}</span>
                    {g.system && <Badge tone="info">Main group</Badge>}
                    {!g.active && <Badge>Switched off</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {PARTY_NATURE_LABELS[g.nature]} · {g.partyCount}{' '}
                    {g.partyCount === 1 ? 'party' : 'parties'}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {canCreate && g.active && g.depth < PARTY_GROUP_MAX_DEPTH && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Add group under ${g.name}`}
                      onClick={() => setPanel({ kind: 'add', parentId: g.id })}
                    >
                      Add subgroup
                    </Button>
                  )}
                  {canEdit && !g.system && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Rename group ${g.name}`}
                        onClick={() => setPanel({ kind: 'rename', group: g })}
                      >
                        Rename
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`${g.active ? 'Switch off' : 'Switch on'} group ${g.name}`}
                        onClick={() => {
                          setActionError(null);
                          toggle.mutate(g);
                        }}
                      >
                        {g.active ? 'Switch off' : 'Switch on'}
                      </Button>
                    </>
                  )}
                  {canDelete && !g.system && g.partyCount === 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete group ${g.name}`}
                      onClick={() => setDeleting(g)}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
        {deleting && (
          <ConfirmDialog
            title={`Delete the group ${deleting.name}?`}
            description="Only a group with no parties and no groups under it can be deleted. This cannot be undone."
            confirmLabel="Delete group"
            danger
            onClose={() => setDeleting(null)}
            run={async () => {
              await partiesClient().removeGroup(deleting.id);
              toast.success(`Group ${deleting.name} deleted.`);
              setDeleting(null);
              await invalidatePartyData(queryClient);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function GroupForm({
  panel,
  groups,
  onDone,
}: {
  panel: Panel;
  groups: readonly PartyGroup[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const renaming = panel.kind === 'rename';
  const [name, setName] = useState(renaming ? panel.group.name : '');
  const [parentId, setParentId] = useState(renaming ? '' : panel.parentId);
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: async (input: { name: string; parentId: string }) =>
      renaming
        ? partiesClient().updateGroup(panel.group.id, { name: input.name })
        : partiesClient().createGroup(input),
    onSuccess: async () => {
      await invalidatePartyData(queryClient);
      toast.success(renaming ? 'Group renamed.' : 'Group added.');
      onDone();
    },
  });

  const parsed = renaming
    ? updatePartyGroupRequestSchema.safeParse({ name })
    : createPartyGroupRequestSchema.safeParse({ name, parentId });
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);
  const parents = groups.filter((g) => g.active && g.depth < PARTY_GROUP_MAX_DEPTH);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    save.mutate({ name: parsed.data.name ?? name, parentId });
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={renaming ? 'Rename group' : 'Add group'}
      className="space-y-3 rounded-lg border border-border bg-surface-muted p-4"
    >
      <h3 className="text-sm font-semibold">
        {renaming ? `Rename ${panel.group.name}` : 'Add a group'}
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {!renaming && (
          <FormField label="Under" required error={submitted ? errors.parentId : undefined}>
            <NativeSelect
              value={parentId}
              onChange={(e) => {
                save.reset();
                setParentId(e.target.value);
              }}
            >
              <option value="">Choose a group</option>
              {parents.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.path}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        )}
        <FormField
          label="Group name"
          required
          error={submitted ? errors.name : undefined}
          className={renaming ? 'sm:col-span-2' : ''}
        >
          <Input
            value={name}
            autoComplete="off"
            onChange={(e) => {
              save.reset();
              setName(e.target.value);
            }}
          />
        </FormField>
      </div>
      <ErrorList error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={save.isPending}>
          {renaming ? 'Save name' : 'Add group'}
        </Button>
        <Button variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
