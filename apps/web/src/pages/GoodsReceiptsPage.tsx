import { type FormEvent, useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProjects } from '@/data/projects';
import {
  useCreateGoodsReceipt,
  useCreateStockLocation,
  useOrderableStockLines,
  usePostGoodsReceipt,
  useStockBalances,
  useStockLocations,
  useStockReceipts,
} from '@/data/stock';

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/** Stores > Goods receipts and stock on hand. */
export function GoodsReceiptsPage() {
  usePageTitle('Goods receipts');
  const session = useSession();
  const { scope } = useProjectScope();
  const projectId = scope.kind === 'project' ? scope.projectId : undefined;
  const canView = session?.can('stock', 'view') ?? false;
  const canCreate = session?.can('stock', 'create') ?? false;
  const canPost = session?.can('stock', 'approve') ?? false;
  const receipts = useStockReceipts(projectId, canView);
  const balances = useStockBalances(projectId, canView);
  const orderLines = useOrderableStockLines(projectId, canCreate);
  const locations = useStockLocations(projectId, canView);
  const projects = useProjects();
  const [selectedLine, setSelectedLine] = useState('');
  const [receivedQty, setReceivedQty] = useState('');
  const [acceptedQty, setAcceptedQty] = useState('');
  const [rejectedQty, setRejectedQty] = useState('0');
  const [rejectionNote, setRejectionNote] = useState('');
  const [locationId, setLocationId] = useState('');
  const [newLocationProject, setNewLocationProject] = useState(projectId ?? '');
  const [newLocationCode, setNewLocationCode] = useState('');
  const [newLocationName, setNewLocationName] = useState('');
  const [receivedOn, setReceivedOn] = useState(today());
  const [deliveryNote, setDeliveryNote] = useState('');
  const create = useCreateGoodsReceipt();
  const createLocation = useCreateStockLocation();
  const post = usePostGoodsReceipt();

  if (!session) return null;
  if (!canView)
    return (
      <div className="space-y-6">
        <PageHeader title="Goods receipts" />
        <p className="text-sm text-muted-foreground">You do not have access to stock records.</p>
      </div>
    );
  if (receipts.isLoading || balances.isLoading) return <LoadingState label="Loading stock…" />;
  if (receipts.error || balances.error)
    return (
      <ErrorState
        title="Could not load stock"
        description="Try again in a moment."
        onRetry={() => {
          void receipts.refetch();
          void balances.refetch();
        }}
      />
    );

  const line = orderLines.data?.find((item) => item.lineId === selectedLine);
  const matchingLocations =
    locations.data?.filter((item) => item.projectId === line?.projectId && item.active) ?? [];
  const reset = () => {
    setSelectedLine('');
    setReceivedQty('');
    setAcceptedQty('');
    setRejectedQty('0');
    setRejectionNote('');
    setDeliveryNote('');
  };
  const addLocation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const saved = await createLocation.mutateAsync({
        projectId: newLocationProject,
        code: newLocationCode,
        name: newLocationName,
      });
      setLocationId(saved.id);
      setNewLocationCode('');
      setNewLocationName('');
    } catch {
      /* The mutation's error state is shown below. */
    }
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!line || !locationId) return;
    try {
      await create.mutateAsync({
        purchaseOrderId: line.purchaseOrderId,
        locationId,
        receivedOn,
        deliveryNote: deliveryNote || undefined,
        lines: [
          {
            purchaseOrderLineId: line.lineId,
            receivedQty,
            acceptedQty,
            rejectedQty,
            rejectionNote: Number(rejectedQty) > 0 ? rejectionNote : undefined,
          },
        ],
      });
      reset();
    } catch {
      /* The mutation's error state is rendered below. */
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Goods receipts"
        description="Record vendor deliveries against issued purchase orders. Only accepted quantities add to stock."
      />
      {canCreate && (
        <section
          className="rounded-xl border border-border bg-surface p-5 space-y-4"
          aria-labelledby="new-receipt-title"
        >
          <h2 id="new-receipt-title" className="text-base font-semibold">
            Record a delivery
          </h2>
          <form
            className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
            onSubmit={(e) => void submit(e)}
          >
            <label className="space-y-1 text-sm">
              Purchase order line
              <NativeSelect
                required
                value={selectedLine}
                onChange={(e) => {
                  setSelectedLine(e.target.value);
                  setLocationId('');
                }}
              >
                <option value="">Choose issued order line</option>
                {orderLines.data?.map((item) => (
                  <option key={item.lineId} value={item.lineId}>
                    {item.projectCode} · {item.purchaseOrderNumber} · {item.description} (
                    {item.remainingQty} {item.unit} due)
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Stock location
              <NativeSelect
                required
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
              >
                <option value="">Choose location</option>
                {matchingLocations.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} · {item.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Delivery date
              <Input
                type="date"
                required
                value={receivedOn}
                onChange={(e) => setReceivedOn(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Delivery note number
              <Input
                value={deliveryNote}
                maxLength={100}
                onChange={(e) => setDeliveryNote(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Received quantity ({line?.unit ?? 'unit'})
              <Input
                required
                inputMode="decimal"
                value={receivedQty}
                onChange={(e) => setReceivedQty(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Accepted quantity
              <Input
                required
                inputMode="decimal"
                value={acceptedQty}
                onChange={(e) => setAcceptedQty(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Rejected quantity
              <Input
                required
                inputMode="decimal"
                value={rejectedQty}
                onChange={(e) => setRejectedQty(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Rejection reason
              <Input
                value={rejectionNote}
                maxLength={500}
                onChange={(e) => setRejectionNote(e.target.value)}
                disabled={Number(rejectedQty) <= 0}
              />
            </label>
            {create.error && (
              <p className="text-sm text-danger" role="alert">
                Receipt was not saved. Check the quantities and refresh the page before trying
                again.
              </p>
            )}
            <div className="md:col-span-2 xl:col-span-4">
              <Button
                type="submit"
                loading={create.isPending}
                disabled={!selectedLine || !locationId}
              >
                Save draft receipt
              </Button>
            </div>
          </form>
        </section>
      )}
      {canCreate && (
        <details className="rounded-xl border border-border bg-surface p-5">
          <summary className="cursor-pointer font-medium">Add a stock location</summary>
          <form className="mt-4 grid gap-3 md:grid-cols-3" onSubmit={(e) => void addLocation(e)}>
            <label className="space-y-1 text-sm">
              Project
              <NativeSelect
                required
                value={newLocationProject}
                onChange={(e) => setNewLocationProject(e.target.value)}
              >
                <option value="">Choose project</option>
                {projects.data?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} · {item.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Location code
              <Input
                required
                maxLength={30}
                value={newLocationCode}
                onChange={(e) => setNewLocationCode(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              Location name
              <Input
                required
                maxLength={100}
                value={newLocationName}
                onChange={(e) => setNewLocationName(e.target.value)}
              />
            </label>
            {createLocation.error && (
              <p className="text-sm text-danger" role="alert">
                Could not create the location. Check its code and project.
              </p>
            )}
            <div>
              <Button type="submit" loading={createLocation.isPending}>
                Add location
              </Button>
            </div>
          </form>
        </details>
      )}
      <section className="space-y-3" aria-labelledby="balances-title">
        <h2 id="balances-title" className="text-base font-semibold">
          Stock on hand
        </h2>
        {balances.data?.length ? (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="p-3">Item</th>
                  <th className="p-3">Location</th>
                  <th className="p-3">Unit</th>
                  <th className="p-3 text-right">Quantity</th>
                </tr>
              </thead>
              <tbody>
                {balances.data.map((row) => (
                  <tr
                    key={`${row.locationId}:${row.description}:${row.unit}`}
                    className="border-b border-border last:border-0"
                  >
                    <td className="p-3">{row.description}</td>
                    <td className="p-3">
                      {locations.data?.find((item) => item.id === row.locationId)?.name ?? '—'}
                    </td>
                    <td className="p-3">{row.unit}</td>
                    <td className="p-3 text-right tabular-nums">{row.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No stock received yet"
            description="Posted goods receipts will add accepted quantities here."
          />
        )}
      </section>
      <section className="space-y-3" aria-labelledby="receipts-title">
        <h2 id="receipts-title" className="text-base font-semibold">
          Recent receipts
        </h2>
        {receipts.data?.length ? (
          <div className="space-y-3">
            {receipts.data.map((row) => (
              <article key={row.id} className="rounded-xl border border-border bg-surface p-4">
                <div className="flex flex-wrap justify-between gap-3">
                  <div>
                    <h3 className="font-medium">
                      {row.number} · {row.purchaseOrderNumber}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {row.projectCode} · {row.vendorName} · {row.receivedOn} · {row.status}
                    </p>
                  </div>
                  {row.status === 'draft' && canPost && (
                    <Button
                      size="sm"
                      loading={post.isPending}
                      onClick={() =>
                        void post.mutateAsync({ id: row.id, expectedUpdatedAt: row.updatedAt })
                      }
                    >
                      Post to stock
                    </Button>
                  )}
                </div>
                <ul className="mt-3 space-y-1 text-sm">
                  {row.lines.map((item) => (
                    <li key={item.id}>
                      {item.description}: {item.acceptedQty} accepted, {item.rejectedQty} rejected
                      of {item.receivedQty} {item.unit}
                      {item.rejectionNote ? ` · ${item.rejectionNote}` : ''}
                    </li>
                  ))}
                </ul>
                {(create.error || post.error) && (
                  <p className="mt-2 text-sm text-danger" role="alert">
                    The action failed. Refresh the page and check the current document state.
                  </p>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            title="No delivery receipts"
            description="Receipts appear here as deliveries are recorded."
          />
        )}
      </section>
    </div>
  );
}
