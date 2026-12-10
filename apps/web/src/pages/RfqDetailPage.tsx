import {
  RFQ_ERROR_CODES,
  type RfqDetail,
  type RfqLineView,
  type RfqVendorView,
  formatDate,
} from '@erp/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  ArrowLeft,
  Award,
  Ban,
  Download,
  Pencil,
  Plus,
  Send,
  SearchX,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  Undo,
  UserPlus,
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
  invalidateRfqs,
  rfqKeys,
  rfqsClient,
  useDeleteQuotation,
  useDeleteRfq,
  useRemoveRfqLine,
  useRemoveRfqVendor,
  useRfq,
  useSendRfq,
} from '@/data/rfqs';
import { quantityShown, showInstant } from './documents/common';
import { paiseOf } from './indents/common';
import { ConfirmDialog, StaleNotice } from './projects/common';
import { ComparisonTable } from './rfqs/ComparisonTable';
import { RfqStatusBadge, isRfqStale } from './rfqs/common';
import {
  AddLinesDialog,
  AwardDialog,
  EditRfqDialog,
  InviteVendorsDialog,
  QuoteDialog,
  RfqReasonDialog,
  type RfqReasonKind,
} from './rfqs/RfqDialogs';
import { ErrorList, ProblemList } from './settings/shared';

const BackLink = () => (
  <Link
    to="/rfqs"
    className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline [&_svg]:size-4"
  >
    <ArrowLeft aria-hidden />
    RFQs and quotes
  </Link>
);

type Dialog =
  | { kind: 'edit' | 'lines' | 'vendors' | 'send' | 'delete' | 'award' }
  | { kind: RfqReasonKind }
  | { kind: 'quote'; vendor: RfqVendorView }
  | { kind: 'deleteQuote'; vendor: RfqVendorView }
  | { kind: 'removeVendor'; vendor: RfqVendorView }
  | { kind: 'removeLine'; line: RfqLineView };

const th = 'px-3 py-2 font-medium';

