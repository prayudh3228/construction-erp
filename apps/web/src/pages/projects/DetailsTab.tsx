import { type ProjectDetail, stateName, updateProjectRequestSchema } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useSession } from '@/app/auth';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import {
  invalidateProjectData,
  projectMasterClient,
  projectMasterKeys,
} from '@/data/project-master';
import { ErrorList, issueMap } from '../settings/shared';
import { StaleNotice, isStale, showDate } from './common';
import {
  ProjectFields,
  type ProjectFormValues,
  fieldsInputOf,
  valuesOfProject,
} from './ProjectForm';

/** The party master client as a link to its page (for people who may open the Party master). */
export function ClientLink({
  project,
}: {
  project: Pick<ProjectDetail, 'clientPartyId' | 'clientPartyName'>;
}) {
  const session = useSession();
  if (!project.clientPartyId || !project.clientPartyName) return null;
  if (!session?.can('parties', 'view')) return <>{project.clientPartyName}</>;
  return (
    <Link
      to="/parties/$partyId"
      params={{ partyId: project.clientPartyId }}
      className="text-primary underline underline-offset-4 hover:no-underline"
    >
      {project.clientPartyName}
    </Link>
  );
}

function Item({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={wide ? 'space-y-0.5 sm:col-span-2' : 'space-y-0.5'}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children || '—'}</dd>
    </div>
  );
}

export function DetailsTab({
  project,
  canEdit,
  onReload,
  reloading,
}: {
  project: ProjectDetail;
  canEdit: boolean;
  onReload: () => Promise<{ data?: ProjectDetail }>;
  reloading: boolean;
}) {
  const [editing, setEditing] = useState(false);
  // Bumped only by the Reload button after a conflict, so a background refetch never wipes what
  // someone is typing (their save then gets the "changed since you opened it" answer instead).
  const [formVersion, setFormVersion] = useState(0);
  // The copy the open form works on: the fresh one after Reload, else the one on screen.
  const [formCopy, setFormCopy] = useState<ProjectDetail | null>(null);
  if (editing && canEdit) {
    return (
      <EditForm
        key={formVersion}
        project={formCopy ?? project}
        onDone={() => {
          setEditing(false);
          setFormCopy(null);
        }}
        onReload={async () => {
          // Reopen the form on the fresh copy itself, not on whatever the page shows by then.
          const fresh = await onReload();
          if (fresh.data) setFormCopy(fresh.data);
          setFormVersion((v) => v + 1);
        }}
        reloading={reloading}
      />
    );
  }
  return (
    <div className="space-y-4">
      <dl className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Item label="Project code">
          <span className="tabular">{project.code}</span>
        </Item>
        <Item label="Name">{project.name}</Item>
        <Item label="City">{project.city}</Item>
        <Item label="State">{project.stateCode ? (stateName(project.stateCode) ?? '') : ''}</Item>
        <Item label="Client">
          {project.clientPartyId ? <ClientLink project={project} /> : project.clientName}
        </Item>
        {project.clientPartyId && project.clientName && (
          <Item label="Client name (free text)">{project.clientName}</Item>
        )}
        <Item label="Site address">{project.siteAddress}</Item>
        <Item label="Estimated start">{showDate(project.estimatedStart)}</Item>
        <Item label="Estimated completion">{showDate(project.estimatedCompletion)}</Item>
        <Item label="Description" wide>
          {project.description}
        </Item>
      </dl>
      {canEdit ? (
        <Button variant="outline" onClick={() => setEditing(true)}>
          Edit details
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">You can view this project but not edit it.</p>
      )}
    </div>
  );
}

function EditForm({
  project,
  onDone,
  onReload,
  reloading,
}: {
  project: ProjectDetail;
  onDone: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const queryClient = useQueryClient();
  // The version the form was filled from: a background refetch must not make an old form
  // look current (its save would then overwrite someone else's change).
  const [openedAt] = useState(() => project.updatedAt);
  const [values, setValues] = useState<ProjectFormValues>(() => valuesOfProject(project));
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof projectMasterClient>['update']>[1]) =>
      projectMasterClient().update(project.id, input),
    onSuccess: async (saved) => {
      queryClient.setQueryData(projectMasterKeys.project(project.id), saved);
      await invalidateProjectData(queryClient);
      toast.success('Project details saved.');
      onDone();
    },
  });

  const planned = project.status === 'planned';
  const parsed = updateProjectRequestSchema.safeParse({
    ...fieldsInputOf(values),
    ...(planned && values.type !== project.type ? { type: values.type } : {}),
    expectedUpdatedAt: openedAt,
  });
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);
  const stale = isStale(save.error);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    save.mutate(parsed.data);
  };

  return (
    <form noValidate onSubmit={submit} className="max-w-3xl space-y-4" aria-label="Edit project">
      <ProjectFields
        mode="edit"
        currentClient={
          project.clientPartyId && project.clientPartyName
            ? { id: project.clientPartyId, name: project.clientPartyName }
            : null
        }
        values={values}
        errors={submitted ? errors : {}}
        typeLocked={!planned}
        onChange={(f, v) => {
          if (!stale) save.reset();
          setValues((x) => ({ ...x, [f]: v }));
        }}
      />
      {stale ? (
        <StaleNotice onReload={onReload} busy={reloading} />
      ) : (
        <ErrorList error={save.error} />
      )}
      <div className="flex gap-3">
        <Button type="submit" loading={save.isPending}>
          Save changes
        </Button>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
