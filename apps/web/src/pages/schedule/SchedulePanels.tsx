import { type ScheduleView, formatDate } from '@erp/shared';
import { type ReactNode } from 'react';
import { showInstant } from '../documents/common';
import { AlertBadge, Delay } from './common';

function Card({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-semibold">{children}</dd>
    </div>
  );
}

const dateOrDash = (d: string | null) =>
  d ? <span className="tabular">{formatDate(d)}</span> : <span>—</span>;

/** The project's completion picture at a glance. */
export function CompletionCards({ view }: { view: ScheduleView }) {
  const { completion: c, baseline, project } = view;
  return (
    <dl
      aria-label="Schedule summary"
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
    >
      <Card label="Planned completion">{dateOrDash(project.estimatedCompletion)}</Card>
      <Card label="Forecast completion">{dateOrDash(c.forecastCompletion)}</Card>
      <Card label="Against plan">
        <Delay days={c.delayDays} />
      </Card>
      <Card label="Progress">
        <span className="tabular">{c.progressPercent}%</span>
        <div
          role="progressbar"
          aria-label="Overall progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={c.progressPercent}
          className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted"
        >
          <div className="h-full bg-primary" style={{ width: `${c.progressPercent}%` }} />
        </div>
      </Card>
      <Card label="Done">
        <span className="tabular">
          {c.doneCount} of {c.taskCount}
        </span>
      </Card>
      <Card label="Baseline">
        {baseline ? (
          <span className="font-normal">
            B{baseline.version} set {showInstant(baseline.setAt)} by {baseline.setByName}
          </span>
        ) : (
          <span className="font-normal text-muted-foreground">No baseline</span>
        )}
      </Card>
    </dl>
  );
}

/** Every alert for the project: its own first, then the tasks'. */
export function AlertsPanel({ view }: { view: ScheduleView }) {
  const names = new Map(view.tasks.map((t) => [t.id, t.name]));
  return (
    <section aria-labelledby="schedule-alerts-heading" className="space-y-2">
      <h2 id="schedule-alerts-heading" className="text-sm font-semibold">
        Alerts
      </h2>
      {view.alerts.length === 0 ? (
        <p className="rounded-md border border-border bg-surface-muted p-3 text-sm text-muted-foreground">
          No alerts
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {view.alerts.map((a, i) => (
            <li key={i} className="flex flex-wrap items-start gap-2 px-3 py-2 text-sm">
              <AlertBadge alert={a} />
              <span className="min-w-0 flex-1">
                {a.taskId && <span className="font-medium">{names.get(a.taskId) ?? 'Task'}: </span>}
                {a.message}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
