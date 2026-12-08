import {
  type RecordProgressRequest,
  SCHEDULE_REASON_MAX,
  type ScheduleTaskView,
  type ScheduleView,
  applyProgress,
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
import { invalidateSchedule, scheduleClient } from '@/data/schedule';
import { StaleNotice } from '../projects/common';
import { ErrorList, ProblemList } from '../settings/shared';
import { isScheduleStale, plainProblem } from './common';

const NOTHING = 'Nothing changed.';

/**
 * Record progress on a task, or say when a milestone was reached. The shared rules check the
 * result as people type, so problems show before anything is sent.
 */
export function ProgressDialog({
  view,
  task,
  onClose,
}: {
  view: ScheduleView;
  task: ScheduleTaskView;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const milestone = task.kind === 'milestone';
  const [percent, setPercent] = useState(String(task.percentComplete));
  const [actualStart, setActualStart] = useState(task.actualStart ?? '');
  const [actualFinish, setActualFinish] = useState(task.actualFinish ?? '');
  const [forecast, setForecast] = useState(task.forecastFinish);
  const [reason, setReason] = useState(task.delayReason ?? '');
  const [delayNote, setDelayNote] = useState(task.delayNote ?? '');
  const [note, setNote] = useState('');

  const percentText = percent.trim();
  const percentValue = /^\d+$/.test(percentText) ? Number(percentText) : NaN;
  const percentBad = !milestone && (Number.isNaN(percentValue) || percentValue > 100);

  // Only what the person changed is sent; the rules fill in the rest.
  const change: RecordProgressRequest = {};
  if (!milestone && !percentBad && percentValue !== task.percentComplete)
    change.percentComplete = percentValue;
  if (!milestone && (actualStart || null) !== task.actualStart)
    change.actualStart = actualStart || null;
  if ((actualFinish || null) !== task.actualFinish) change.actualFinish = actualFinish || null;
  if (forecast && forecast !== task.forecastFinish && !actualFinish)
    change.forecastFinish = forecast;

  const finish = actualFinish || forecast || task.forecastFinish;
  const late = finish > task.plannedFinish;
  if (late && reason) change.delayReason = reason;
  if (late && (delayNote.trim() || null) !== task.delayNote)
    change.delayNote = delayNote.trim() || null;
  if (note.trim()) change.note = note.trim();

  const { problems } = applyProgress(task, change, {
    today: view.today,
    projectActualStart: view.project.actualStart,
    delayReasons: view.delayReasons,
  });
  const shownProblems = [
    ...(percentBad ? ['Use a whole percent from 0 to 100.'] : []),
    ...problems.filter((p) => p !== NOTHING).map(plainProblem),
  ];
  const blocked = percentBad || problems.length > 0;

  const reasons =
    task.delayReason && !view.delayReasons.includes(task.delayReason)
      ? [task.delayReason, ...view.delayReasons]
      : view.delayReasons;

  const save = useMutation({
    mutationFn: () =>
      scheduleClient().recordProgress(task.id, { ...change, expectedUpdatedAt: task.updatedAt }),
    onSuccess: async () => {
      await invalidateSchedule(queryClient);
      toast.success('Progress recorded.');
      onClose();
    },
  });

  const title = milestone ? 'Record milestone' : 'Record progress';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{task.name}</DialogDescription>
        <form
          noValidate
          aria-label={title}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked) save.mutate();
          }}
        >
          {!milestone && (
            <FormField label="Percent complete" hint="0 to 100.">
              <Input
                type="number"
                min={0}
                max={100}
                inputMode="numeric"
                value={percent}
                onChange={(e) => setPercent(e.target.value)}
              />
            </FormField>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {!milestone && (
              <FormField label="Actual start">
                <Input
                  type="date"
                  value={actualStart}
                  onChange={(e) => setActualStart(e.target.value)}
                />
              </FormField>
            )}
            <FormField
              label={milestone ? 'Reached on' : 'Actual finish'}
              hint={milestone ? 'Leave empty until it is reached.' : undefined}
            >
              <Input
                type="date"
                value={actualFinish}
                onChange={(e) => {
                  setActualFinish(e.target.value);
                  if (!milestone && e.target.value) setPercent('100');
                }}
              />
            </FormField>
          </div>
          <FormField
            label="Forecast finish"
            hint={actualFinish ? 'A finished task uses its actual finish.' : undefined}
          >
            <Input
              type="date"
              value={actualFinish || forecast}
              disabled={actualFinish !== ''}
              onChange={(e) => setForecast(e.target.value)}
            />
          </FormField>
          {late && (
            <>
              <FormField label="Delay reason" required>
                <NativeSelect value={reason} onChange={(e) => setReason(e.target.value)}>
                  <option value="">Choose a reason</option>
                  {reasons.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label="Delay note">
                <Input
                  value={delayNote}
                  maxLength={SCHEDULE_REASON_MAX}
                  onChange={(e) => setDelayNote(e.target.value)}
                />
              </FormField>
            </>
          )}
          <FormField label="Remark" hint="Kept with this update in the history.">
            <Input
              value={note}
              maxLength={SCHEDULE_REASON_MAX}
              onChange={(e) => setNote(e.target.value)}
            />
          </FormField>
          <ProblemList problems={shownProblems} />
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
            <Button type="submit" loading={save.isPending} disabled={blocked}>
              Save progress
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
