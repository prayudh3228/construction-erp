import { type ScheduleTaskKind, type ScheduleTaskView, formatDate } from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Flag, Lock, Plus, ShieldAlert, Diamond } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '@/app/auth';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { invalidateSchedule, scheduleClient, scheduleKeys } from '@/data/schedule';
import { ConfirmDialog, StaleNotice } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { BaselineDialog, SendBackDialog } from './BaselineDialog';
import { HistoryDialog } from './HistoryDialog';
import { ProgressDialog } from './ProgressDialog';
import { AlertsPanel, CompletionCards } from './SchedulePanels';
import { ScheduleTable } from './ScheduleTable';
import { ScheduleTimeline } from './ScheduleTimeline';
import { TaskDialog } from './TaskDialog';
import { isScheduleStale } from './common';

type Dialog =
  | { kind: 'task'; task?: ScheduleTaskView; taskKind?: ScheduleTaskKind }
  | { kind: 'progress' | 'history' | 'delete'; task: ScheduleTaskView }
  | { kind: 'baseline' }
  | { kind: 'sendBack'; proposalId: string };

/** A project's schedule: completion picture, alerts, tasks and milestones, and the timeline. */
export function ScheduleTab({ projectId }: { projectId: string }) {
  const session = useSession();
  const queryClient = useQueryClient();
  const can = (a: 'view' | 'create' | 'edit' | 'delete' | 'export' | 'approve') =>
    session?.can('schedule', a) ?? false;
  const canPropose = session?.can('schedule_baseline', 'create') ?? false;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: scheduleKeys.view(projectId),
    queryFn: () => scheduleClient().view(projectId),
    enabled: can('view'),
  });

  if (!can('view')) {
    return (
      <EmptyState
        icon={<ShieldAlert aria-hidden />}
        title="You do not have access to the Schedule"
        description="Ask an Admin if you need it."
      />
    );
  }
  if (query.isPending) return <LoadingState label="Loading schedule…" rows={4} />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the schedule"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const view = query.data;
  const locked = view.locked;
  const canCreate = can('create') && !locked;
  const canEdit = can('edit') && !locked;
  const canDelete = can('delete') && !locked;
  const pending = view.pendingBaseline;
  const canBaseline = canPropose && !locked && view.tasks.length > 0 && !pending;
  const close = () => setDialog(null);

  const act = async (run: () => Promise<unknown>, done?: string) => {
    setActionError(null);
    setBusy(true);
    try {
      await run();
      await invalidateSchedule(queryClient);
      if (done) toast.success(done);
    } catch (err) {
      setActionError(err);
      await invalidateSchedule(queryClient);
    } finally {
      setBusy(false);
    }
  };

  const addButtons = canCreate && (
    <>
      <Button onClick={() => setDialog({ kind: 'task', taskKind: 'task' })}>
        <Plus aria-hidden />
        Add task
      </Button>
      <Button variant="outline" onClick={() => setDialog({ kind: 'task', taskKind: 'milestone' })}>
        <Diamond aria-hidden />
        Add milestone
      </Button>
    </>
  );

  return (
    <section aria-label="Schedule" className="space-y-4">
      {locked && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-border bg-surface-muted p-3 text-sm"
        >
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>This project is completed; its schedule is frozen.</p>
        </div>
      )}
      <CompletionCards view={view} />

      <div className="flex flex-wrap items-center gap-2">
        {addButtons}
        {canBaseline && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'baseline' })}>
            <Flag aria-hidden />
            {view.baseline ? 'Propose re-baseline' : 'Propose baseline'}
          </Button>
        )}
        {can('export') && (
          <Button
            variant="outline"
            loading={busy}
            onClick={() => void act(() => scheduleClient().exportCsv(projectId))}
          >
            <Download aria-hidden />
            Export CSV
          </Button>
        )}
      </div>
      {actionError && isScheduleStale(actionError) ? (
        <StaleNotice what="schedule" onReload={() => setActionError(null)} />
      ) : (
        <ErrorList error={actionError} />
      )}

      {pending && (
        <div
          role="note"
          aria-label="Baseline proposal"
          className="space-y-2 rounded-md border border-border bg-surface-muted p-3 text-sm"
        >
          <p className="font-medium">
            Baseline B{pending.version} proposed by {pending.proposedByName} on{' '}
            {formatDate(pending.proposedAt.slice(0, 10))}
          </p>
          {pending.reason && <p>Reason: {pending.reason}</p>}
          {pending.mayApprove ? (
            <div className="flex flex-wrap gap-2">
              <Button
                loading={busy}
                onClick={() =>
                  void act(
                    () => scheduleClient().approveBaseline(pending.id, {}),
                    `Baseline B${pending.version} approved.`,
                  )
                }
              >
                Approve
              </Button>
              <Button
                variant="outline"
                onClick={() => setDialog({ kind: 'sendBack', proposalId: pending.id })}
              >
                Send back
              </Button>
            </div>
          ) : (
            <>
              <p className="text-muted-foreground">
                {pending.refusal ?? 'Waiting for the Director’s approval.'}
              </p>
              {pending.mayWithdraw && (
                <Button
                  variant="outline"
                  loading={busy}
                  onClick={() =>
                    void act(
                      () => scheduleClient().withdrawBaseline(pending.id),
                      'Proposal withdrawn.',
                    )
                  }
                >
                  Withdraw
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {!pending && view.lastRejection && (
        <p role="note" className="text-sm text-muted-foreground">
          Last proposal sent back by {view.lastRejection.decidedByName}: {view.lastRejection.reason}
        </p>
      )}

      <AlertsPanel view={view} />

      {view.tasks.length === 0 ? (
        <EmptyState
          title="No tasks yet"
          description={
            canCreate
              ? 'Add the tasks and milestones of this project, then propose the baseline for the Director to approve.'
              : 'No schedule has been prepared for this project.'
          }
        />
      ) : (
        <>
          <ScheduleTable
            tasks={view.tasks}
            actions={{
              canEdit,
              canDelete,
              onProgress: (task) => setDialog({ kind: 'progress', task }),
              onEdit: (task) => setDialog({ kind: 'task', task }),
              onMove: (task, direction) =>
                void act(() => scheduleClient().moveTask(task.id, direction)),
              onHistory: (task) => setDialog({ kind: 'history', task }),
              onDelete: (task) => setDialog({ kind: 'delete', task }),
            }}
          />
          <ScheduleTimeline tasks={view.tasks} today={view.today} />
        </>
      )}

      {dialog?.kind === 'task' && (
        <TaskDialog
          view={view}
          {...(dialog.task ? { task: dialog.task } : {})}
          {...(dialog.taskKind ? { kind: dialog.taskKind } : {})}
          onClose={close}
        />
      )}
      {dialog?.kind === 'progress' && (
        <ProgressDialog view={view} task={dialog.task} onClose={close} />
      )}
      {dialog?.kind === 'history' && <HistoryDialog task={dialog.task} onClose={close} />}
      {dialog?.kind === 'baseline' && <BaselineDialog view={view} onClose={close} />}
      {dialog?.kind === 'sendBack' && (
        <SendBackDialog proposalId={dialog.proposalId} onClose={close} />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete ${dialog.task.name}?`}
          description="The task is removed from the schedule. This cannot be undone."
          confirmLabel="Delete task"
          danger
          onClose={close}
          run={async () => {
            await scheduleClient().removeTask(dialog.task.id);
            await invalidateSchedule(queryClient);
            toast.success('Task deleted.');
            close();
          }}
        />
      )}
    </section>
  );
}
