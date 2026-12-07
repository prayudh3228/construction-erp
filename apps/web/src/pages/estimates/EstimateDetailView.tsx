import { type EstimateDetail, type EstimateLineView, estimateVersionLabel } from '@erp/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Download,
  Pencil,
  Plus,
  Send,
  Trash2,
  Undo2,
  Undo,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { useSession } from '@/app/auth';
import { IndianDate, Money } from '@/components/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { estimateKeys, estimatesClient, invalidateEstimates } from '@/data/estimates';
import { showInstant } from '../documents/common';
import { ConfirmDialog, StaleNotice } from '../projects/common';
import { ErrorList } from '../settings/shared';
import { ApproveDialog, EditEstimateDialog, ReturnDialog } from './EstimateDialogs';
import { EstimateLineDialog } from './EstimateLineDialog';
import { EstimateLinesTable } from './EstimateLinesTable';
import { ApprovalPanel, ByCostCodePanel, ReadyPanel } from './EstimatePanels';
import { EstimateStatusBadge, isEstimateStale, paiseOf } from './common';

type Dialog =
  | { kind: 'line'; line?: EstimateLineView }
  | { kind: 'remove'; line: EstimateLineView }
  | { kind: 'edit' | 'submit' | 'withdraw' | 'approve' | 'return' | 'delete' };

/**
 * One estimate version in full: header, actions the person may take, lines, totals by cost
 * code, what stops a submit, and the approval route.
 */
