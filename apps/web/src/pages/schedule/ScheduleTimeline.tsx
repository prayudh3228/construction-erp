import { type ScheduleTaskView, daysBetween, addDays, formatDate } from '@erp/shared';

const PAD_DAYS = 3;

/**
 * A simple Gantt-like picture: per task a thin bar for the plan and a second for the forecast
 * (or actual) dates, diamonds for milestones and a line for today. Plain divs sized in percent.
 */
export function ScheduleTimeline({ tasks, today }: { tasks: ScheduleTaskView[]; today: string }) {
  if (tasks.length === 0) return null;
  const dates = [today];
  for (const t of tasks) {
    dates.push(t.plannedStart, t.plannedFinish, t.forecastFinish);
    if (t.actualStart) dates.push(t.actualStart);
    if (t.actualFinish) dates.push(t.actualFinish);
  }
  const min = addDays(
    dates.reduce((a, b) => (b < a ? b : a)),
    -PAD_DAYS,
  );
  const max = addDays(
    dates.reduce((a, b) => (b > a ? b : a)),
    PAD_DAYS,
  );
  const span = Math.max(1, daysBetween(min, max));
  const at = (d: string) => (daysBetween(min, d) / span) * 100;
  const bar = (from: string, to: string) => {
    const left = at(from);
    return { left: `${left}%`, width: `${Math.max(0.6, at(to) - left)}%` };
  };
  const todayLeft = `${at(today)}%`;

  return (
    <section aria-labelledby="schedule-timeline-heading" className="space-y-2">
      <h2 id="schedule-timeline-heading" className="text-sm font-semibold">
        Timeline
      </h2>
      <p className="text-xs text-muted-foreground">
        <span className="mr-3 inline-flex items-center gap-1">
          <span className="inline-block h-1.5 w-5 rounded bg-border-strong" aria-hidden /> Planned
        </span>
        <span className="mr-3 inline-flex items-center gap-1">
          <span className="inline-block h-1.5 w-5 rounded bg-primary" aria-hidden /> Actual or
          forecast
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-3 w-px bg-danger" aria-hidden /> Today (
          {formatDate(today)})
        </span>
      </p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <div className="min-w-[640px] divide-y divide-border">
          {tasks.map((t) => {
            const milestone = t.kind === 'milestone';
            const from = t.actualStart ?? t.plannedStart;
            const to = t.actualFinish ?? t.forecastFinish;
            const label = milestone
              ? `${t.name}: milestone planned ${formatDate(t.plannedFinish)}, ${
                  t.actualFinish
                    ? `reached ${formatDate(t.actualFinish)}`
                    : `forecast ${formatDate(t.forecastFinish)}`
                }`
              : `${t.name}: planned ${formatDate(t.plannedStart)} to ${formatDate(
                  t.plannedFinish,
                )}; ${t.actualFinish ? 'finished' : 'forecast finish'} ${formatDate(to)}`;
            return (
              <div key={t.id} className="grid grid-cols-[12rem_1fr] items-center gap-3 px-3 py-1.5">
                <span className="truncate text-xs" title={t.name}>
                  {t.name}
                </span>
                <div role="img" aria-label={label} className="relative h-6">
                  <div
                    aria-hidden
                    className="absolute inset-y-0 w-px bg-danger/70"
                    style={{ left: todayLeft }}
                  />
                  {milestone ? (
                    <>
                      <span
                        aria-hidden
                        className="absolute top-1.5 size-3 -translate-x-1/2 rotate-45 border border-border-strong bg-surface"
                        style={{ left: `${at(t.plannedFinish)}%` }}
                      />
                      {t.forecastFinish !== t.plannedFinish && (
                        <span
                          aria-hidden
                          className="absolute top-1.5 size-3 -translate-x-1/2 rotate-45 bg-primary"
                          style={{ left: `${at(t.forecastFinish)}%` }}
                        />
                      )}
                      {t.forecastFinish === t.plannedFinish && t.actualFinish && (
                        <span
                          aria-hidden
                          className="absolute top-1.5 size-3 -translate-x-1/2 rotate-45 bg-primary"
                          style={{ left: `${at(t.plannedFinish)}%` }}
                        />
                      )}
                    </>
                  ) : (
                    <>
                      <div
                        aria-hidden
                        className="absolute top-1 h-1.5 rounded bg-border-strong"
                        style={bar(t.plannedStart, t.plannedFinish)}
                      />
                      <div
                        aria-hidden
                        className="absolute top-3.5 h-1.5 rounded bg-primary"
                        style={bar(from, to < from ? from : to)}
                      />
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
