import {
  INDENT_PRIORITIES,
  INDENT_PRIORITY_LABELS,
  INDENT_PURPOSE_MAX,
  INDENT_REASON_MAX,
  INDENT_REQUIRED_BY_MAX_DAYS,
  type IndentDetail,
  type IndentPriority,
  OVER_BUDGET_RULE_HELP,
} from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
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
import {
  invalidateIndents,
  useApproveIndent,
  useCancelIndent,
  useRejectIndent,
  useReturnIndent,
  useSubmitIndent,
  useUpdateIndent,
} from '@/data/indents';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isIndentStale } from './common';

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
  disabled,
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
  disabled?: boolean;
  children?: React.ReactNode;
}) {
  const queryClient = useQueryClient();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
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
          {error && isIndentStale(error) ? (
            <StaleNotice
              what="indent"
              onReload={() => {
                void invalidateIndents(queryClient);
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
            <Button
              type="submit"
              variant={danger ? 'danger' : 'primary'}
              loading={pending}
              disabled={disabled}
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const label = (indent: IndentDetail) => indent.number ?? 'this indent';

/** Change the header of a draft: purpose, required-by date, priority and block. */
export function EditIndentDialog({
  indent,
  onClose,
}: {
  indent: IndentDetail;
  onClose: () => void;
}) {
  const [purpose, setPurpose] = useState(indent.purpose ?? '');
  const [requiredBy, setRequiredBy] = useState(indent.requiredBy);
  const [priority, setPriority] = useState<IndentPriority>(indent.priority);
  const [blockId, setBlockId] = useState(indent.blockId ?? '');
  const [tried, setTried] = useState(false);
  const blocks = useQuery({
    queryKey: projectMasterKeys.blocks(indent.projectId),
    queryFn: () => projectMasterClient().listBlocks(indent.projectId),
  });
  const active = (blocks.data ?? []).filter((b) => b.active || b.id === indent.blockId);
  const currentMissing = indent.blockId && !active.some((b) => b.id === indent.blockId);
  const problem = requiredBy === '' ? 'Choose the date it is needed by.' : undefined;
  const update = useUpdateIndent();
  return (
    <FormDialog
      title="Edit indent details"
      description="Only a draft can be changed."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        update.mutate(
          {
            id: indent.id,
            input: {
              purpose: purpose.trim() === '' ? null : purpose.trim(),
              requiredBy,
              priority,
              blockId: blockId === '' ? null : blockId,
              expectedUpdatedAt: indent.updatedAt,
            },
          },
          {
            onSuccess: () => {
              toast.success('Indent saved.');
              onClose();
            },
          },
        );
      }}
      pending={update.isPending}
      error={update.error}
      confirmLabel="Save"
    >
      <FormField label="Purpose" hint="What the material is for.">
        <Textarea
          value={purpose}
          maxLength={INDENT_PURPOSE_MAX}
          onChange={(e) => setPurpose(e.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Required by" required error={tried ? problem : undefined}>
          <Input type="date" value={requiredBy} onChange={(e) => setRequiredBy(e.target.value)} />
        </FormField>
        <FormField label="Priority">
          <NativeSelect
            value={priority}
            onChange={(e) => setPriority(e.target.value as IndentPriority)}
          >
            {INDENT_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {INDENT_PRIORITY_LABELS[p]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>
      <FormField label="Block" hint="Optional.">
        <NativeSelect value={blockId} onChange={(e) => setBlockId(e.target.value)}>
          <option value="">No block</option>
          {currentMissing && (
            <option value={indent.blockId ?? ''}>{indent.blockName} (current)</option>
          )}
          {active.map((b) => (
            <option key={b.id} value={b.id}>
              {b.code} {b.name}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <p className="text-xs text-muted-foreground">
        The date can be up to {INDENT_REQUIRED_BY_MAX_DAYS} days ahead.
      </p>
    </FormDialog>
  );
}

/** Submit a draft; when the budget check is over, say why and what the rule does. */
export function SubmitIndentDialog({
  indent,
  onClose,
}: {
  indent: IndentDetail;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const over = indent.budget.overBudget;
  const blocked = over && indent.overBudgetRule === 'block';
  const problem = over && reason.trim() === '' ? 'Say why this indent is over budget.' : undefined;
  const submit = useSubmitIndent();
  return (
    <FormDialog
      title="Submit this indent?"
      description="It goes to the approver and cannot be changed while it waits. You can withdraw it."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem || blocked) return;
        submit.mutate(
          {
            id: indent.id,
            expectedUpdatedAt: indent.updatedAt,
            ...(over ? { overBudgetReason: reason.trim() } : {}),
          },
          {
            onSuccess: (saved) => {
              toast.success(`${saved.number ?? 'Indent'} submitted for approval.`);
              onClose();
            },
          },
        );
      }}
      pending={submit.isPending}
      error={submit.error}
      confirmLabel="Submit indent"
      disabled={blocked}
    >
      {over && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">This indent is over budget.</span>{' '}
            {OVER_BUDGET_RULE_HELP[indent.overBudgetRule]}
          </p>
        </div>
      )}
      {over && !blocked && (
        <FormField
          label="Reason for going over budget"
          required
          error={tried ? problem : undefined}
        >
          <Textarea
            value={reason}
            maxLength={INDENT_REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

/** Approve a submitted indent, with an optional note kept in the approval record. */
export function ApproveIndentDialog({
  indent,
  onClose,
}: {
  indent: IndentDetail;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const approve = useApproveIndent();
  return (
    <FormDialog
      title={`Approve ${label(indent)}?`}
      description="It is approved at this step. Anything further the route needs is still to come."
      onClose={onClose}
      onSubmit={() =>
        approve.mutate(
          {
            id: indent.id,
            expectedUpdatedAt: indent.updatedAt,
            ...(note.trim() ? { note: note.trim() } : {}),
          },
          {
            onSuccess: () => {
              toast.success('Approval recorded.');
              onClose();
            },
          },
        )
      }
      pending={approve.isPending}
      error={approve.error}
      confirmLabel="Approve"
    >
      <FormField label="Note (optional)" hint="Kept with the approval.">
        <Textarea
          value={note}
          maxLength={INDENT_REASON_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

export type ReasonKind = 'return' | 'reject' | 'cancel';

const REASON_TEXT: Record<
  ReasonKind,
  { title: string; description: string; confirm: string; done: string; danger: boolean }
> = {
  return: {
    title: 'Return to draft?',
    description: 'It goes back to the person who raised it, who can change it and submit it again.',
    confirm: 'Return to draft',
    done: 'Indent returned to draft.',
    danger: false,
  },
  reject: {
    title: 'Reject this indent?',
    description: 'A rejected indent is final. The person who raised it sees your reason.',
    confirm: 'Reject indent',
    done: 'Indent rejected.',
    danger: true,
  },
  cancel: {
    title: 'Cancel this indent?',
    description: 'A cancelled indent is closed and no longer counts against the budget.',
    confirm: 'Cancel indent',
    done: 'Indent cancelled.',
    danger: true,
  },
};

/** Return, reject or cancel: always with the reason. */
export function ReasonDialog({
  kind,
  indent,
  onClose,
}: {
  kind: ReasonKind;
  indent: IndentDetail;
  onClose: () => void;
}) {
  const text = REASON_TEXT[kind];
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problem = reason.trim() === '' ? 'Give the reason.' : undefined;
  const returned = useReturnIndent();
  const rejected = useRejectIndent();
  const cancelled = useCancelIndent();
  const run = kind === 'return' ? returned : kind === 'reject' ? rejected : cancelled;
  return (
    <FormDialog
      title={text.title}
      description={text.description}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        run.mutate(
          { id: indent.id, expectedUpdatedAt: indent.updatedAt, reason: reason.trim() },
          {
            onSuccess: () => {
              toast.success(text.done);
              onClose();
            },
          },
        );
      }}
      pending={run.isPending}
      error={run.error}
      confirmLabel={text.confirm}
      danger={text.danger}
    >
      <FormField label="Reason" required error={tried ? problem : undefined}>
        <Textarea
          value={reason}
          maxLength={INDENT_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
