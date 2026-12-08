import { type ScheduleTaskView, type ScheduleUpdateView, formatDate } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { scheduleClient, scheduleKeys } from '@/data/schedule';
import { showInstant } from '../documents/common';
import { timeInIndia } from './common';

function changes(u: ScheduleUpdateView): string[] {
  const out: string[] = [];
  if (u.kind === 'baseline') {
    out.push(
      `Baseline: planned finish ${formatDate(u.plannedFinishBefore)} → ${formatDate(u.plannedFinishAfter)}`,
    );
    return out;
  }
  if (u.percentBefore !== u.percentAfter)
    out.push(`Progress ${u.percentBefore}% → ${u.percentAfter}%`);
  if (u.forecastBefore !== u.forecastAfter)
    out.push(`Forecast finish ${formatDate(u.forecastBefore)} → ${formatDate(u.forecastAfter)}`);
  if (u.actualFinish) out.push(`Finished on ${formatDate(u.actualFinish)}`);
  else if (u.actualStart) out.push(`Started on ${formatDate(u.actualStart)}`);
  if (out.length === 0) out.push('Remark only');
  return out;
}

/** Every progress update and re-baseline of one task, newest first. */
export function HistoryDialog({ task, onClose }: { task: ScheduleTaskView; onClose: () => void }) {
  const query = useQuery({
    queryKey: scheduleKeys.history(task.id),
    queryFn: () => scheduleClient().history(task.id),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogTitle>History</DialogTitle>
        <DialogDescription>{task.name}</DialogDescription>
        {query.isPending ? (
          <LoadingState label="Loading history…" rows={3} />
        ) : query.isError ? (
          <ErrorState
            title="Could not load the history"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : query.data.length === 0 ? (
          <EmptyState
            title="No updates yet"
            description="Progress and baselines will be listed here."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm" aria-label="Task history">
              <thead className="bg-surface-muted text-muted-foreground">
                <tr>
                  {['When', 'By', 'Change', 'Reason and notes'].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {query.data.map((u) => (
                  <tr key={u.id} className="align-top">
                    <td className="px-3 py-2">
                      <span className="tabular whitespace-nowrap">{showInstant(u.at)}</span>
                      <span className="tabular block text-xs text-muted-foreground">
                        {timeInIndia(u.at)}
                      </span>
                    </td>
                    <td className="px-3 py-2">{u.byName}</td>
                    <td className="px-3 py-2">
                      {changes(u).map((c) => (
                        <span key={c} className="block">
                          {c}
                        </span>
                      ))}
                    </td>
                    <td className="px-3 py-2">
                      {u.delayReason && <span className="block">{u.delayReason}</span>}
                      {u.delayNote && <span className="block">{u.delayNote}</span>}
                      {u.note && <span className="block text-muted-foreground">{u.note}</span>}
                      {!u.delayReason && !u.delayNote && !u.note && '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
