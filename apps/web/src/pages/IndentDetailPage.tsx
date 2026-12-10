import {
  INDENT_ERROR_CODES,
  type IndentDetail,
  type IndentLineView,
  INDENT_STATUS_LABELS,
} from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  ArrowLeft,
  Ban,
  Check,
  Pencil,
  Plus,
  Send,
  SearchX,
  ShieldAlert,
  Trash2,
  TriangleAlert,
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
  invalidateIndents,
  indentKeys,
  useDeleteIndent,
  useIndent,
  useRemoveIndentLine,
  useWithdrawIndent,
} from '@/data/indents';
import { quantityShown, showInstant } from './documents/common';
import {
  ApproveIndentDialog,
  EditIndentDialog,
  ReasonDialog,
  type ReasonKind,
  SubmitIndentDialog,
} from './indents/IndentDialogs';
import { IndentLineDialog } from './indents/IndentLineDialog';
import { IndentLinesTable } from './indents/IndentLinesTable';
import { ApprovalPanel, BudgetPanel, ReadyPanel } from './indents/IndentPanels';
import { IndentPriorityBadge, IndentStatusBadge, isIndentStale, paiseOf } from './indents/common';
import { ConfirmDialog, StaleNotice } from './projects/common';
import { ErrorList } from './settings/shared';

const BackLink = () => (
  <Link
    to="/indents"
    className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline [&_svg]:size-4"
  >
    <ArrowLeft aria-hidden />
    Indents
  </Link>
);

type Dialog =
  | { kind: 'line'; line?: IndentLineView }
  | { kind: 'remove'; line: IndentLineView }
  | { kind: 'edit' | 'submit' | 'withdraw' | 'approve' | 'delete' }
  | { kind: ReasonKind };

