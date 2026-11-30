import {
  NUMBERING_RESETS,
  NUMBERING_SCOPES,
  type NumberingReset,
  type NumberingScope,
  type NumberingSeries,
  formatDocumentNumber,
  numberingProblems,
  toIsoDateInIndia,
  updateNumberingRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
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
import { settingsClient, settingsKeys } from '@/data/settings';
import { ErrorList, ProblemList } from './shared';

const RESET_LABELS: Record<NumberingReset, string> = {
  yearly: 'Every financial year',
  never: 'Never',
};
const SCOPE_LABELS: Record<NumberingScope, string> = {
  company: 'Whole company',
  project: 'Each project',
};
const SAMPLE_PROJECT = 'PROJ-01';

export function NumberingTab({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: settingsKeys.numbering,
    queryFn: () => settingsClient().listNumbering(),
  });
  const [editing, setEditing] = useState<NumberingSeries | null>(null);

  if (query.isPending) return <LoadingState label="Loading numbering series…" rows={5} />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the numbering series"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  if (query.data.length === 0) {
    return (
      <EmptyState
        title="No numbering series yet"
        description="Series appear here as documents are added in later phases."
      />
    );
  }

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">
        How each kind of document is numbered. A series cannot be changed in a way that repeats
        numbers. GST invoice numbers have extra limits: verify with the company&apos;s CA before
        go-live.
      </p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table aria-label="Numbering series" className="w-full text-left text-sm">
          <thead className="bg-surface-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Document
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Pattern
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Next number
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Restarts
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Counted per
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Issued
              </th>
              {canEdit && (
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {query.data.map((s) => (
              <tr key={s.key} className="border-t border-border">
                <th scope="row" className="px-3 py-2 font-medium">
                  {s.label}
                  {s.gstDocument && (
                    <Badge tone="info" className="ml-2">
                      GST
                    </Badge>
                  )}
                </th>
                <td className="px-3 py-2 font-mono text-xs">{s.pattern}</td>
                <td className="tabular px-3 py-2 font-mono text-xs">{s.nextPreview}</td>
                <td className="px-3 py-2">{RESET_LABELS[s.reset]}</td>
                <td className="px-3 py-2">{SCOPE_LABELS[s.scope]}</td>
                <td className="tabular px-3 py-2 text-right">{s.issuedCount}</td>
                {canEdit && (
                  <td className="px-3 py-2 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Edit ${s.label}`}
                      onClick={() => setEditing(s)}
                    >
                      Edit
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <EditSeriesDialog series={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EditSeriesDialog({ series, onClose }: { series: NumberingSeries; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [pattern, setPattern] = useState(series.pattern);
  const [reset, setReset] = useState<NumberingReset>(series.reset);
  const [scope, setScope] = useState<NumberingScope>(series.scope);
  const [startAt, setStartAt] = useState(String(series.startAt));

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof settingsClient>['saveNumbering']>[1]) =>
      settingsClient().saveNumbering(series.key, input),
    onSuccess: (saved) => {
      queryClient.setQueryData<NumberingSeries[]>(settingsKeys.numbering, (list) =>
        list?.map((s) => (s.key === saved.key ? saved : s)),
      );
      toast.success(`Saved the ${series.label.toLowerCase()} series.`);
      onClose();
    },
  });

  const problems = numberingProblems({ pattern, reset, scope }, series.gstDocument);
  const parsed = updateNumberingRequestSchema.safeParse({ pattern, reset, scope, startAt });
  const startError =
    /^\d+$/.test(startAt.trim()) && parsed.success
      ? undefined
      : 'Enter a whole number from 1 to 999,999,999.';
  const preview =
    problems.length === 0 && !startError
      ? formatDocumentNumber(pattern.trim(), {
          date: toIsoDateInIndia(new Date()),
          sequence: Number(startAt),
          projectCode: SAMPLE_PROJECT,
        })
      : null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!parsed.success || problems.length > 0 || startError) return;
    save.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Edit numbering: {series.label}</DialogTitle>
        <DialogDescription>
          Use {'{FY}'} (2026-27), {'{FYS}'} (26-27), {'{PROJECT}'} and exactly one {'{SEQ:4}'} for
          the running number (the 4 is how many digits).
        </DialogDescription>
        <form noValidate onSubmit={onSubmit} className="space-y-4">
          <FormField label="Pattern" required>
            <Input
              value={pattern}
              spellCheck={false}
              className="font-mono"
              aria-invalid={problems.length > 0 || undefined}
              onChange={(e) => {
                save.reset();
                setPattern(e.target.value);
              }}
            />
          </FormField>
          <ProblemList problems={problems} />
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Restarts at the start of">
              <NativeSelect
                value={reset}
                onChange={(e) => setReset(e.target.value as NumberingReset)}
              >
                {NUMBERING_RESETS.map((r) => (
                  <option key={r} value={r}>
                    {RESET_LABELS[r]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Counted per">
              <NativeSelect
                value={scope}
                onChange={(e) => setScope(e.target.value as NumberingScope)}
              >
                {NUMBERING_SCOPES.map((r) => (
                  <option key={r} value={r}>
                    {SCOPE_LABELS[r]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          </div>
          <FormField
            label="First number"
            error={startError}
            hint="Used when a new year or project starts."
          >
            <Input
              inputMode="numeric"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
            />
          </FormField>
          <p className="text-sm" aria-live="polite">
            <span className="text-muted-foreground">Preview: </span>
            {preview ? (
              <span className="font-mono">{preview}</span>
            ) : (
              <span className="text-muted-foreground">fix the problems above to see it</span>
            )}
          </p>
          <ErrorList error={save.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={save.isPending}
              disabled={problems.length > 0 || !!startError}
            >
              Save series
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
