import {
  SCHEDULE_NAME_MAX,
  SCHEDULE_NOTES_MAX,
  SCHEDULE_TASK_KIND_LABELS,
  type ScheduleTaskKind,
  type ScheduleTaskView,
  type ScheduleView,
  plannedDateProblems,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { invalidateSchedule, scheduleClient } from '@/data/schedule';
import { StaleNotice } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isScheduleStale } from './common';

/** Add a task or milestone, or change one. Planned dates are fixed once a baseline holds them. */
export function TaskDialog({
  view,
  task,
  kind: startKind = 'task',
  onClose,
}: {
  view: ScheduleView;
  /** The task to change; omitted to add a new one. */
  task?: ScheduleTaskView;
  kind?: ScheduleTaskKind;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const projectId = view.project.id;
  const [kind, setKind] = useState<ScheduleTaskKind>(task?.kind ?? startKind);
  const [name, setName] = useState(task?.name ?? '');
  const [blockId, setBlockId] = useState(task?.blockId ?? '');
  const [start, setStart] = useState(task?.plannedStart ?? '');
  const [finish, setFinish] = useState(task?.plannedFinish ?? '');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [submitted, setSubmitted] = useState(false);

  const blocks = useQuery({
    queryKey: projectMasterKeys.blocks(projectId),
    queryFn: () => projectMasterClient().listBlocks(projectId),
  });
  const blockList = (blocks.data ?? []).filter((b) => b.active || b.id === task?.blockId);

  const milestone = kind === 'milestone';
  const datesLocked = task !== undefined && task.baselineVersion !== null;
  const noun = milestone ? 'milestone' : 'task';

  const errors: Record<string, string> = {};
  if (!name.trim()) errors.name = 'Enter the name.';
  if (!datesLocked) {
    if (!milestone && !start) errors.start = 'Enter the planned start.';
    if (!finish) errors.finish = milestone ? 'Enter the date.' : 'Enter the planned finish.';
    else if (!milestone && start) {
      const p = plannedDateProblems(kind, start, finish)[0];
      if (p) errors.finish = p.replace(/^\w+: /, '');
    }
  }
  const shown = submitted ? errors : {};
  const valid = Object.keys(errors).length === 0;

  const save = useMutation({
    mutationFn: () => {
      if (task) {
        return scheduleClient().updateTask(task.id, {
          name: name.trim(),
          blockId: blockId === '' ? null : blockId,
          notes: notes.trim() === '' ? null : notes.trim(),
          ...(datesLocked
            ? {}
            : { plannedStart: milestone ? finish : start, plannedFinish: finish }),
          expectedUpdatedAt: task.updatedAt,
        });
      }
      return scheduleClient().createTask({
        projectId,
        kind,
        name: name.trim(),
        blockId: blockId === '' ? null : blockId,
        ...(milestone ? {} : { plannedStart: start }),
        plannedFinish: finish,
        notes: notes.trim() === '' ? null : notes.trim(),
      });
    },
    onSuccess: async () => {
      await invalidateSchedule(queryClient);
      toast.success(task ? 'Saved.' : `${SCHEDULE_TASK_KIND_LABELS[kind]} added.`);
      onClose();
    },
  });

  const title = task ? `Edit ${noun}` : `Add ${noun}`;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {milestone
            ? 'A milestone is one key date, like a handover.'
            : 'A task has a planned start and finish.'}
        </DialogDescription>
        <form
          noValidate
          aria-label={title}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmitted(true);
            if (valid) save.mutate();
          }}
        >
          {!task && (
            <FormField label="Kind">
              <NativeSelect
                value={kind}
                onChange={(e) => setKind(e.target.value as ScheduleTaskKind)}
              >
                <option value="task">{SCHEDULE_TASK_KIND_LABELS.task}</option>
                <option value="milestone">{SCHEDULE_TASK_KIND_LABELS.milestone}</option>
              </NativeSelect>
            </FormField>
          )}
          <FormField label="Name" required error={shown.name}>
            <Input
              value={name}
              maxLength={SCHEDULE_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
            />
          </FormField>
          <FormField label="Block" hint="Optional.">
            <NativeSelect value={blockId} onChange={(e) => setBlockId(e.target.value)}>
              <option value="">No block</option>
              {blockList.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} {b.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            {!milestone && (
              <FormField label="Planned start" required error={shown.start}>
                <Input
                  type="date"
                  value={start}
                  disabled={datesLocked}
                  onChange={(e) => setStart(e.target.value)}
                />
              </FormField>
            )}
            <FormField
              label={milestone ? 'Planned date' : 'Planned finish'}
              required
              error={shown.finish}
            >
              <Input
                type="date"
                value={finish}
                disabled={datesLocked}
                onChange={(e) => setFinish(e.target.value)}
              />
            </FormField>
          </div>
          {datesLocked && task && (
            <p className="text-sm text-muted-foreground">
              The planned dates are fixed by baseline B{task.baselineVersion}. Only the Director can
              move them, by setting a new baseline.
            </p>
          )}
          <FormField label="Notes">
            <Input
              value={notes}
              maxLength={SCHEDULE_NOTES_MAX}
              onChange={(e) => setNotes(e.target.value)}
            />
          </FormField>
          {save.error && isScheduleStale(save.error) ? (
            <StaleNotice
              what="task"
              onReload={() => {
                void invalidateSchedule(queryClient);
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
              {task ? 'Save' : title}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