export function EstimateDetailView({
  estimateId,
  onGone,
}: {
  estimateId: string;
  /** Called after the draft is deleted. */
  onGone: () => void;
}) {
  const session = useSession();
  const queryClient = useQueryClient();
  const can = (a: 'edit' | 'approve' | 'delete' | 'export') =>
    session?.can('estimates', a) ?? false;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: estimateKeys.one(estimateId),
    queryFn: () => estimatesClient().get(estimateId),
  });

  if (query.isPending) return <LoadingState label="Loading estimate…" rows={4} />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load this estimate"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const e: EstimateDetail = query.data;
  const label = estimateVersionLabel(e.version);
  const draft = e.status === 'draft';
  const submitted = e.status === 'submitted';
  const editable = draft && can('edit');
  const mayApprove = submitted && e.approval?.mayApprove === true;
  const mayReturn = submitted && e.approval?.mayReturn === true;
  const close = () => setDialog(null);

  /** Run a one-click action, keeping its error (a stale copy or a refused submit) on screen. */
  const act = async (run: () => Promise<unknown>, done?: string) => {
    setActionError(null);
    setBusy(true);
    try {
      await run();
      await invalidateEstimates(queryClient);
      if (done) toast.success(done);
    } catch (err) {
      setActionError(err);
      // A refused submit or a stale copy is easier to fix with the latest problems in view.
      await invalidateEstimates(queryClient);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={`Estimate ${label}`} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">
          {label} · {e.title}
        </h2>
        <EstimateStatusBadge status={e.status} />
      </div>

      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Total">
          <Money value={paiseOf(e.total)} className="font-semibold" />
        </Fact>
        <Fact label="Estimate date">
          {e.estimateDate ? <IndianDate value={e.estimateDate} /> : 'Not submitted yet'}
        </Fact>
        <Fact label="Started from">{e.sourceLabel}</Fact>
        <Fact label="Submitted by">
          {e.submittedByName ? `${e.submittedByName} on ${showInstant(e.submittedAt)}` : '—'}
        </Fact>
      </dl>
      {e.note && <p className="text-sm text-muted-foreground">Note: {e.note}</p>}
      {draft && e.returnReason && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">Returned to draft:</span> {e.returnReason}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {editable && (
          <Button onClick={() => setDialog({ kind: 'line' })}>
            <Plus aria-hidden />
            Add line
          </Button>
        )}
        {editable && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'edit' })}>
            <Pencil aria-hidden />
            Edit title and note
          </Button>
        )}
        {editable && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'submit' })}>
            <Send aria-hidden />
            Submit {label}
          </Button>
        )}
        {submitted && can('edit') && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'withdraw' })}>
            <Undo2 aria-hidden />
            Withdraw {label}
          </Button>
        )}
        {mayApprove && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'approve' })}>
            <Check aria-hidden />
            Approve {label}
          </Button>
        )}
        {mayReturn && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'return' })}>
            <Undo aria-hidden />
            Return to draft
          </Button>
        )}
        {draft && can('delete') && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'delete' })}>
            <Trash2 aria-hidden />
            Delete draft {label}
          </Button>
        )}
        {can('export') && (
          <Button
            variant="outline"
            loading={busy}
            onClick={() => void act(() => estimatesClient().exportCsv(e.id))}
          >
            <Download aria-hidden />
            Export CSV
          </Button>
        )}
      </div>
      {submitted && !mayApprove && e.approval?.refusal && (
        <p className="text-sm text-muted-foreground">{e.approval.refusal}</p>
      )}
      {actionError && isEstimateStale(actionError) ? (
        <StaleNotice what="estimate" onReload={() => setActionError(null)} />
      ) : (
        <ErrorList error={actionError} />
      )}

      {e.lines.length === 0 ? (
        <EmptyState
          title="This version has no lines"
          description={editable ? 'Use Add line to start the estimate.' : undefined}
        />
      ) : (
        <EstimateLinesTable
          lines={e.lines}
          total={paiseOf(e.total)}
          {...(editable
            ? {
                onEdit: (line: EstimateLineView) => setDialog({ kind: 'line', line }),
                onRemove: (line: EstimateLineView) => setDialog({ kind: 'remove', line }),
              }
            : {})}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <ByCostCodePanel rows={e.byCostCode} />
        <div className="space-y-4">
          {draft && <ReadyPanel problems={e.submitProblems} />}
          {e.approval && <ApprovalPanel approval={e.approval} />}
        </div>
      </div>

      {dialog?.kind === 'line' && (
        <EstimateLineDialog
          estimate={e}
          {...(dialog.line ? { line: dialog.line } : {})}
          onClose={close}
        />
      )}
      {dialog?.kind === 'edit' && <EditEstimateDialog estimate={e} onClose={close} />}
      {dialog?.kind === 'approve' && <ApproveDialog estimate={e} onClose={close} />}
      {dialog?.kind === 'return' && <ReturnDialog estimate={e} onClose={close} />}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove line ${dialog.line.position}?`}
          description={`${dialog.line.description} is taken out of ${label}.`}
          confirmLabel="Remove line"
          danger
          onClose={close}
          run={async () => {
            await estimatesClient().removeLine(e.id, dialog.line.id, e.updatedAt);
            await invalidateEstimates(queryClient);
            toast.success('Line removed.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'submit' && (
        <ConfirmDialog
          title={`Submit ${label}?`}
          description="It goes to the approver and cannot be changed while it waits. You can withdraw it."
          confirmLabel={`Submit ${label}`}
          onClose={close}
          run={async () => {
            try {
              await estimatesClient().submit(e.id, e.updatedAt);
            } catch (err) {
              await invalidateEstimates(queryClient);
              throw err;
            }
            await invalidateEstimates(queryClient);
            toast.success(`${label} submitted for approval.`);
            close();
          }}
        />
      )}
      {dialog?.kind === 'withdraw' && (
        <ConfirmDialog
          title={`Withdraw ${label}?`}
          description="It goes back to draft so you can change it."
          confirmLabel={`Withdraw ${label}`}
          onClose={close}
          run={async () => {
            await estimatesClient().withdraw(e.id, e.updatedAt);
            await invalidateEstimates(queryClient);
            toast.success(`${label} is a draft again.`);
            close();
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete draft ${label}?`}
          description="The draft and its lines are removed. Approved versions are not affected."
          confirmLabel="Delete draft"
          danger
          onClose={close}
          run={async () => {
            await estimatesClient().remove(e.id);
            queryClient.removeQueries({ queryKey: estimateKeys.one(e.id) });
            await invalidateEstimates(queryClient);
            toast.success(`Draft ${label} deleted.`);
            close();
            onGone();
          }}
        />
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}