/** One indent: header, lines, budget check, what stops a submit, and the approval route. */
export function IndentDetailPage() {
  const { indentId } = useParams({ strict: false }) as { indentId?: string };
  const id = indentId ?? '';
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const canView = session?.can('indents', 'view') ?? false;
  const query = useIndent(id, canView);
  const indent = query.data;
  usePageTitle(indent?.number ?? 'Indent');
  const withdraw = useWithdrawIndent();
  const remove = useDeleteIndent();
  const removeLine = useRemoveIndentLine();

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Indent" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to Indents"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }
  if (query.isPending) {
    return (
      <div className="space-y-6">
        <BackLink />
        <LoadingState label="Loading indent…" rows={4} />
      </div>
    );
  }
  if (query.isError && !indent) {
    const notFound =
      isApiError(query.error) &&
      (query.error.status === 404 || query.error.code === INDENT_ERROR_CODES.notFound);
    return (
      <div className="space-y-6">
        <BackLink />
        {notFound ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title="Indent not found"
            description="It may have been deleted, or it belongs to a project you are not assigned to."
          />
        ) : (
          <ErrorState
            title="Could not load this indent"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    );
  }
  if (!indent) return null;

  const i: IndentDetail = indent;
  const draft = i.status === 'draft';
  const submitted = i.status === 'submitted';
  const editable = i.can.edit;
  const mayApprove = submitted && i.approval?.mayApprove === true;
  const mayDecide = submitted && i.approval?.mayDecide === true;
  const close = () => setDialog(null);
  const name = i.number ?? 'Draft indent';
  const refresh = () => invalidateIndents(queryClient);
  // A stale copy or a refused action is easier to fix with the latest data in view.
  const actionError = withdraw.error ?? remove.error ?? removeLine.error;

  return (
    <div className="space-y-6">
      <BackLink />
      <PageHeader
        title={name}
        eyebrow={`${i.projectCode} · ${i.projectName}`}
        description={i.purpose ?? 'No purpose written.'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <IndentPriorityBadge priority={i.priority} />
            <IndentStatusBadge status={i.status} />
          </div>
        }
      />

      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Total">
          <Money value={paiseOf(i.total)} className="font-semibold" />
        </Fact>
        <Fact label="Required by">
          <IndianDate value={i.requiredBy} />
        </Fact>
        <Fact label="Block">{i.blockName ?? '—'}</Fact>
        <Fact label="Raised by">
          {i.createdByName ?? '—'} on {showInstant(i.createdAt)}
        </Fact>
        <Fact label="Status">{INDENT_STATUS_LABELS[i.status]}</Fact>
        <Fact label="Submitted by">
          {i.submittedByName ? `${i.submittedByName} on ${showInstant(i.submittedAt)}` : '—'}
        </Fact>
        {i.approvedAt && <Fact label="Approved on">{showInstant(i.approvedAt)}</Fact>}
        {i.closedAt && (
          <Fact label={i.status === 'rejected' ? 'Rejected by' : 'Cancelled by'}>
            {i.closedByName ?? '—'} on {showInstant(i.closedAt)}
          </Fact>
        )}
      </dl>

      {i.reason && (draft || i.status === 'rejected' || i.status === 'cancelled') && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">
              {draft ? 'Returned to draft' : i.status === 'rejected' ? 'Rejected' : 'Cancelled'}:
            </span>{' '}
            {i.reason}
          </p>
        </div>
      )}
      {i.overBudgetReason && (
        <p className="text-sm text-muted-foreground">
          Reason given for going over budget: {i.overBudgetReason}
        </p>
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
            Edit details
          </Button>
        )}
        {i.can.submit && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'submit' })}>
            <Send aria-hidden />
            Submit
          </Button>
        )}
        {i.can.withdraw && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'withdraw' })}>
            <Undo2 aria-hidden />
            Withdraw
          </Button>
        )}
        {mayApprove && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'approve' })}>
            <Check aria-hidden />
            Approve
          </Button>
        )}
        {mayDecide && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'return' })}>
            <Undo aria-hidden />
            Return to draft
          </Button>
        )}
        {mayDecide && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'reject' })}>
            <X aria-hidden />
            Reject
          </Button>
        )}
        {i.can.cancel && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'cancel' })}>
            <Ban aria-hidden />
            Cancel indent
          </Button>
        )}
        {i.can.delete && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'delete' })}>
            <Trash2 aria-hidden />
            Delete draft
          </Button>
        )}
      </div>
      {actionError && isIndentStale(actionError) ? (
        <StaleNotice
          what="indent"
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

      {i.lines.length === 0 ? (
        <EmptyState
          title="This indent has no lines"
          description={editable ? 'Use Add line to ask for the first material.' : undefined}
        />
      ) : (
        <IndentLinesTable
          lines={i.lines}
          total={paiseOf(i.total)}
          showOrdered={
            i.status === 'approved' || i.lines.some((l) => quantityShown(l.ordered) !== '0')
          }
          {...(editable
            ? {
                onEdit: (line: IndentLineView) => setDialog({ kind: 'line', line }),
                onRemove: (line: IndentLineView) => setDialog({ kind: 'remove', line }),
              }
            : {})}
        />
      )}

      <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
        <BudgetPanel
          budget={i.budget}
          rule={i.overBudgetRule}
          atSubmission={!draft && !submitted}
        />
        <div className="space-y-4">
          {draft && <ReadyPanel problems={i.submitProblems} />}
          {i.approval && <ApprovalPanel approval={i.approval} />}
        </div>
      </div>

      {dialog?.kind === 'line' && (
        <IndentLineDialog
          indent={i}
          {...(dialog.line ? { line: dialog.line } : {})}
          onClose={close}
        />
      )}
      {dialog?.kind === 'edit' && <EditIndentDialog indent={i} onClose={close} />}
      {dialog?.kind === 'submit' && <SubmitIndentDialog indent={i} onClose={close} />}
      {dialog?.kind === 'approve' && <ApproveIndentDialog indent={i} onClose={close} />}
      {(dialog?.kind === 'return' || dialog?.kind === 'reject' || dialog?.kind === 'cancel') && (
        <ReasonDialog kind={dialog.kind} indent={i} onClose={close} />
      )}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          title={`Remove line ${dialog.line.position}?`}
          description={`${dialog.line.description} is taken out of the indent.`}
          confirmLabel="Remove line"
          danger
          onClose={close}
          run={async () => {
            await removeLine.mutateAsync({
              id: i.id,
              lineId: dialog.line.id,
              expectedUpdatedAt: i.updatedAt,
            });
            toast.success('Line removed.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'withdraw' && (
        <ConfirmDialog
          title="Withdraw this indent?"
          description="It goes back to draft so you can change it. It keeps its number."
          confirmLabel="Withdraw indent"
          onClose={close}
          run={async () => {
            await withdraw.mutateAsync({ id: i.id, expectedUpdatedAt: i.updatedAt });
            toast.success('Indent is a draft again.');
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
            await remove.mutateAsync(i.id);
            queryClient.removeQueries({ queryKey: indentKeys.one(i.id) });
            toast.success('Draft deleted.');
            close();
            void navigate({ to: '/indents' });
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
