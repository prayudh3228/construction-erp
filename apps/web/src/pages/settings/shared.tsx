import { type FormEvent, type ReactNode, useState } from 'react';
import { isApiError } from '@/api/client';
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

export const GENERIC_ERROR = 'Something went wrong. Please try again.';
export const errorText = (e: unknown) => (e instanceof Error ? e.message : GENERIC_ERROR);

/** An API error: the message, then the list of reasons the server gave (if any). */
export function ErrorList({ error }: { error: unknown }) {
  if (!error) return null;
  const details = isApiError(error) ? error.details : [];
  return (
    <div role="alert" className="rounded-md border border-danger/25 bg-danger-subtle p-3 text-sm">
      <p className="text-danger-foreground">{errorText(error)}</p>
      {details.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-danger-foreground">
          {details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Problems found while typing (not server errors). Announced politely as they change. */
export function ProblemList({ problems }: { problems: string[] }) {
  if (problems.length === 0) return null;
  return (
    <ul role="alert" className="list-disc space-y-0.5 pl-5 text-sm text-danger">
      {problems.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

/** Bottom row of a tab: the Save button (hidden for people who may only view). */
export function SaveBar({
  canEdit,
  busy,
  disabled,
  label = 'Save',
  children,
}: {
  canEdit: boolean;
  busy: boolean;
  disabled?: boolean;
  label?: string;
  children?: ReactNode;
}) {
  if (!canEdit) {
    return (
      <p className="text-sm text-muted-foreground">
        You can view these settings but not change them.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" loading={busy} disabled={disabled}>
        {label}
      </Button>
      {children}
    </div>
  );
}

/** Asks for the signed-in admin's own password, then runs the action (same pattern as Roles). */
export function PasswordConfirmDialog({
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
  run: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) {
      setMissing(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await run(password);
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
        <form noValidate onSubmit={(e) => void submit(e)} className="space-y-4">
          <FormField
            label="Your password"
            required
            error={missing && !password ? 'Enter your password to confirm.' : undefined}
          >
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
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

/** Zod issues to { field: first message }. */
export function issueMap(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = String(i.path[0] ?? '');
    out[key] ??= i.message;
  }
  return out;
}
