import { SCHEDULE_TASK_KIND_LABELS, type ScheduleTaskView, formatDate } from '@erp/shared';
import { ArrowDown, ArrowUp, Diamond, History, ListChecks, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AlertBadge, Delay, StateBadge } from './common';

const D = ({ value }: { value: string | null }) =>
  value ? <span className="tabular whitespace-nowrap">{formatDate(value)}</span> : <>—</>;

export interface RowActions {
  canEdit: boolean;
  canDelete: boolean;
  onProgress: (t: ScheduleTaskView) => void;
  onEdit: (t: ScheduleTaskView) => void;
  onMove: (t: ScheduleTaskView, direction: 'up' | 'down') => void;
  onHistory: (t: ScheduleTaskView) => void;
  onDelete: (t: ScheduleTaskView) => void;
}

const HEADS = [
  'No.',
  'Task',
  'Planned',
  'Forecast',
  'Actual',
  'Progress',
  'Against plan',
  'Actions',
];

/** The tasks in position order, with the actions this person may take on each. */
export function ScheduleTable({
  tasks,
  actions,
}: {
  tasks: ScheduleTaskView[];
  actions: RowActions;
}) {
  const { canEdit, canDelete } = actions;
  return (
    <div
      className="overflow-x-auto rounded-lg border border-border"
      role="region"
      aria-label="Schedule tasks"
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Schedule tasks in order</caption>
        <thead className="bg-surface-muted text-muted-foreground">
          <tr>
            {HEADS.map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {tasks.map((t, i) => {
            const milestone = t.kind === 'milestone';
            const mayDelete =
              canDelete &&
              t.baselineVersion === null &&
              t.updateCount === 0 &&
              t.state === 'not_started';
            return (
              <tr key={t.id} aria-label={t.name} className="align-top">
                <td className="tabular px-3 py-2">{t.position}</td>
                <td className="px-3 py-2">
                  <span className="flex items-center gap-1.5 font-medium">
                    {milestone && (
                      <Diamond
                        className="size-3.5 shrink-0 text-primary"
                        aria-label={SCHEDULE_TASK_KIND_LABELS.milestone}
                        role="img"
                      />
                    )}
                    {t.name}
                  </span>
                  {t.blockCode && (
                    <span className="block text-xs text-muted-foreground">Block {t.blockCode}</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  {milestone ? (
                    <D value={t.plannedFinish} />
                  ) : (
                    <span className="block whitespace-nowrap">
                      <D value={t.plannedStart} />
                      <span className="block text-muted-foreground">
                        to <D value={t.plannedFinish} />
                      </span>
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2">
                  <D value={t.forecastFinish} />
                </td>
                <td className="px-3 py-2">
                  {t.actualStart || t.actualFinish ? (
                    milestone ? (
                      <D value={t.actualFinish} />
                    ) : (
                      <span className="block whitespace-nowrap">
                        <D value={t.actualStart} />
                        <span className="block text-muted-foreground">
                          {t.actualFinish ? (
                            <>
                              to <D value={t.actualFinish} />
                            </>
                          ) : (
                            'not finished'
                          )}
                        </span>
                      </span>
                    )
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-3 py-2">
                  <StateBadge state={t.state} />
                  <span className="tabular block pt-1 text-xs text-muted-foreground">
                    {t.percentComplete}% done
                  </span>
                </td>
                <td className="px-3 py-2">
                  <Delay days={t.delayDays} />
                  {t.alerts.length > 0 && (
                    <span className="flex flex-wrap gap-1 pt-1">
                      {t.alerts.map((a, k) => (
                        <AlertBadge key={k} alert={a} />
                      ))}
                    </span>
                  )}
                  {t.delayDays > 0 && t.delayReason && (
                    <span className="block text-xs text-muted-foreground">{t.delayReason}</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <span className="flex flex-nowrap gap-1">
                    {canEdit && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Record progress for ${t.name}`}
                        title="Record progress"
                        onClick={() => actions.onProgress(t)}
                      >
                        <ListChecks aria-hidden />
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Edit ${t.name}`}
                        title="Edit"
                        onClick={() => actions.onEdit(t)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Move ${t.name} up`}
                        title="Move up"
                        disabled={i === 0}
                        onClick={() => actions.onMove(t, 'up')}
                      >
                        <ArrowUp aria-hidden />
                      </Button>
                    )}
                    {canEdit && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Move ${t.name} down`}
                        title="Move down"
                        disabled={i === tasks.length - 1}
                        onClick={() => actions.onMove(t, 'down')}
                      >
                        <ArrowDown aria-hidden />
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label={`History of ${t.name}`}
                      title="History"
                      onClick={() => actions.onHistory(t)}
                    >
                      <History aria-hidden />
                    </Button>
                    {mayDelete && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Delete ${t.name}`}
                        title="Delete"
                        onClick={() => actions.onDelete(t)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
