import {
  ALERT_SEVERITY,
  type AlertSeverity,
  SCHEDULE_ALERT_LABELS,
  SCHEDULE_ERROR_CODES,
  type ScheduleAlert,
  TASK_STATE_LABELS,
  type TaskState,
} from '@erp/shared';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { cn } from '@/lib/cn';

export const isScheduleStale = (e: unknown): boolean =>
  isApiError(e) && e.code === SCHEDULE_ERROR_CODES.stale;

const SEVERITY_TONE: Record<AlertSeverity, BadgeTone> = {
  danger: 'danger',
  warning: 'warning',
  info: 'info',
};
export const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  danger: 'Serious',
  warning: 'Warning',
  info: 'For information',
};

export function AlertBadge({ alert }: { alert: Pick<ScheduleAlert, 'kind'> }) {
  return (
    <Badge tone={SEVERITY_TONE[ALERT_SEVERITY[alert.kind]]}>
      {SCHEDULE_ALERT_LABELS[alert.kind]}
    </Badge>
  );
}

const STATE_TONE: Record<TaskState, BadgeTone> = {
  not_started: 'neutral',
  in_progress: 'info',
  done: 'success',
};
export function StateBadge({ state }: { state: TaskState }) {
  return <Badge tone={STATE_TONE[state]}>{TASK_STATE_LABELS[state]}</Badge>;
}

const dayWord = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** "10 days late", "On time" or "5 days early"; late is red, early or on time is calm. */
export function delayText(days: number): { text: string; className: string } {
  if (days > 0) return { text: `${dayWord(days)} late`, className: 'text-danger font-medium' };
  if (days < 0) return { text: `${dayWord(-days)} early`, className: 'text-success-foreground' };
  return { text: 'On time', className: 'text-muted-foreground' };
}

export function Delay({ days, className }: { days: number | null; className?: string }) {
  if (days === null) return <span className="text-muted-foreground">—</span>;
  const d = delayText(days);
  return <span className={cn('tabular whitespace-nowrap', d.className, className)}>{d.text}</span>;
}

/** The API's problems start with a field name ("delayReason: ..."); people do not need it. */
export const plainProblem = (p: string): string => p.replace(/^[a-zA-Z]+: /, '');

/** A time of day in India for the history list. */
export const timeInIndia = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
