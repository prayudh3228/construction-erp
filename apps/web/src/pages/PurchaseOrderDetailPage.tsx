import {
  PO_ERROR_CODES,
  PO_STATUS_LABELS,
  type PoDetail,
  type PoLineView,
  SUPPLY_TYPE_LABELS,
  poLabel,
} from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  ArrowLeft,
  Ban,
  CalendarClock,
  Check,
  CheckCheck,
  FilePlus2,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCcw,
  Send,
  SearchX,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  Truck,
  Undo,
  Undo2,
  X,
} from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { isApiError } from '@/api/client';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { IndianDate, Money } from '@/components/format';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import {
  invalidatePurchaseOrders,
  poKeys,
  useDeletePo,
  usePurchaseOrder,
  useRemovePoLine,
  useWithdrawPo,
} from '@/data/purchase-orders';
import { showInstant } from './documents/common';
import { ApprovalPanel } from './indents/IndentPanels';
import { AddFromAwardsDialog } from './purchase-orders/AddFromAwardsDialog';
import { AddFromIndentDialog } from './purchase-orders/AddFromIndentDialog';
import {
  AcknowledgePoDialog,
  ApprovePoDialog,
  EditPoDialog,
  IssuePoDialog,
  PoReasonDialog,
  type PoReasonKind,
  ReschedulePoDialog,
  SubmitPoDialog,
} from './purchase-orders/PoDialogs';
import { PoLineDialog } from './purchase-orders/PoLineDialog';
import { PoLinesTable } from './purchase-orders/PoLinesTable';
import {
  DeliveryPanel,
  HistoryPanel,
  PoBudgetPanel,
  PoReadyPanel,
  RevisionsPanel,
} from './purchase-orders/PoPanels';
import { DeliveryBadge, PoStatusBadge, isPoStale, paiseOf } from './purchase-orders/common';
import { ConfirmDialog, StaleNotice } from './projects/common';
import { ErrorList } from './settings/shared';

const BackLink = () => (
  <Link
    to="/purchase-orders"
    className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline [&_svg]:size-4"
  >
    <ArrowLeft aria-hidden />
    Purchase orders
  </Link>
);

type Dialog =
  | { kind: 'line'; line?: PoLineView }
  | { kind: 'remove'; line: PoLineView }
  | {
      kind:
        | 'edit'
        | 'fromIndent'
        | 'fromAwards'
        | 'submit'
        | 'withdraw'
        | 'approve'
        | 'delete'
        | 'issue'
        | 'acknowledge'
        | 'reschedule';
    }
  | { kind: PoReasonKind };

