import {
  ESTIMATE_NOTE_MAX,
  ESTIMATE_REASON_MAX,
  ESTIMATE_TITLE_MAX,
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
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { estimatesClient, invalidateEstimates } from '@/data/estimates';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isEstimateStale } from './common';

/** Shared shell: a small form dialog that reports server errors and a stale copy. */
function FormDialog({
  title,
  description,
  onClose,
  onSubmit,
  pending,
  error,
  confirmLabel,
  danger,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  onSubmit: () => void;
  pending: boolean;
  error: unknown;
  confirmLabel: string;
  danger?: boolean;
  children?: React.ReactNode;
}) {
  const queryClient = useQueryClient();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <form
          noValidate
          aria-label={title}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          {children}
          {error && isEstimateStale(error) ? (
            <StaleNotice
              what="estimate"
              onReload={() => {
                void invalidateEstimates(queryClient);
                onClose();
              }}
            />
          ) : (
            <ErrorList error={error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={pending}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Approve a submitted version, with an optional note that goes in the approval record. */
export function ApproveDialog({
  estimate,
  onClose,
}: {
  estimate: EstimateSummary;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const label = estimateVersionLabel(estimate.version);
  const [note, setNote] = useState('');
  const run = useMutation({
    mutationFn: () => estimatesClient().approve(estimate.id, estimate.updatedAt, note.trim()),
    onSuccess: async () => {
      await invalidateEstimates(queryClient);
      toast.success(`${label} approved. It is now the current budget.`);
      onClose();
    },
  });
  return (
    <FormDialog
      title={`Approve ${label}?`}
      description={`${label} becomes the project's budget baseline and can no longer be changed. The baseline it replaces is marked superseded.`}
      onClose={onClose}
      onSubmit={() => run.mutate()}
      pending={run.isPending}
      error={run.error}
      confirmLabel={`Approve ${label}`}
    >
      <FormField label="Note (optional)" hint="Kept with the approval.">
        <Textarea
          value={note}
          maxLength={ESTIMATE_REASON_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Send a submitted version back to draft; the reason is required and shown to the preparer. */
export function ReturnDialog({
  estimate,
  onClose,
}: {
  estimate: EstimateSummary;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const label = estimateVersionLabel(estimate.version);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problem = reason.trim() === '' ? 'Say why it goes back.' : undefined;
  const run = useMutation({
    mutationFn: () =>
      estimatesClient().returnToDraft(estimate.id, estimate.updatedAt, reason.trim()),
    onSuccess: async () => {
      await invalidateEstimates(queryClient);
      toast.success(`${label} returned to draft.`);
      onClose();
    },
  });
  return (
    <FormDialog
      title={`Return ${label} to draft?`}
      description="It goes back to the person preparing it, who can change it and submit it again."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!problem) run.mutate();
      }}
      pending={run.isPending}
      error={run.error}
      confirmLabel="Return to draft"
    >
      <FormField label="Reason" required error={tried ? problem : undefined}>
        <Textarea
          value={reason}
          maxLength={ESTIMATE_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Change the title and note of a draft. */
export function EditEstimateDialog({
  estimate,
  onClose,
}: {
  estimate: EstimateSummary;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(estimate.title);
  const [note, setNote] = useState(estimate.note ?? '');
  const [tried, setTried] = useState(false);
  const problem = title.trim() === '' ? 'Enter a title.' : undefined;
  const run = useMutation({
    mutationFn: () =>
      estimatesClient().update(estimate.id, {
        title: title.trim(),
        note: note.trim() === '' ? null : note.trim(),
        expectedUpdatedAt: estimate.updatedAt,
      }),
    onSuccess: async () => {
      await invalidateEstimates(queryClient);
      toast.success('Estimate saved.');
      onClose();
    },
  });
  return (
    <FormDialog
      title="Edit title and note"
      description="Only a draft can be changed."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!problem) run.mutate();
      }}
      pending={run.isPending}
      error={run.error}
      confirmLabel="Save"
    >
      <FormField label="Title" required error={tried ? problem : undefined}>
        <Input
          value={title}
          maxLength={ESTIMATE_TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
        />
      </FormField>
      <FormField label="Note">
        <Textarea
          value={note}
          maxLength={ESTIMATE_NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
