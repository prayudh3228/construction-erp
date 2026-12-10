import { type FormEvent, useState } from 'react';
import { formatINR, fromPaiseString, rupees, toPaiseString } from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/ui/form-field';
import { useRecordTdsDeposit, useTdsRegister } from '@/data/tds';

const today = () => new Date().toISOString().slice(0, 10);
const currentYear = () => {
  const now = new Date();
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
};
const money = (value: string) => formatINR(fromPaiseString(value));

export function TdsPage() {
  usePageTitle('TDS register');
  const session = useSession();
  const canView = session?.can('tax', 'view') ?? false;
  const canCreate = session?.can('tax', 'create') ?? false;
  const [taxYear, setTaxYear] = useState(currentYear());
  const [depositDate, setDepositDate] = useState(today());
  const [challanNumber, setChallanNumber] = useState('');
  const [bsrCode, setBsrCode] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const query = useTdsRegister(taxYear, canView);
  const save = useRecordTdsDeposit();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({
      taxYear,
      depositDate,
      challanNumber,
      bsrCode,
      serialNumber,
      amountPaise: toPaiseString(rupees(amount || '0')),
      note,
    });
  };
  if (!canView)
    return (
      <EmptyState
        title="You do not have access to the TDS register"
        description="Ask an Admin if you need tax access."
      />
    );
  if (query.isPending) return <LoadingState label="Loading TDS register…" />;
  if (query.isError)
    return (
      <ErrorState
        title="Could not load TDS register"
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  const register = query.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title="TDS register"
        description="Deductions recorded when supplier payments are marked paid, and challan deposits for the selected tax year."
      />
      <FormField label="Tax year">
        <Input value={taxYear} onChange={(e) => setTaxYear(e.target.value)} placeholder="2026-27" />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-3">
        <Summary label="TDS deducted" value={money(register.deductedPaise)} />
        <Summary label="Deposited" value={money(register.depositedPaise)} />
        <Summary label="Undeposited balance" value={money(register.balancePaise)} />
      </div>
      {canCreate && (
        <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
          <h2 className="font-semibold">Record challan deposit</h2>
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={submit}>
            <FormField label="Deposit date">
              <Input
                required
                type="date"
                value={depositDate}
                onChange={(e) => setDepositDate(e.target.value)}
              />
            </FormField>
            <FormField label="Challan number">
              <Input
                required
                maxLength={50}
                value={challanNumber}
                onChange={(e) => setChallanNumber(e.target.value)}
              />
            </FormField>
            <FormField label="BSR code" hint="7 digits">
              <Input
                required
                pattern="[0-9]{7}"
                value={bsrCode}
                onChange={(e) => setBsrCode(e.target.value)}
              />
            </FormField>
            <FormField label="Challan serial number" hint="5 digits">
              <Input
                required
                pattern="[0-9]{5}"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
              />
            </FormField>
            <FormField
              label="Amount deposited (₹)"
              hint={`Available to deposit: ${money(register.balancePaise)}`}
            >
              <Input
                required
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </FormField>
            <FormField label="Note">
              <Input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </FormField>
            {save.isError && (
              <p role="alert" className="text-sm text-danger sm:col-span-2 lg:col-span-3">
                {save.error.message}
              </p>
            )}
            <Button
              type="submit"
              disabled={
                save.isPending || !register.balancePaise || BigInt(register.balancePaise) === 0n
              }
            >
              Save deposit
            </Button>
          </form>
        </section>
      )}
      <section className="space-y-3">
        <h2 className="font-semibold">Deductions</h2>
        {register.deductions.length ? (
          register.deductions.map((item) => (
            <article key={item.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <h3 className="font-medium">
                    {item.vendorName} · {item.categoryName}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {item.projectCode} · {item.paymentNumber ?? 'Payment'} · {item.deductionDate} ·{' '}
                    {item.sectionRef}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-semibold">{money(item.amountPaise)}</p>
                  <p className="text-xs text-muted-foreground">
                    {(item.rateBp / 100).toFixed(2)}% of {money(item.basePaise)}
                  </p>
                </div>
              </div>
              {!item.panAvailable && (
                <p className="mt-2 text-xs text-warning">
                  No PAN was recorded on the vendor when this deduction was made.
                </p>
              )}
            </article>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">No deductions recorded for this tax year.</p>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="font-semibold">Deposits</h2>
        {register.deposits.length ? (
          register.deposits.map((item) => (
            <article
              key={item.id}
              className="flex flex-wrap justify-between gap-2 rounded-xl border border-border bg-surface p-4 text-sm"
            >
              <span>
                {item.depositDate} · Challan {item.challanNumber} · BSR {item.bsrCode} · serial{' '}
                {item.serialNumber}
              </span>
              <strong>{money(item.amountPaise)}</strong>
            </article>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">
            No challan deposits recorded for this tax year.
          </p>
        )}
      </section>
      <p className="text-xs text-muted-foreground">
        Review deduction rules, rates and deposit dates with the company CA before go-live. This
        register does not generate or file statutory forms.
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
