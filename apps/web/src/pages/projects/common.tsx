import {
  PROJECT_ERROR_CODES,
  PROJECT_STATUS_LABELS,
  PROJECT_TYPE_LABELS,
  type ProjectStatus,
  type ProjectType,
  formatDate,
} from '@erp/shared';
import { type FormEvent, type ComponentProps, useState } from 'react';
import { isApiError } from '@/api/client';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { fieldBase } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { ErrorList } from '../settings/shared';

const STATUS_TONE: Record<ProjectStatus, BadgeTone> = {
  planned: 'neutral',
  active: 'success',
  on_hold: 'warning',
  completed: 'info',
};

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{PROJECT_STATUS_LABELS[status]}</Badge>;
}

export function TypeBadge({ type }: { type: ProjectType }) {
  return (
    <Badge tone={type === 'development' ? 'info' : 'neutral'}>{PROJECT_TYPE_LABELS[type]}</Badge>
  );
}

/** DD-MM-YYYY, or a dash when there is no date. */
export const showDate = (iso: string | null | undefined): string => (iso ? formatDate(iso) : '—');

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(fieldBase, 'min-h-20 py-2', className)} {...props} />;
}

export const isStale = (e: unknown): boolean =>
  isApiError(e) && e.code === PROJECT_ERROR_CODES.stale;

/** Shown when the record changed under the editor (409). Reload fetches the latest copy. */
export function StaleNotice({
  onReload,
  busy,
  what = 'project',
}: {
  onReload: () => void;
  busy?: boolean;
  what?: string;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
    >
      <p className="flex-1">
        Someone else changed this {what} after you opened it, so your change was not saved. Reload
        to see the latest version, then make your change again.
      </p>
      <Button variant="outline" size="sm" onClick={onReload} loading={busy}>
        Reload
      </Button>
    </div>
  );
}

/** A yes/no question with the server's answer shown if it refuses. */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  danger = false,
  onClose,
  run,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onClose: () => void;
  run: () => Promise<void>;
}) {
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <form onSubmit={(e) => void submit(e)} className="space-y-4">
          <ErrorList error={error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
