import {
  PO_ERROR_CODES,
  type PoDetail,
  type PoPartyBlock,
  SUPPLY_TYPE_LABELS,
  formatINR,
  formatRateBp,
  poLabel,
} from '@erp/shared';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowLeft, Printer, SearchX, ShieldAlert } from 'lucide-react';
import { type ReactNode } from 'react';
import { isApiError } from '@/api/client';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { IndianDate } from '@/components/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { usePurchaseOrder } from '@/data/purchase-orders';
import { quantityShown } from './documents/common';
import { paiseOf } from './purchase-orders/common';

const APPROVED: PoDetail['status'][] = ['approved', 'issued', 'closed'];
const cell = 'border border-black/40 px-2 py-1 align-top';

const rupees = (text: string | null) => (text === null ? '' : formatINR(paiseOf(text)));

/**
 * A clean printable purchase order. It is a route of its own, outside the app shell, so the
 * sidebar and top bar are not on the page; the buttons are hidden when printing.
 */
export function PurchaseOrderPrintPage() {
  const { poId } = useParams({ strict: false }) as { poId?: string };
  const id = poId ?? '';
  const session = useSession();
  const canView = session?.can('purchase_orders', 'view') ?? false;
  const query = usePurchaseOrder(id, canView);
  const po = query.data;
  const ratesVisible = po?.total !== null;
  usePageTitle(po ? (poLabel(po.number, po.revision) ?? 'Draft purchase order') : 'Purchase order');

  const back = (
    <Link
      to="/purchase-orders/$poId"
      params={{ poId: id }}
      className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline print:hidden [&_svg]:size-4"
    >
      <ArrowLeft aria-hidden />
      Back to the purchase order
    </Link>
  );
  const frame = (children: ReactNode) => (
    <main className="mx-auto max-w-4xl space-y-6 p-6 print:max-w-none print:p-0">{children}</main>
  );

  if (!session) return null;
  if (!canView) {
    return frame(
      <EmptyState
        icon={<ShieldAlert aria-hidden />}
        title="You do not have access to Purchase orders"
        description="Ask an Admin if you need it."
      />,
    );
  }
  if (query.isPending) return frame(<LoadingState label="Loading purchase order…" rows={4} />);
  if (query.isError && !po) {
    const notFound =
      isApiError(query.error) &&
      (query.error.status === 404 || query.error.code === PO_ERROR_CODES.notFound);
    return frame(
      <>
        {back}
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
      </>,
    );
  }
  if (!po) return null;

  const approved = APPROVED.includes(po.status);
  const within = po.supply === 'intra';
  const label = poLabel(po.number, po.revision);

  return frame(
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        {back}
        <Button onClick={() => window.print()}>
          <Printer aria-hidden />
          Print
        </Button>
      </div>

      {!approved && (
        <p
          role="note"
          className="rounded-md border-2 border-danger px-3 py-2 text-center text-lg font-bold tracking-widest text-danger uppercase"
        >
          DRAFT - not approved
        </p>
      )}

      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-black/40 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Purchase order</h1>
          <p className="text-lg font-medium tabular">{label ?? 'Number given when submitted'}</p>
        </div>
        <PartyBlock title="Our company" party={po.company} />
      </header>

      <section className="grid gap-4 text-sm sm:grid-cols-2">
        <div className="space-y-1">
          <PartyBlock title="Vendor" party={po.vendor} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Order date</dt>
          <dd>{po.poDate ? <IndianDate value={po.poDate} /> : 'Not yet submitted'}</dd>
          <dt className="text-muted-foreground">Revision</dt>
          <dd className="tabular">{po.revision}</dd>
          <dt className="text-muted-foreground">Project</dt>
          <dd>
            {po.projectCode} {po.projectName}
          </dd>
          <dt className="text-muted-foreground">Expected delivery</dt>
          <dd>
            <IndianDate value={po.expectedDelivery} />
          </dd>
          <dt className="text-muted-foreground">Deliver to</dt>
          <dd className="whitespace-pre-line">{po.deliveryAddress ?? '—'}</dd>
          <dt className="text-muted-foreground">Site contact</dt>
          <dd>
            {po.contactName || po.contactPhone
              ? [po.contactName, po.contactPhone].filter(Boolean).join(', ')
              : '—'}
          </dd>
          <dt className="text-muted-foreground">Supply</dt>
          <dd>{SUPPLY_TYPE_LABELS[po.supply]}</dd>
        </dl>
      </section>

      <div role="region" aria-label="Purchase order lines" tabIndex={0} className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">Items ordered</caption>
          <thead>
            <tr className="bg-black/5">
              <th scope="col" className={cell}>
                No.
              </th>
              <th scope="col" className={cell}>
                Item
              </th>
              <th scope="col" className={`${cell} text-right`}>
                Quantity
              </th>
              <th scope="col" className={cell}>
                Unit
              </th>
              {ratesVisible && (
                <th scope="col" className={`${cell} text-right`}>
                  Rate
                </th>
              )}
              {ratesVisible && (
                <th scope="col" className={`${cell} text-right`}>
                  Discount
                </th>
              )}
              {ratesVisible && (
                <th scope="col" className={`${cell} text-right`}>
                  Taxable
                </th>
              )}
              {ratesVisible && (
                <th scope="col" className={`${cell} text-right`}>
                  GST
                </th>
              )}
              {ratesVisible && (
                <th scope="col" className={`${cell} text-right`}>
                  Total
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id}>
                <td className={`${cell} tabular`}>{l.position}</td>
                <td className={cell}>{l.description}</td>
                <td className={`${cell} tabular text-right`}>{quantityShown(l.quantity)}</td>
                <td className={cell}>{l.unit}</td>
                {ratesVisible && <td className={`${cell} tabular text-right`}>{rupees(l.rate)}</td>}
                {ratesVisible && (
                  <td className={`${cell} tabular text-right`}>
                    {l.discountBp === null ? '' : formatRateBp(l.discountBp)}
                  </td>
                )}
                {ratesVisible && (
                  <td className={`${cell} tabular text-right`}>{rupees(l.taxable)}</td>
                )}
                {ratesVisible && (
                  <>
                    <td className={`${cell} tabular text-right`}>
                      {l.gstRateBp === null ? '' : formatRateBp(l.gstRateBp)}
                    </td>
                    <td className={`${cell} tabular text-right`}>{rupees(l.total)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {ratesVisible && (
        <dl className="ml-auto max-w-xs space-y-1 text-sm">
          <Row label="Taxable amount" value={po.taxable} />
          {within ? (
            <>
              <Row label="CGST" value={po.cgst} />
              <Row label="SGST" value={po.sgst} />
            </>
          ) : (
            <Row label="IGST" value={po.igst} />
          )}
          <Row label="Total" value={po.total} strong />
        </dl>
      )}

      <section className="space-y-3 text-sm">
        <p>
          <span className="font-medium">Payment terms:</span> {po.paymentTerms ?? '—'}
        </p>
        {po.terms && (
          <div>
            <h2 className="font-medium">Terms</h2>
            <p className="whitespace-pre-line">{po.terms}</p>
          </div>
        )}
        {po.notes && (
          <div>
            <h2 className="font-medium">Notes</h2>
            <p className="whitespace-pre-line">{po.notes}</p>
          </div>
        )}
      </section>

      <div className="grid grid-cols-2 gap-12 pt-16 text-sm">
        <p className="border-t border-black/60 pt-1">Prepared by</p>
        <p className="border-t border-black/60 pt-1">Approved by</p>
      </div>
    </>,
  );
}

function PartyBlock({ title, party }: { title: string; party: PoPartyBlock | null }) {
  return (
    <div className="space-y-0.5 text-sm">
      <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h2>
      {party === null ? (
        <p>Vendor not chosen yet.</p>
      ) : (
        <>
          <p className="font-medium">{party.name}</p>
          {party.address && <p className="whitespace-pre-line">{party.address}</p>}
          {party.gstin && <p className="tabular">GSTIN {party.gstin}</p>}
          {(party.phone || party.email) && (
            <p>{[party.phone, party.email].filter(Boolean).join(' · ')}</p>
          )}
        </>
      )}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string | null; strong?: boolean }) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? 'border-t border-black/60 pt-1 font-semibold' : ''}`}
    >
      <dt>{label}</dt>
      <dd className="tabular">{value === null ? '—' : formatINR(paiseOf(value))}</dd>
    </div>
  );
}
