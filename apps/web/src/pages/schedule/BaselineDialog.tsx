import { SCHEDULE_REASON_MAX, type ScheduleView, rebaselinedDates } from '@erp/shared';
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
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { invalidateSchedule, scheduleClient } from '@/data/schedule';
import { StaleNotice } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isScheduleStale } from './common';

/** The Director fixes the planned dates (first baseline) or moves them to the forecasts. */
export function BaselineDialog({ view, onClose }: { view: ScheduleView; onClose: () => void }) {
  const queryClient = useQueryClient();
  const current = view.baseline?.version ?? 0;
  const rebase = current > 0;
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);

  const moving = view.tasks.filter((t) => {
    const next = rebaselinedDates(t);
    return next.plannedFinish !== t.plannedFinish || next.plannedStart !== t.plannedStart;
  }).length;
  const reasonProblem =
    rebase && !reason.trim() ? 'Say why the schedule is re-baselined.' : undefined;

  const save = useMutation({
    mutationFn: () =>
      scheduleClient().setBaseline({
        projectId: view.project.id,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        expectedBaselineVersion: current,
      }),
    onSuccess: async () => {
      await invalidateSchedule(queryClient);
      toast.success(rebase ? `Re-baselined as B${current + 1}.` : 'Baseline B1 set.');
      onClose();
    },
  });

  const label = rebase ? 'Re-baseline' : 'Set baseline';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>
          {rebase
            ? `This sets baseline B${current + 1}. The planned dates of tasks that are not finished move to their forecasts, so the plan matches what is now expected. Finished tasks keep their dates. The earlier baselines stay on record.`
            : 'The first baseline fixes the planned dates of every task in the schedule. After that the planned dates cannot be edited; only a re-baseline moves them.'}
        </DialogDescription>
        {rebase && (
          <p className="text-sm text-muted-foreground">
            {moving === 0
              ? 'No task needs new planned dates.'
              : `${moving} ${moving === 1 ? 'task gets' : 'tasks get'} new planned dates.`}
          </p>
        )}
        <form
          noValidate
          aria-label={label}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (!reasonProblem) save.mutate();
          }}
        >
          {rebase && (
            <FormField label="Reason" required error={tried ? reasonProblem : undefined}>
              <Input
                value={reason}
                maxLength={SCHEDULE_REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
              />
            </FormField>
          )}
          {save.error && isScheduleStale(save.error) ? (
            <StaleNotice
              what="schedule"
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
              {label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
