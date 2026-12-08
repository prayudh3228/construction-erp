import {
  ESTIMATE_TITLE_MAX,
  type EstimateSource,
  type EstimateSummary,
  estimateVersionLabel,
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
import { estimatesClient, invalidateEstimates } from '@/data/estimates';
import { ErrorList } from '../settings/shared';

const SOURCES: { value: EstimateSource; label: string; hint: string }[] = [
  { value: 'blank', label: 'Blank', hint: 'Start with no lines.' },
  {
    value: 'boq',
    label: 'From the approved BOQ',
    hint: 'Quantities and cost codes come across. Tender rates do not: enter your own cost rates.',
  },
  { value: 'estimate', label: 'Copy of an earlier version', hint: 'Lines and rates are copied.' },
];

/** Start the next version of a project's estimate. */
export function NewVersionDialog({
  projectId,
  versions,
  onClose,
  onCreated,
}: {
  projectId: string;
  versions: EstimateSummary[];
  onClose: () => void;
  onCreated: (e: EstimateSummary) => void;
}) {
  const queryClient = useQueryClient();
  const [source, setSource] = useState<EstimateSource>('blank');
  const [copyOf, setCopyOf] = useState(versions[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [tried, setTried] = useState(false);

  const copyProblem =
    source === 'estimate' && copyOf === '' ? 'Choose the version to copy.' : undefined;
  const create = useMutation({
    mutationFn: () =>
      estimatesClient().create({
        projectId,
        source,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(source === 'estimate' ? { sourceEstimateId: copyOf } : {}),
      }),
    onSuccess: async (made) => {
      await invalidateEstimates(queryClient);
      toast.success(`${estimateVersionLabel(made.version)} started as a draft.`);
      onCreated(made);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>New estimate version</DialogTitle>
        <DialogDescription>
          A new draft is started. A project can have one draft or waiting version at a time.
        </DialogDescription>
        <form
          noValidate
          aria-label="New estimate version"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (!copyProblem) create.mutate();
          }}
        >
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Start from</legend>
            {SOURCES.map((s) => (
              <label key={s.value} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="estimate-source"
                  className="mt-1"
                  checked={source === s.value}
                  onChange={() => setSource(s.value)}
                />
                <span>
                  <span className="font-medium">{s.label}</span>
                  <span className="block text-xs text-muted-foreground">{s.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {source === 'estimate' && (
            <FormField label="Version to copy" required error={tried ? copyProblem : undefined}>
              <NativeSelect value={copyOf} onChange={(e) => setCopyOf(e.target.value)}>
                <option value="">Choose a version</option>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {estimateVersionLabel(v.version)} · {v.title}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          )}
          <FormField label="Title (optional)" hint="Left empty, it is named after the version.">
            <Input
              value={title}
              maxLength={ESTIMATE_TITLE_MAX}
              onChange={(e) => setTitle(e.target.value)}
            />
          </FormField>
          <ErrorList error={create.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Start draft
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
