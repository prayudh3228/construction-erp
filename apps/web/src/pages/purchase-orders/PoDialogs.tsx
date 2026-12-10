import {
  PO_ISSUE_METHODS,
  PO_ISSUE_METHOD_LABELS,
  PO_REASON_MAX,
  PO_SHORT_TEXT_MAX,
  PO_TEXT_MAX,
  PO_DELIVERY_MAX_DAYS,
  PO_TERMS_MAX,
  type PoDetail,
  type PoIssueMethod,
  toIsoDateInIndia,
} from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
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
  invalidatePurchaseOrders,
  useAcknowledgePo,
  useApprovePo,
  useCancelPo,
  useClosePo,
  useIssuePo,
  useRejectPo,
  useReschedulePo,
  useReturnPo,
  useRevisePo,
  useSubmitPo,
  useUpdatePo,
} from '@/data/purchase-orders';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { isPoStale, poRuleHelp, useVendors } from './common';

/** Shared shell: a small form dialog that reports server errors and a stale copy. */
export function FormDialog({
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
  children?: ReactNode;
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
          {error && isPoStale(error) ? (
            <StaleNotice
              what="purchase order"
              onReload={() => {
                void invalidatePurchaseOrders(queryClient);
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

const label = (po: PoDetail) => po.number ?? 'this purchase order';
const text = (v: string) => (v.trim() === '' ? null : v.trim());

/** Change the header of a draft: vendor, block, delivery, contact and terms. */
export function EditPoDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const [vendorId, setVendorId] = useState(po.vendorId ?? '');
  const [blockId, setBlockId] = useState(po.blockId ?? '');
  const [expectedDelivery, setExpectedDelivery] = useState(po.expectedDelivery);
  const [deliveryAddress, setDeliveryAddress] = useState(po.deliveryAddress ?? '');
  const [contactName, setContactName] = useState(po.contactName ?? '');
  const [contactPhone, setContactPhone] = useState(po.contactPhone ?? '');
  const [paymentTerms, setPaymentTerms] = useState(po.paymentTerms ?? '');
  const [terms, setTerms] = useState(po.terms ?? '');
  const [notes, setNotes] = useState(po.notes ?? '');
  const [tried, setTried] = useState(false);
  const { vendors } = useVendors();
  const blocks = useQuery({
    queryKey: projectMasterKeys.blocks(po.projectId),
    queryFn: () => projectMasterClient().listBlocks(po.projectId),
  });
  const activeBlocks = (blocks.data ?? []).filter((b) => b.active || b.id === po.blockId);
  const blockMissing = po.blockId && !activeBlocks.some((b) => b.id === po.blockId);
  const vendorMissing = po.vendorId && !vendors.some((v) => v.id === po.vendorId);
  const problems = {
    expectedDelivery:
      expectedDelivery === '' ? 'Choose the date the material is expected.' : undefined,
    terms: terms.length > PO_TERMS_MAX ? `Use at most ${PO_TERMS_MAX} characters.` : undefined,
  };
  const update = useUpdatePo();
  return (
    <FormDialog
      title="Edit purchase order details"
      description="Only a draft can be changed."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problems.expectedDelivery || problems.terms) return;
        update.mutate(
          {
            id: po.id,
            input: {
              vendorId: vendorId === '' ? null : vendorId,
              blockId: blockId === '' ? null : blockId,
              expectedDelivery,
              deliveryAddress: text(deliveryAddress),
              contactName: text(contactName),
              contactPhone: text(contactPhone),
              paymentTerms: text(paymentTerms),
              terms: text(terms),
              notes: text(notes),
              expectedUpdatedAt: po.updatedAt,
            },
          },
          {
            onSuccess: () => {
              toast.success('Purchase order saved.');
              onClose();
            },
          },
        );
      }}
      pending={update.isPending}
      error={update.error}
      confirmLabel="Save"
    >
      <FormField label="Vendor" hint="Only active creditors in the party master are listed.">
        <NativeSelect value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
          <option value="">Choose a vendor</option>
          {vendorMissing && <option value={po.vendorId ?? ''}>{po.vendorName} (current)</option>}
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.tallyName}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Block" hint="Optional.">
          <NativeSelect value={blockId} onChange={(e) => setBlockId(e.target.value)}>
            <option value="">No block</option>
            {blockMissing && <option value={po.blockId ?? ''}>{po.blockName} (current)</option>}
            {activeBlocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} {b.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField
          label="Expected delivery"
          required
          error={tried ? problems.expectedDelivery : undefined}
          hint={`Up to ${PO_DELIVERY_MAX_DAYS} days ahead.`}
        >
          <Input
            type="date"
            value={expectedDelivery}
            onChange={(e) => setExpectedDelivery(e.target.value)}
          />
        </FormField>
      </div>
      <FormField label="Delivery address">
        <Textarea
          value={deliveryAddress}
          maxLength={PO_SHORT_TEXT_MAX}
          onChange={(e) => setDeliveryAddress(e.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Contact at site">
          <Input
            value={contactName}
            maxLength={120}
            onChange={(e) => setContactName(e.target.value)}
          />
        </FormField>
        <FormField label="Contact phone">
          <Input
            value={contactPhone}
            maxLength={30}
            inputMode="tel"
            onChange={(e) => setContactPhone(e.target.value)}
          />
        </FormField>
      </div>
      <FormField label="Payment terms">
        <Input
          value={paymentTerms}
          maxLength={PO_SHORT_TEXT_MAX}
          onChange={(e) => setPaymentTerms(e.target.value)}
        />
      </FormField>
      <FormField label="Terms" error={tried ? problems.terms : undefined}>
        <Textarea className="min-h-32" value={terms} onChange={(e) => setTerms(e.target.value)} />
      </FormField>
      <FormField label="Notes" hint="Kept on the order; printed for the vendor.">
        <Textarea
          value={notes}
          maxLength={PO_TEXT_MAX}
          onChange={(e) => setNotes(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Submit a draft; when the budget check is over, say why and what the rule does. */
export function SubmitPoDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const over = po.budget.overBudget;
  const blocked = over && po.overBudgetRule === 'block';
  const problem =
    over && reason.trim() === '' ? 'Say why this purchase order is over budget.' : undefined;
  const submit = useSubmitPo();
  return (
    <FormDialog
      title="Submit this purchase order?"
      description="It gets its number and goes to the approver. It cannot be changed while it waits; you can withdraw it."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem || blocked) return;
        submit.mutate(
          {
            id: po.id,
            expectedUpdatedAt: po.updatedAt,
            ...(over ? { overBudgetReason: reason.trim() } : {}),
          },
          {
            onSuccess: (saved) => {
              toast.success(`${saved.number ?? 'Purchase order'} submitted for approval.`);
              onClose();
            },
          },
        );
      }}
      pending={submit.isPending}
      error={submit.error}
      confirmLabel="Submit purchase order"
      disabled={blocked}
    >
      {over && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">This purchase order is over budget.</span>{' '}
            {poRuleHelp(po.overBudgetRule)}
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
            maxLength={PO_REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

/** Approve a submitted order, with an optional note kept in the approval record. */
export function ApprovePoDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const [note, setNote] = useState('');
  const approve = useApprovePo();
  return (
    <FormDialog
      title={`Approve ${label(po)}?`}
      description="It is approved at this step. Anything further the route needs is still to come."
      onClose={onClose}
      onSubmit={() =>
        approve.mutate(
          {
            id: po.id,
            expectedUpdatedAt: po.updatedAt,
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
          maxLength={PO_REASON_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

export type PoReasonKind = 'return' | 'reject' | 'cancel' | 'revise' | 'close';

const REASON_TEXT: Record<
  PoReasonKind,
  { title: string; description: string; confirm: string; done: string; danger: boolean }
> = {
  return: {
    title: 'Return to draft?',
    description: 'It goes back to Purchase, who can change it and submit it again.',
    confirm: 'Return to draft',
    done: 'Purchase order returned to draft.',
    danger: false,
  },
  reject: {
    title: 'Reject this purchase order?',
    description: 'A rejected order is final. The person who raised it sees your reason.',
    confirm: 'Reject purchase order',
    done: 'Purchase order rejected.',
    danger: true,
  },
  cancel: {
    title: 'Cancel this purchase order?',
    description:
      'A cancelled order is closed and no longer counts against the budget or the indent.',
    confirm: 'Cancel purchase order',
    done: 'Purchase order cancelled.',
    danger: true,
  },
  revise: {
    title: 'Revise this purchase order?',
    description:
      'It goes back to draft as the next revision, keeps its number and must be approved again.',
    confirm: 'Start revision',
    done: 'Revision started. Change the order and submit it again.',
    danger: false,
  },
  close: {
    title: 'Close this purchase order?',
    description: 'Close it when the material has arrived or nothing more is expected.',
    confirm: 'Close purchase order',
    done: 'Purchase order closed.',
    danger: false,
  },
};

/** Return, reject, cancel, revise or close: always with the reason. */
export function PoReasonDialog({
  kind,
  po,
  onClose,
}: {
  kind: PoReasonKind;
  po: PoDetail;
  onClose: () => void;
}) {
  const t = REASON_TEXT[kind];
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problem = reason.trim() === '' ? 'Give the reason.' : undefined;
  const returned = useReturnPo();
  const rejected = useRejectPo();
  const cancelled = useCancelPo();
  const revised = useRevisePo();
  const closed = useClosePo();
  const run = {
    return: returned,
    reject: rejected,
    cancel: cancelled,
    revise: revised,
    close: closed,
  }[kind];
  return (
    <FormDialog
      title={t.title}
      description={t.description}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        run.mutate(
          { id: po.id, expectedUpdatedAt: po.updatedAt, reason: reason.trim() },
          {
            onSuccess: () => {
              toast.success(t.done);
              onClose();
            },
          },
        );
      }}
      pending={run.isPending}
      error={run.error}
      confirmLabel={t.confirm}
      danger={t.danger}
    >
      <FormField label="Reason" required error={tried ? problem : undefined}>
        <Textarea
          value={reason}
          maxLength={PO_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Record that the approved order was sent to the vendor. */
export function IssuePoDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const [issuedOn, setIssuedOn] = useState(toIsoDateInIndia(new Date()));
  const [method, setMethod] = useState<PoIssueMethod>('email');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const problem = issuedOn === '' ? 'Choose the date it was sent.' : undefined;
  const issue = useIssuePo();
  return (
    <FormDialog
      title="Send to vendor"
      description="Record when and how the order went to the vendor. The order is marked as sent."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        issue.mutate(
          {
            id: po.id,
            input: {
              expectedUpdatedAt: po.updatedAt,
              issuedOn,
              method,
              ...(note.trim() ? { note: note.trim() } : {}),
            },
          },
          {
            onSuccess: () => {
              toast.success('Purchase order marked as sent.');
              onClose();
            },
          },
        );
      }}
      pending={issue.isPending}
      error={issue.error}
      confirmLabel="Mark as sent"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Sent on" required error={tried ? problem : undefined}>
          <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
        </FormField>
        <FormField label="Sent by">
          <NativeSelect value={method} onChange={(e) => setMethod(e.target.value as PoIssueMethod)}>
            {PO_ISSUE_METHODS.map((m) => (
              <option key={m} value={m}>
                {PO_ISSUE_METHOD_LABELS[m]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>
      <FormField label="Note (optional)">
        <Textarea
          value={note}
          maxLength={PO_SHORT_TEXT_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Record that the vendor accepted the order. */
export function AcknowledgePoDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const [acknowledgedOn, setAcknowledgedOn] = useState(toIsoDateInIndia(new Date()));
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const problem = acknowledgedOn === '' ? 'Choose the date the vendor accepted.' : undefined;
  const ack = useAcknowledgePo();
  return (
    <FormDialog
      title="Vendor accepted"
      description="Record the date the vendor accepted the order."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problem) return;
        ack.mutate(
          {
            id: po.id,
            input: {
              expectedUpdatedAt: po.updatedAt,
              acknowledgedOn,
              ...(note.trim() ? { note: note.trim() } : {}),
            },
          },
          {
            onSuccess: () => {
              toast.success('Vendor acceptance recorded.');
              onClose();
            },
          },
        );
      }}
      pending={ack.isPending}
      error={ack.error}
      confirmLabel="Save"
    >
      <FormField label="Accepted on" required error={tried ? problem : undefined}>
        <Input
          type="date"
          value={acknowledgedOn}
          onChange={(e) => setAcknowledgedOn(e.target.value)}
        />
      </FormField>
      <FormField label="Note (optional)">
        <Textarea
          value={note}
          maxLength={PO_SHORT_TEXT_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** A new expected delivery date for an approved or sent order, with why. */
export function ReschedulePoDialog({ po, onClose }: { po: PoDetail; onClose: () => void }) {
  const [date, setDate] = useState(po.expectedDelivery);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problems = {
    date: date === '' ? 'Choose the new delivery date.' : undefined,
    reason: reason.trim() === '' ? 'Give the reason.' : undefined,
  };
  const reschedule = useReschedulePo();
  return (
    <FormDialog
      title="Change delivery date"
      description="The order stays approved; the change and the reason are kept in its history."
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problems.date || problems.reason) return;
        reschedule.mutate(
          {
            id: po.id,
            input: {
              expectedUpdatedAt: po.updatedAt,
              expectedDelivery: date,
              reason: reason.trim(),
            },
          },
          {
            onSuccess: () => {
              toast.success('Delivery date changed.');
              onClose();
            },
          },
        );
      }}
      pending={reschedule.isPending}
      error={reschedule.error}
      confirmLabel="Change date"
    >
      <FormField label="New delivery date" required error={tried ? problems.date : undefined}>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </FormField>
      <FormField label="Reason" required error={tried ? problems.reason : undefined}>
        <Textarea
          value={reason}
          maxLength={PO_REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
