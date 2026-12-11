import { type FormEvent, useState } from 'react';
import { formatINR, fromPaiseString, toIsoDateInIndia } from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { useGstRegister, useReviewGstCredit } from '@/data/gst';
import { type GstCreditReviewInput, type GstCreditReviewView } from '@erp/shared';

const currentPeriod = () => toIsoDateInIndia(new Date()).slice(0, 7);
const money = (v: string) => formatINR(fromPaiseString(v));

export function GstPage() {
  usePageTitle('GST input tax credit');
  const session = useSession();
  const canView = session?.can('tax', 'view') ?? false;
  const canEdit = session?.can('tax', 'edit') ?? false;
  const [period, setPeriod] = useState(currentPeriod());
  const query = useGstRegister(period, canView);
  const save = useReviewGstCredit();
  if (!canView)
    return (
      <EmptyState
        title="You do not have access to GST working papers"
        description="Ask an Admin if you need tax access."
      />
    );
  if (query.isPending) return <LoadingState label="Loading GST input credit register…" />;
  if (query.isError)
    return (
      <ErrorState
        title="Could not load GST input credit register"
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  const data = query.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title="GST input tax credit"
        description="Review supplier invoice tax against your purchase statement and prepare an input-credit working paper for the selected month."
      />
      <label className="grid max-w-xs gap-1.5 text-sm font-medium">
        Tax period
        <Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <Summary label="Eligible input tax" value={money(data.eligibleTaxPaise)} />
        <Summary label="Pending review" value={money(data.pendingTaxPaise)} />
        <Summary label="Blocked" value={money(data.blockedTaxPaise)} />
      </div>
      <p className="text-sm text-muted-foreground">
        The register uses approved vendor bills and their saved CGST, SGST and IGST splits. Eligible
        credit requires a supplier statement match. These are working papers only; Finance and the
        CA must review statutory eligibility, reversals and timing before filing.
      </p>
      {data.truncated && (
        <p role="status" className="text-sm text-warning">
          Showing the first 2,000 bills in this period. Narrow the period or export from the API
          before completing review.
        </p>
      )}
      <section className="space-y-3" aria-label="Supplier bill input tax reviews">
        {data.rows.length ? (
          data.rows.map((row) => (
            <GstReviewCard
              key={row.billId}
              row={row}
              canEdit={canEdit}
              saving={save.isPending}
              onSave={(values) => save.mutate({ billId: row.billId, values })}
              error={
                save.isError && save.variables?.billId === row.billId
                  ? save.error.message
                  : undefined
              }
            />
          ))
        ) : (
          <p className="text-sm text-muted-foreground">
            No approved supplier bills for this period.
          </p>
        )}
      </section>
      <p className="text-xs text-muted-foreground">
        GST rates are maintained by Admin under Company settings &gt; Purchase. This screen does not
        connect to or file with the GST portal.
      </p>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <article className="rounded-xl border border-border bg-surface p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </article>
  );
}

function GstReviewCard({
  row,
  canEdit,
  saving,
  onSave,
  error,
}: {
  row: GstCreditReviewView;
  canEdit: boolean;
  saving: boolean;
  onSave: (v: GstCreditReviewInput) => void;
  error?: string;
}) {
  const [status, setStatus] = useState(row.status);
  const [match, setMatch] = useState(row.statementMatch);
  const [statementTaxPaise, setStatementTaxPaise] = useState(row.statementTaxPaise ?? '');
  const [reason, setReason] = useState(row.reason ?? '');
  const [note, setNote] = useState(row.note ?? '');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave({
      ...(row.updatedAt ? { expectedUpdatedAt: row.updatedAt } : {}),
      status,
      statementMatch: match,
      statementTaxPaise: statementTaxPaise || undefined,
      reason,
      note,
    });
  };
  const needsReason = status === 'blocked' || match === 'mismatch' || match === 'not_in_statement';
  return (
    <article className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap justify-between gap-3">
        <div>
          <h2 className="font-semibold">
            {row.vendorName} · {row.billNumber ?? row.supplierInvoiceNumber}
          </h2>
          <p className="text-sm text-muted-foreground">
            {row.projectCode} · {row.invoiceDate} · {row.supplierInvoiceNumber} · GSTIN{' '}
            {row.vendorGstin ?? 'not recorded'}
          </p>
        </div>
        <div className="text-right text-sm">
          <p>Taxable {money(row.taxablePaise)}</p>
          <p>
            CGST {money(row.cgstPaise)} · SGST {money(row.sgstPaise)} · IGST {money(row.igstPaise)}
          </p>
        </div>
      </div>
      {canEdit ? (
        <form
          className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-5"
          onSubmit={submit}
        >
          <label className="grid gap-1 text-sm">
            Supplier statement tax (paise)
            <Input
              inputMode="numeric"
              pattern="[0-9]*"
              value={statementTaxPaise}
              onChange={(e) => setStatementTaxPaise(e.target.value)}
              required={status === 'eligible'}
            />
          </label>
          <label className="grid gap-1 text-sm">
            ITC review
            <NativeSelect
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
            >
              <option value="pending">Pending</option>
              <option value="eligible">Eligible</option>
              <option value="blocked">Blocked</option>
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-sm">
            Supplier statement match
            <NativeSelect value={match} onChange={(e) => setMatch(e.target.value as typeof match)}>
              <option value="unchecked">Not checked</option>
              <option value="matched">Matched</option>
              <option value="mismatch">Mismatch</option>
              <option value="not_in_statement">Not in statement</option>
            </NativeSelect>
          </label>
          <label className="grid gap-1 text-sm">
            Reason
            <input
              className="form-input"
              required={needsReason}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Reviewer note
            <input
              className="form-input"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-danger sm:col-span-2 lg:col-span-5">
              {error}
            </p>
          )}
          <Button
            type="submit"
            disabled={
              saving ||
              (status === 'eligible' && match !== 'matched') ||
              (status === 'eligible' && !/^\d+$/.test(statementTaxPaise)) ||
              (needsReason && !reason.trim())
            }
          >
            {row.id ? 'Save review' : 'Record review'}
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">
          Review: {status} · Statement: {match}
          {row.reason ? ` · ${row.reason}` : ''}
        </p>
      )}
    </article>
  );
}
