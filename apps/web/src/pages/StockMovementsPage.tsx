import { useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import {
  useCreateStockIssue,
  useCreateStockTransfer,
  usePostStockIssue,
  usePostStockTransfer,
  useStockBalances,
  useStockIssues,
  useStockLocations,
  useStockTransfers,
} from '@/data/stock';

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export function StockMovementsPage() {
  usePageTitle('Issues and transfers');
  const session = useSession();
  const { scope } = useProjectScope();
  const projectId = scope.kind === 'project' ? scope.projectId : undefined;
  const canView = session?.can('stock', 'view') ?? false;
  const canCreate = session?.can('stock', 'create') ?? false;
  const canPost = session?.can('stock', 'approve') ?? false;
  const locations = useStockLocations(projectId, canView);
  const balances = useStockBalances(projectId, canView);
  const issues = useStockIssues(projectId, canView);
  const transfers = useStockTransfers(projectId, canView);
  const createIssue = useCreateStockIssue();
  const createTransfer = useCreateStockTransfer();
  const postIssue = usePostStockIssue();
  const postTransfer = usePostStockTransfer();
  const [issueLocation, setIssueLocation] = useState('');
  const [issueItem, setIssueItem] = useState('');
  const [issueQty, setIssueQty] = useState('');
  const [issueTo, setIssueTo] = useState('');
  const [issuePurpose, setIssuePurpose] = useState('');
  const [issueDate, setIssueDate] = useState(today());
  const [source, setSource] = useState('');
  const [destination, setDestination] = useState('');
  const [transferItem, setTransferItem] = useState('');
  const [transferQty, setTransferQty] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferDate, setTransferDate] = useState(today());

  if (!session) return null;
  if (!canView)
    return (
      <div className="space-y-6">
        <PageHeader title="Issues and transfers" />
        <p className="text-sm text-muted-foreground">You do not have access to stock records.</p>
      </div>
    );
  if (locations.isLoading || balances.isLoading || issues.isLoading || transfers.isLoading)
    return <LoadingState label="Loading stock movements…" />;
  if (locations.error || balances.error || issues.error || transfers.error)
    return (
      <ErrorState
        title="Could not load stock movements"
        description="Try again in a moment."
        onRetry={() => {
          void locations.refetch();
          void balances.refetch();
          void issues.refetch();
          void transfers.refetch();
        }}
      />
    );

  const stock = balances.data ?? [];
  const issueOptions = stock.filter((r) => r.locationId === issueLocation && r.purchaseOrderLineId);
  const transferOptions = stock.filter((r) => r.locationId === source && r.purchaseOrderLineId);
  const line = issueOptions.find((r) => r.purchaseOrderLineId === issueItem);
  const transferLine = transferOptions.find((r) => r.purchaseOrderLineId === transferItem);
  const locs = locations.data ?? [];
  const sourceProjectId = locs.find((l) => l.id === source)?.projectId;
  const items = (rows: typeof stock) =>
    rows.map((r) => (
      <option key={`${r.purchaseOrderLineId}:${r.locationId}`} value={r.purchaseOrderLineId ?? ''}>
        {r.description} · {r.quantity} {r.unit}
      </option>
    ));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Issues and transfers"
        description="Post material issues to the work team and move stock between locations in the same project."
      />
      {canCreate && (
        <div className="grid gap-5 xl:grid-cols-2">
          <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <h2 className="font-semibold">Issue stock</h2>
            <form
              className="grid gap-3 md:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!line) return;
                void createIssue
                  .mutateAsync({
                    projectId: line.projectId,
                    locationId: issueLocation,
                    issuedOn: issueDate,
                    issuedTo: issueTo,
                    purpose: issuePurpose,
                    lines: [{ purchaseOrderLineId: line.purchaseOrderLineId!, quantity: issueQty }],
                  })
                  .then(() => {
                    setIssueQty('');
                    setIssueTo('');
                    setIssuePurpose('');
                  })
                  .catch(() => undefined);
              }}
            >
              <label className="space-y-1 text-sm">
                Location
                <NativeSelect
                  required
                  value={issueLocation}
                  onChange={(e) => {
                    setIssueLocation(e.target.value);
                    setIssueItem('');
                  }}
                >
                  <option value="">Choose location</option>
                  {locs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.code} · {l.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="space-y-1 text-sm">
                Item
                <NativeSelect
                  required
                  value={issueItem}
                  onChange={(e) => setIssueItem(e.target.value)}
                >
                  <option value="">Choose available item</option>
                  {items(issueOptions)}
                </NativeSelect>
              </label>
              <label className="space-y-1 text-sm">
                Quantity ({line?.unit ?? 'unit'})
                <Input
                  required
                  inputMode="decimal"
                  value={issueQty}
                  onChange={(e) => setIssueQty(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                Issue date
                <Input
                  type="date"
                  required
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                Issued to
                <Input
                  required
                  maxLength={160}
                  value={issueTo}
                  onChange={(e) => setIssueTo(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                Purpose
                <Input
                  required
                  maxLength={500}
                  value={issuePurpose}
                  onChange={(e) => setIssuePurpose(e.target.value)}
                />
              </label>
              {(createIssue.error || postIssue.error) && (
                <p className="text-sm text-danger" role="alert">
                  Issue failed. Check available quantity and refresh before trying again.
                </p>
              )}
              <div className="md:col-span-2">
                <Button loading={createIssue.isPending} disabled={!line}>
                  Save draft issue
                </Button>
              </div>
            </form>
          </section>
          <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <h2 className="font-semibold">Transfer stock</h2>
            <form
              className="grid gap-3 md:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!transferLine) return;
                void createTransfer
                  .mutateAsync({
                    projectId: transferLine.projectId,
                    sourceLocationId: source,
                    destinationLocationId: destination,
                    transferredOn: transferDate,
                    reason: transferReason,
                    lines: [
                      {
                        purchaseOrderLineId: transferLine.purchaseOrderLineId!,
                        quantity: transferQty,
                      },
                    ],
                  })
                  .then(() => {
                    setTransferQty('');
                    setTransferReason('');
                  })
                  .catch(() => undefined);
              }}
            >
              <label className="space-y-1 text-sm">
                From
                <NativeSelect
                  required
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setTransferItem('');
                    setDestination('');
                  }}
                >
                  <option value="">Choose source</option>
                  {locs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.code} · {l.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="space-y-1 text-sm">
                To
                <NativeSelect
                  required
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                >
                  <option value="">Choose destination</option>
                  {locs
                    .filter((l) => l.id !== source && l.projectId === sourceProjectId)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.code} · {l.name}
                      </option>
                    ))}
                </NativeSelect>
              </label>
              <label className="space-y-1 text-sm">
                Item
                <NativeSelect
                  required
                  value={transferItem}
                  onChange={(e) => setTransferItem(e.target.value)}
                >
                  <option value="">Choose available item</option>
                  {items(transferOptions)}
                </NativeSelect>
              </label>
              <label className="space-y-1 text-sm">
                Quantity ({transferLine?.unit ?? 'unit'})
                <Input
                  required
                  inputMode="decimal"
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                Transfer date
                <Input
                  type="date"
                  required
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm">
                Reason
                <Input
                  required
                  maxLength={500}
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                />
              </label>
              {createTransfer.error && (
                <p className="text-sm text-danger" role="alert">
                  Transfer could not be saved. Check the locations and stock balance.
                </p>
              )}
              <div className="md:col-span-2">
                <Button loading={createTransfer.isPending} disabled={!transferLine || !destination}>
                  Save draft transfer
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}
      <section className="space-y-3">
        <h2 className="font-semibold">Recent issues</h2>
        {issues.data?.length ? (
          issues.data.map((r) => (
            <article key={r.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex justify-between gap-3">
                <div>
                  <h3 className="font-medium">
                    {r.number} · {r.issuedTo}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {r.projectCode} · {r.locationName} · {r.issuedOn} · {r.purpose} · {r.status}
                  </p>
                </div>
                {r.status === 'draft' && canPost && (
                  <Button
                    size="sm"
                    loading={postIssue.isPending}
                    onClick={() =>
                      void postIssue.mutateAsync({ id: r.id, expectedUpdatedAt: r.updatedAt })
                    }
                  >
                    Post issue
                  </Button>
                )}
              </div>
              <ul className="mt-2 text-sm">
                {r.lines.map((l) => (
                  <li key={l.id}>
                    {l.description}: {l.quantity} {l.unit}
                  </li>
                ))}
              </ul>
            </article>
          ))
        ) : (
          <EmptyState title="No stock issues" description="Draft issues will appear here." />
        )}
      </section>
      <section className="space-y-3">
        <h2 className="font-semibold">Recent transfers</h2>
        {transfers.data?.length ? (
          transfers.data.map((r) => (
            <article key={r.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex justify-between gap-3">
                <div>
                  <h3 className="font-medium">{r.number}</h3>
                  <p className="text-sm text-muted-foreground">
                    {r.projectCode} · {r.sourceLocationName} → {r.destinationLocationName} ·{' '}
                    {r.transferredOn} · {r.reason} · {r.status}
                  </p>
                </div>
                {r.status === 'draft' && canPost && (
                  <Button
                    size="sm"
                    loading={postTransfer.isPending}
                    onClick={() =>
                      void postTransfer.mutateAsync({ id: r.id, expectedUpdatedAt: r.updatedAt })
                    }
                  >
                    Post transfer
                  </Button>
                )}
              </div>
              <ul className="mt-2 text-sm">
                {r.lines.map((l) => (
                  <li key={l.id}>
                    {l.description}: {l.quantity} {l.unit}
                  </li>
                ))}
              </ul>
            </article>
          ))
        ) : (
          <EmptyState title="No stock transfers" description="Draft transfers will appear here." />
        )}
      </section>
    </div>
  );
}