/** One RFQ: lines, invited vendors and their quotes, the comparative statement and the award. */
export function RfqDetailPage() {
  const { rfqId } = useParams({ strict: false }) as { rfqId?: string };
  const id = rfqId ?? '';
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);
  const canView = session?.can('rfqs', 'view') ?? false;
  const query = useRfq(id, canView);
  const rfq = query.data;
  usePageTitle(rfq?.number ?? 'RFQ');
  const sendRfq = useSendRfq();
  const remove = useDeleteRfq();
  const removeLine = useRemoveRfqLine();
  const removeVendor = useRemoveRfqVendor();
  const deleteQuote = useDeleteQuotation();

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="RFQ" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to RFQs"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }
  if (query.isPending) {
    return (
      <div className="space-y-6">
        <BackLink />
        <LoadingState label="Loading RFQ…" rows={4} />
      </div>
    );
  }
  if (query.isError && !rfq) {
    const notFound =
      isApiError(query.error) &&
      (query.error.status === 404 || query.error.code === RFQ_ERROR_CODES.notFound);
    return (
      <div className="space-y-6">
        <BackLink />
        {notFound ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title="RFQ not found"
            description="It may have been deleted, or it belongs to a project you are not assigned to."
          />
        ) : (
          <ErrorState
            title="Could not load this RFQ"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    );
  }
  if (!rfq) return null;

  const r: RfqDetail = rfq;
  const draft = r.status === 'draft';
  const close = () => setDialog(null);
  const name = r.number ?? 'Draft RFQ';
  const actionError = sendRfq.error ?? remove.error;

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await rfqsClient().exportComparison(r.id, `comparative-statement-${r.number ?? 'draft'}.csv`);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <BackLink />
      <PageHeader
        title={name}
        eyebrow={`${r.projectCode} · ${r.projectName}`}
        description={r.title}
        actions={<RfqStatusBadge status={r.status} />}
      />

      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Quotes due by">
          <IndianDate value={r.dueDate} />
        </Fact>
        <Fact label="Sent">
          {r.sentByName ? `${r.sentByName} on ${showInstant(r.sentAt)}` : 'Not yet'}
        </Fact>
        <Fact label="Started by">
          {r.createdByName ?? '—'} on {showInstant(r.createdAt)}
        </Fact>
        <Fact label="Quotes">
          {r.quoteCount} of {r.vendorCount} vendor{r.vendorCount === 1 ? '' : 's'}
        </Fact>
        {r.closedAt && (
          <Fact label="Cancelled by">
            {r.closedByName ?? '—'} on {showInstant(r.closedAt)}
          </Fact>
        )}
      </dl>
      {r.terms && <p className="text-sm text-muted-foreground">Terms: {r.terms}</p>}
      {r.reason && (r.status === 'cancelled' || r.status === 'sent') && (
        <div
          role="note"
          className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">
              {r.status === 'cancelled' ? 'Cancelled' : 'Award revoked'}:
            </span>{' '}
            {r.reason}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {draft && r.can.edit && (
          <Button onClick={() => setDialog({ kind: 'lines' })}>
            <Plus aria-hidden />
            Add lines
          </Button>
        )}
        {r.can.addVendors && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'vendors' })}>
            <UserPlus aria-hidden />
            Invite vendors
          </Button>
        )}
        {r.can.edit && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'edit' })}>
            <Pencil aria-hidden />
            Edit details
          </Button>
        )}
        {r.can.send && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'send' })}>
            <Send aria-hidden />
            Send for quotes
          </Button>
        )}
        {r.can.award && (
          <Button onClick={() => setDialog({ kind: 'award' })}>
            <Award aria-hidden />
            Award
          </Button>
        )}
        {r.can.revokeAward && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'revoke' })}>
            <Undo aria-hidden />
            Revoke award
          </Button>
        )}
        {r.can.export && !draft && (
          <Button variant="outline" onClick={() => void runExport()} loading={exporting}>
            {!exporting && <Download aria-hidden />}
            Export comparison
          </Button>
        )}
        {r.can.cancel && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'cancel' })}>
            <Ban aria-hidden />
            Cancel RFQ
          </Button>
        )}
        {r.can.delete && (
          <Button variant="outline" onClick={() => setDialog({ kind: 'delete' })}>
            <Trash2 aria-hidden />
            Delete draft
          </Button>
        )}
      </div>
      {actionError && isRfqStale(actionError) ? (
        <StaleNotice
          what="RFQ"
          onReload={() => {
            sendRfq.reset();
            remove.reset();
            void invalidateRfqs(queryClient);
          }}
        />
      ) : (
        <ErrorList error={actionError ?? exportError} />
      )}

      {draft && r.sendProblems.length > 0 && (
        <section aria-labelledby="ready-heading" className="space-y-2">
          <h2 id="ready-heading" className="text-base font-semibold">
            Before sending
          </h2>
          <ProblemList problems={r.sendProblems} />
        </section>
      )}

      <section aria-labelledby="lines-heading" className="space-y-2">
        <h2 id="lines-heading" className="text-base font-semibold">
          Lines
        </h2>
        {r.lines.length === 0 ? (
          <EmptyState
            title="No lines yet"
            description={
              draft && r.can.edit ? 'Use Add lines to pick approved indent lines.' : undefined
            }
          />
        ) : (
          <div
            className="overflow-x-auto rounded-lg border border-border"
            role="region"
            aria-label="RFQ lines"
            tabIndex={0}
          >
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Indent lines asked for on this RFQ</caption>
              <thead className="bg-surface-muted text-muted-foreground">
                <tr>
                  <th scope="col" className={th}>
                    Line
                  </th>
                  <th scope="col" className={th}>
                    Material
                  </th>
                  <th scope="col" className={th}>
                    Indent
                  </th>
                  <th scope="col" className={th}>
                    Cost code
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Quantity
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Estimated rate
                  </th>
                  {draft && r.can.edit && (
                    <th scope="col" className={th}>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {r.lines.map((l) => (
                  <tr key={l.id} className="border-t border-border">
                    <td className="px-3 py-2 tabular">{l.position}</td>
                    <td className="px-3 py-2">{l.description}</td>
                    <td className="px-3 py-2 tabular">
                      <Link
                        to="/indents/$indentId"
                        params={{ indentId: l.indentId }}
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        {l.indentNumber ?? 'Indent'}
                      </Link>
                    </td>
                    <td className="px-3 py-2 tabular">{l.costCode ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular">
                      {quantityShown(l.quantity)} {l.unit}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {l.estimatedRate ? <Money value={paiseOf(l.estimatedRate)} /> : '—'}
                    </td>
                    {draft && r.can.edit && (
                      <td className="px-3 py-2 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove line ${l.position}`}
                          onClick={() => setDialog({ kind: 'removeLine', line: l })}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="vendors-heading" className="space-y-2">
        <h2 id="vendors-heading" className="text-base font-semibold">
          Vendors and quotes
        </h2>
        {r.vendors.length === 0 ? (
          <EmptyState
            title="No vendors invited yet"
            description={r.can.addVendors ? 'Use Invite vendors to choose who quotes.' : undefined}
          />
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {r.vendors.map((v) => {
              const q = r.quotations.find((x) => x.id === v.quotationId);
              return (
                <li key={v.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <div className="min-w-48 flex-1">
                    <span className="block font-medium">{v.name}</span>
                    <span className="text-muted-foreground">
                      {q
                        ? `Quote ${q.vendorRef ? `${q.vendorRef} ` : ''}of ${formatDate(q.quoteDate)}, ${q.valid ? `valid until ${formatDate(q.validUntil)}` : 'expired'}`
                        : 'No quote yet'}
                    </span>
                  </div>
                  {q && (
                    <span className="text-right">
                      <Money value={paiseOf(q.landed)} className="block font-medium" />
                      <span className="text-xs text-muted-foreground">
                        landed; invoice <Money value={paiseOf(q.invoice)} />
                      </span>
                    </span>
                  )}
                  <span className="flex gap-1">
                    {r.can.enterQuotes && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setDialog({ kind: 'quote', vendor: v })}
                      >
                        {q ? `Revise quote of ${v.name}` : `Enter quote of ${v.name}`}
                      </Button>
                    )}
                    {r.can.enterQuotes && q && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete the quote of ${v.name}`}
                        onClick={() => setDialog({ kind: 'deleteQuote', vendor: v })}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                    {r.can.addVendors && !q && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Take ${v.name} off`}
                        onClick={() => setDialog({ kind: 'removeVendor', vendor: v })}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {r.comparison && (
        <section aria-labelledby="comparison-heading" className="space-y-2">
          <h2 id="comparison-heading" className="text-base font-semibold">
            Comparative statement
          </h2>
          <ComparisonTable rfq={r} />
        </section>
      )}

      {r.award && (
        <section aria-labelledby="award-heading" className="space-y-2">
          <h2 id="award-heading" className="text-base font-semibold">
            Award
          </h2>
          <p className="text-sm text-muted-foreground">
            Awarded by {r.award.awardedByName ?? '—'} on {showInstant(r.award.awardedAt)}; landed
            cost <Money value={paiseOf(r.award.total)} /> ({r.award.gstCounts ? 'with' : 'without'}{' '}
            GST).
            {r.award.note ? ` Note: ${r.award.note}` : ''}
          </p>
          <ul className="space-y-1 text-sm">
            {r.award.lines.map((a) => {
              const line = r.lines.find((l) => l.id === a.rfqLineId);
              return (
                <li key={a.rfqLineId}>
                  <span className="font-medium">
                    Line {line?.position}: {line?.description}
                  </span>{' '}
                  to {a.vendorName}, <Money value={paiseOf(a.landed)} /> landed
                  {a.lowest ? ' (lowest)' : ` (not the lowest: ${a.reason ?? ''})`}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {dialog?.kind === 'edit' && <EditRfqDialog rfq={r} onClose={close} />}
      {dialog?.kind === 'lines' && <AddLinesDialog rfq={r} onClose={close} />}
      {dialog?.kind === 'vendors' && <InviteVendorsDialog rfq={r} onClose={close} />}
      {dialog?.kind === 'quote' && <QuoteDialog rfq={r} vendor={dialog.vendor} onClose={close} />}
      {dialog?.kind === 'award' && <AwardDialog rfq={r} onClose={close} />}
      {(dialog?.kind === 'cancel' || dialog?.kind === 'revoke') && (
        <RfqReasonDialog kind={dialog.kind} rfq={r} onClose={close} />
      )}
      {dialog?.kind === 'send' && (
        <ConfirmDialog
          title="Send this RFQ for quotes?"
          description="It gets its number and its lines are fixed. Vendors can still be added, and quotes are entered as they come in."
          confirmLabel="Send for quotes"
          onClose={close}
          run={async () => {
            await sendRfq.mutateAsync({ id: r.id, expectedUpdatedAt: r.updatedAt });
            toast.success('RFQ sent for quotes.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete this draft?"
          description="The draft is removed and its indent lines are free again. This cannot be undone."
          confirmLabel="Delete draft"
          danger
          onClose={close}
          run={async () => {
            await remove.mutateAsync(r.id);
            queryClient.removeQueries({ queryKey: rfqKeys.one(r.id) });
            toast.success('Draft deleted.');
            close();
            void navigate({ to: '/rfqs' });
          }}
        />
      )}
      {dialog?.kind === 'removeLine' && (
        <ConfirmDialog
          title={`Remove line ${dialog.line.position}?`}
          description={`${dialog.line.description} comes off this RFQ and can go on another one.`}
          confirmLabel="Remove line"
          danger
          onClose={close}
          run={async () => {
            await removeLine.mutateAsync({
              id: r.id,
              lineId: dialog.line.id,
              expectedUpdatedAt: r.updatedAt,
            });
            toast.success('Line removed.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'removeVendor' && (
        <ConfirmDialog
          title={`Take ${dialog.vendor.name} off?`}
          description="They are no longer invited to quote on this RFQ."
          confirmLabel="Take off"
          danger
          onClose={close}
          run={async () => {
            await removeVendor.mutateAsync({
              id: r.id,
              vendorId: dialog.vendor.id,
              expectedUpdatedAt: r.updatedAt,
            });
            toast.success('Vendor taken off.');
            close();
          }}
        />
      )}
      {dialog?.kind === 'deleteQuote' && dialog.vendor.quotationId && (
        <ConfirmDialog
          title={`Delete the quote of ${dialog.vendor.name}?`}
          description="The quote is removed from the comparative statement. The audit log keeps what it said."
          confirmLabel="Delete quote"
          danger
          onClose={close}
          run={async () => {
            await deleteQuote.mutateAsync({
              id: r.id,
              quotationId: dialog.vendor.quotationId!,
              expectedUpdatedAt: r.updatedAt,
            });
            toast.success('Quote deleted.');
            close();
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
