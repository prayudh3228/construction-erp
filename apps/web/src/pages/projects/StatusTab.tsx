import {
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_TRANSITIONS,
  type ProjectDetail,
  type ProjectStatus,
  formatDate,
  statusActionLabel,
  statusChangeNeedsReason,
  statusChangeProblem,
  toIsoDateInIndia,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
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
import { ErrorList, ProblemList } from '../settings/shared';
import { StaleNotice, StatusBadge, Textarea, isStale, showDate } from './common';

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
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

export function StatusTab({
  project,
  canChange,
  onReload,
  reloading,
}: {
  project: ProjectDetail;
  canChange: boolean;
  onReload: () => void;
  reloading: boolean;
}) {
  const [target, setTarget] = useState<ProjectStatus | null>(null);
  const moves = PROJECT_STATUS_TRANSITIONS[project.status];
  return (
    <div className="space-y-5">
      <dl className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Item label="Current status">
          <StatusBadge status={project.status} />
        </Item>
        <Item label="Last status change">
          {project.statusChangedAt ? formatDate(new Date(project.statusChangedAt)) : '—'}
        </Item>
        <Item label="Actual start">{showDate(project.actualStart)}</Item>
        <Item label="Actual completion">{showDate(project.actualCompletion)}</Item>
        <Item label="Last status note" wide>
          {project.statusNote ?? '—'}
        </Item>
      </dl>
      {canChange ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Change status">
          {moves.map((to) => (
            <Button key={to} variant="outline" onClick={() => setTarget(to)}>
              {statusActionLabel(project.status, to)}
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Only a Director (or someone with approval rights on projects) can change the status.
        </p>
      )}
      {target && (
        <StatusDialog
          project={project}
          to={target}
          onClose={() => setTarget(null)}
          onReload={() => {
            // The status may have moved on; choose again from the fresh copy.
            setTarget(null);
            onReload();
          }}
          reloading={reloading}
        />
      )}
    </div>
  );
}

function StatusDialog({
  project,
  to,
  onClose,
  onReload,
  reloading,
}: {
  project: ProjectDetail;
  to: ProjectStatus;
  onClose: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const queryClient = useQueryClient();
  const today = toIsoDateInIndia(new Date());
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const label = statusActionLabel(project.status, to);
  const needsReason = statusChangeNeedsReason(project.status, to);

  const change = useMutation({
    mutationFn: () =>
      projectMasterClient().changeStatus(project.id, {
        status: to,
        date: date || today,
        reason: reason.trim() === '' ? null : reason.trim(),
        expectedUpdatedAt: project.updatedAt,
      }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(projectMasterKeys.project(project.id), saved);
      await invalidateProjectData(queryClient);
      toast.success(`Project is now ${PROJECT_STATUS_LABELS[saved.status].toLowerCase()}.`);
      onClose();
    },
  });

  // Blocking problems show at once; "write the reason" only after the first try.
  const blocking = statusChangeProblem(
    project,
    { status: to, date: date || today, reason: needsReason ? 'x' : reason },
    today,
  );
  const reasonMissing = needsReason && reason.trim() === '';
  const stale = isStale(change.error);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (blocking || reasonMissing) return;
    change.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>
          {project.code} · {project.name}: {PROJECT_STATUS_LABELS[project.status]} to{' '}
          {PROJECT_STATUS_LABELS[to]}.
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label={label}>
          <FormField label="Date it happened" required>
            <Input
              type="date"
              max={today}
              value={date}
              onChange={(e) => {
                change.reset();
                setDate(e.target.value);
              }}
            />
          </FormField>
          <FormField
            label="Reason"
            required={needsReason}
            error={submitted && reasonMissing ? 'Write down the reason.' : undefined}
            hint={needsReason ? 'Goes into the audit log and onto the project.' : 'Optional note.'}
          >
            <Textarea
              value={reason}
              onChange={(e) => {
                change.reset();
                setReason(e.target.value);
              }}
            />
          </FormField>
          <ProblemList problems={blocking ? [blocking] : []} />
          {stale ? (
            <StaleNotice
              onReload={() => {
                change.reset();
                onReload();
              }}
              busy={reloading}
            />
          ) : (
            <ErrorList error={change.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={change.isPending} disabled={Boolean(blocking)}>
              {label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