/** One purchase order: header, lines, totals, budget check, approval and delivery. */
export function PurchaseOrderDetailPage() {
  const { poId } = useParams({ strict: false }) as { poId?: string };
  const id = poId ?? '';
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const canView = session?.can('purchase_orders', 'view') ?? false;
  const query = usePurchaseOrder(id, canView);
  const found = query.data;
  usePageTitle((found && poLabel(found.number, found.revision)) ?? 'Purchase order');
  const withdraw = useWithdrawPo();
  const remove = useDeletePo();
  const removeLine = useRemovePoLine();

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Purchase order" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to Purchase orders"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }
  if (query.isPending) {
    return (
      <div className="space-y-6">
        <BackLink />
        <LoadingState label="Loading purchase order…" rows={4} />
      </div>
    );
  }
  if (query.isError && !found) {
    const notFound =
      isApiError(query.error) &&
      (query.error.status === 404 || query.error.code === PO_ERROR_CODES.notFound);
    return (
      <div className="space-y-6">
        <BackLink />
        {notFound ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title="Purchase order not found"
            description="It may have been deleted, or it belongs to a project you are not assigned to."
          />
        ) : (
          <ErrorState
            title="Could not load this purchase order"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    );
  }
  if (!found) return null;

  const po: PoDetail = found;
  const draft = po.status === 'draft';
  const submitted = po.status === 'submitted';
  const editable = po.can.edit;
  const mayApprove = po.approval?.mayApprove === true;
  const mayDecide = po.approval?.mayDecide === true;
  const close = () => setDialog(null);
  const name = poLabel(po.number, po.revision) ?? 'Draft purchase order';
  const refresh = () => invalidatePurchaseOrders(queryClient);
  // A stale copy or a refused action is easier to fix with the latest data in view.
  const actionError = withdraw.error ?? remove.error ?? removeLine.error;
  const within = po.supply === 'intra';

  const act = (kind: Dialog['kind'], label: string, icon: ReactNode) => (
    <Button variant="outline" onClick={() => setDialog({ kind } as Dialog)}>
      {icon}
      {label}
    </Button>
  );

  return (
    <div className="space-y-6">
      <BackLink />
      <PageHeader
        title={name}
        eyebrow={`${po.projectCode} · ${po.projectName}`}
        description={po.vendorName ?? 'No vendor chosen yet.'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <DeliveryBadge state={po.deliveryState} />
            <PoStatusBadge status={po.status} />
          </div>
        }
      />

      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Total">
          {po.total === null ? (
            <span className="text-muted-foreground">Rates hidden for Stores</span>
          ) : (
            <Money value={paiseOf(po.total)} className="font-semibold" />
          )}
        </Fact>
        <Fact label="Expected delivery">
          <IndianDate value={po.expectedDelivery} />
        </Fact>
        <Fact label="Vendor">{po.vendorName ?? '—'}</Fact>
        <Fact label="Block">{po.blockName ?? '—'}</Fact>
        <Fact label="Status">{PO_STATUS_LABELS[po.status]}</Fact>
        <Fact label="Raised by">
          {po.createdByName ?? '—'} on {showInstant(po.createdAt)}
        </Fact>
        <Fact label="Submitted by">
          {po.submittedByName ? `${po.submittedByName} on ${showInstant(po.submittedAt)}` : '—'}
        </Fact>
        {po.poDate && <Fact label="Order date">{<IndianDate value={po.poDate} />}</Fact>}
        {po.approvedAt && <Fact label="Approved on">{showInstant(po.approvedAt)}</Fact>}
        {po.closedAt && (
          <Fact
            label={
              po.status === 'rejected'
                ? 'Rejected by'
                : po.status === 'closed'
                  ? 'Closed by'
                  : 'Cancelled by'
            }
          >
            {po.closedByName ?? '—'} on {showInstant(po.closedAt)}
          </Fact>
        )}
      </dl>

      {po.reason && (draft || ['rejected', 'cancelled', 'closed'].includes(po.status)) && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">
              {draft
                ? 'Returned to draft'
                : po.status === 'rejected'
                  ? 'Rejected'
                  : po.status === 'closed'
                    ? 'Closed'
                    : 'Cancelled'}
              :
            </span>{' '}
            {po.reason}
          </p>
        </div>
      )}
      {po.overBudgetReason && (
        <p className="text-sm text-muted-foreground">
          Reason given for going over budget: {po.overBudgetReason}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {editable && (
          <Button onClick={() => setDialog({ kind: 'line' })}>
            <Plus aria-hidden />
            Add line
          </Button>
        )}
        {editable && act('fromIndent', 'Add from indent', <FilePlus2 aria-hidden />)}
        {editable &&
          po.vendorId &&
          act('fromAwards', 'Add from RFQ award', <FilePlus2 aria-hidden />)}
        {editable && act('edit', 'Edit details', <Pencil aria-hidden />)}
        {po.can.submit && act('submit', 'Submit', <Send aria-hidden />)}
        {po.can.withdraw && act('withdraw', 'Withdraw', <Undo2 aria-hidden />)}
        {mayApprove && act('approve', 'Approve', <Check aria-hidden />)}
        {mayDecide && act('return', 'Return to draft', <Undo aria-hidden />)}
        {mayDecide && po.revision === 0 && act('reject', 'Reject', <X aria-hidden />)}
        {po.can.issue && act('issue', 'Send to vendor', <Truck aria-hidden />)}
        {po.can.acknowledge && act('acknowledge', 'Vendor accepted', <CheckCheck aria-hidden />)}
        {po.can.reschedule &&
          act('reschedule', 'Change delivery date', <CalendarClock aria-hidden />)}
        {po.can.revise && act('revise', 'Revise', <RefreshCcw aria-hidden />)}
        {po.can.close && act('close', 'Close', <Lock aria-hidden />)}
        {po.can.cancel && act('cancel', 'Cancel purchase order', <Ban aria-hidden />)}
        {po.can.delete && act('delete', 'Delete draft', <Trash2 aria-hidden />)}
        <Button asChild variant="outline">
          <Link to="/purchase-orders/$poId/print" params={{ poId: po.id }}>
            <Printer aria-hidden />
            Print
          </Link>
        </Button>
      </div>
      {actionError && isPoStale(actionError) ? (
        <StaleNotice
          what="purchase order"
          onReload={() => {
            withdraw.reset();
            remove.reset();
            removeLine.reset();
            void refresh();
          }}
        />
      ) : (
        <ErrorList error={actionError} />
      )}

      <section aria-labelledby="order-details-heading" className="space-y-2">
        <h2 id="order-details-heading" className="text-sm font-semibold">
          Order details
        </h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Delivery address">{po.deliveryAddress ?? '—'}</Fact>
          <Fact label="Contact at site">
            {po.contactName || po.contactPhone
              ? [po.contactName, po.contactPhone].filter(Boolean).join(', ')
              : '—'}
          </Fact>
          <Fact label="Payment terms">{po.paymentTerms ?? '—'}</Fact>
          <Fact label="Place of supply">{SUPPLY_TYPE_LABELS[po.supply]}</Fact>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">Terms</dt>
            <dd className="mt-0.5 whitespace-pre-line">{po.terms ?? '—'}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">Notes</dt>
            <dd className="mt-0.5 whitespace-pre-line">{po.notes ?? '—'}</dd>
          </div>
        </dl>
      </section>

      {po.lines.length === 0 ? (
        <EmptyState
          title="This purchase order has no lines"
          description={
            editable
              ? 'Use Add line, or Add from indent to order what an indent asks for.'
              : undefined
          }
        />
      ) : (
        <PoLinesTable
          lines={po.lines}
          {...(editable
            ? {
                onEdit: (line: PoLineView) => setDialog({ kind: 'line', line }),
                onRemove: (line: PoLineView) => setDialog({ kind: 'remove', line }),
              }
            : {})}
        />
      )}

      <section aria-labelledby="totals-heading" className="ml-auto max-w-sm space-y-2">
        <h2 id="totals-heading" className="sr-only">
          Totals
        </h2>
        {!po.vendorStateKnown && (
          <div
            role="note"
            className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              Vendor&apos;s state or the place of supply is unknown; GST is shown as within the
              state.
            </p>
          </div>
        )}
        {po.taxable !== null ? (
          <dl className="space-y-1 text-sm">
            <TotalRow label="Taxable amount" value={po.taxable} />
            {within ? (
              <>
                <TotalRow label="CGST" value={po.cgst} />
                <TotalRow label="SGST" value={po.sgst} />
              </>
            ) : (
              <TotalRow label="IGST" value={po.igst} />
            )}
            <TotalRow label="Total" value={po.total} strong />
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            Purchase order rates are restricted to Purchase and Finance.
          </p>
        )}
      </section>

      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <PoBudgetPanel
          budget={po.budget}
          rule={po.overBudgetRule}
          atSubmission={!draft && !submitted}
        />
        <div className="space-y-4">
          {draft && <PoReadyPanel problems={po.submitProblems} />}
          {po.approval && <ApprovalPanel approval={po.approval} />}
          <DeliveryPanel po={po} />
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <RevisionsPanel revisions={po.revisions} />
        <HistoryPanel history={po.history} />
      </div>

      {dialog?.kind === 'line' && (
        <PoLineDialog po={po} {...(dialog.line ? { line: dialog.line } : {})} onClose={close} />
      )}
      {dialog?.kind === 'fromIndent' && <AddFromIndentDialog po={po} onClose={close} />}
      {dialog?.kind === 'fromAwards' && <AddFromAwardsDialog po={po} onClose={close} />}
      {dialog?.kind === 'edit' && <EditPoDialog po={po} onClose={close} />}
      {dialog?.kind === 'submit' && <SubmitPoDialog po={po} onClose={close} />}
      {dialog?.kind === 'approve' && <ApprovePoDialog po={po} onClose={close} />}
      {dialog?.kind === 'issue' && <IssuePoDialog po={po} onClose={close} />}
      {dialog?.kind === 'acknowledge' && <AcknowledgePoDialog po={po} onClose={close} />}
      {dialog?.kind === 'reschedule' && <ReschedulePoDialog po={po} onClose={close} />}
      {(dialog?.kind === 'return' ||
        dialog?.kind === 'reject' ||
        dialog?.kind === 'cancel' ||
        dialog?.kind === 'revise' ||
        dialog?.kind === 'close') && <PoReasonDialog kind={dialog.kind} po={po} onClose={close} />}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove line ${dialog.line.position}?`}
          description={`${dialog.line.description} is taken out of the purchase order.`}
          confirmLabel="Remove line"
          danger
          onClose={close}
          run={async () => {
            await removeLine.mutateAsync({
              id: po.id,
              lineId: dialog.line.id,
              expectedUpdatedAt: po.updatedAt,
            });
            toast.success('Line removed.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'withdraw' && (
        <ConfirmDialog
          title="Withdraw this purchase order?"
          description="It goes back to draft so you can change it. It keeps its number."
          confirmLabel="Withdraw purchase order"
          onClose={close}
          run={async () => {
            await withdraw.mutateAsync({ id: po.id, expectedUpdatedAt: po.updatedAt });
            toast.success('Purchase order is a draft again.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete this draft?"
          description="The draft and its lines are removed. This cannot be undone."
          confirmLabel="Delete draft"
          danger
          onClose={close}
          run={async () => {
            await remove.mutateAsync({ id: po.id, expectedUpdatedAt: po.updatedAt });
            queryClient.removeQueries({ queryKey: poKeys.one(po.id) });
            toast.success('Draft deleted.');
            close();
            void navigate({ to: '/purchase-orders' });
          }}
        />
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

function TotalRow({
  label,
  value,
  strong,
}: {
  label: string;
  value: string | null;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? 'border-t border-border pt-1 font-semibold' : ''}`}
    >
      <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
      <dd>{value === null ? '—' : <Money value={paiseOf(value)} />}</dd>
    </div>
  );
}
