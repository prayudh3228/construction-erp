import { type FormEvent, useState } from 'react';
import {
  formatINR,
  fromPaiseString,
  rupees,
  toIsoDateInIndia,
  toPaiseString,
  type SiteFundView,
} from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProjects } from '@/data/projects';
import { useSiteFundMutation, useSiteFunds } from '@/data/site-funds';

const today = () => toIsoDateInIndia(new Date());
const money = (paise: string) => formatINR(fromPaiseString(paise));

export function SiteFundsPage() {
  usePageTitle('Site funds');
  const session = useSession();
  const canView = session?.can('site_funds', 'view') ?? false;
  const canCreate = session?.can('site_funds', 'create') ?? false;
  const canEdit = session?.can('site_funds', 'edit') ?? false;
  const canApprove = session?.can('site_funds', 'approve') ?? false;
  const query = useSiteFunds(canView);
  const projects = useProjects();
  const mutation = useSiteFundMutation();
  const [projectId, setProjectId] = useState('');
  const [date, setDate] = useState(today());
  const [custodian, setCustodian] = useState('');
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState('');
  const create = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate({
      op: 'create',
      values: {
        projectId,
        date,
        custodian,
        purpose,
        amountPaise: toPaiseString(rupees(amount || '0')),
      },
    });
  };
  if (!canView)
    return (
      <EmptyState
        title="You do not have access to site funds"
        description="Ask an Admin if you need site fund access."
      />
    );
  if (query.isPending || projects.isPending) return <LoadingState label="Loading site funds…" />;
  if (query.isError)
    return (
      <ErrorState
        title="Could not load site funds"
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Site funds"
        description="Request, approve, issue and reconcile project site advances. Record expenses and return cash to fully settle an issued fund."
      />
      {canCreate && (
        <form
          onSubmit={create}
          className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          <h2 className="font-semibold sm:col-span-2 lg:col-span-3">New site fund request</h2>
          <label className="grid gap-1 text-sm">
            Project
            <select
              className="form-input"
              required
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              <option value="">Choose project</option>
              {projects.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Request date
            <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Custodian
            <Input
              required
              maxLength={120}
              value={custodian}
              onChange={(e) => setCustodian(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Purpose
            <Input
              required
              maxLength={500}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Requested amount (₹)
            <Input
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={mutation.isPending || !projectId}>
            Save draft
          </Button>
          {mutation.isError && (
            <p role="alert" className="text-sm text-danger">
              {mutation.error.message}
            </p>
          )}
        </form>
      )}
      <section className="space-y-3" aria-label="Site fund vouchers">
        {query.data.length ? (
          query.data.map((voucher) => (
            <FundCard
              key={voucher.id}
              voucher={voucher}
              canCreate={canCreate}
              canEdit={canEdit}
              canApprove={canApprove}
              run={(op) => mutation.mutate(op)}
              error={
                mutation.isError &&
                mutation.variables &&
                'id' in mutation.variables &&
                mutation.variables.id === voucher.id
                  ? mutation.error.message
                  : undefined
              }
            />
          ))
        ) : (
          <p className="text-sm text-muted-foreground">No site fund vouchers have been recorded.</p>
        )}
      </section>
      <p className="text-xs text-muted-foreground">
        Demo approval limits are maintained through Admin approval settings. This register records
        fund issue and reconciliation; it does not initiate a bank transfer or replace original
        receipts.
      </p>
    </div>
  );
}

function FundCard({
  voucher,
  canCreate,
  canEdit,
  canApprove,
  run,
  error,
}: {
  voucher: SiteFundView;
  canCreate: boolean;
  canEdit: boolean;
  canApprove: boolean;
  run: (x: Parameters<ReturnType<typeof useSiteFundMutation>['mutate']>[0]) => void;
  error?: string;
}) {
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Site expense');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [returnedAmount, setReturnedAmount] = useState('0');
  const toPaise = (value: string) => toPaiseString(rupees(value || '0'));
  return (
    <article className="space-y-3 rounded-xl border border-border bg-surface p-4">
      <header className="flex flex-wrap justify-between gap-3">
        <div>
          <h2 className="font-semibold">
            {voucher.number ?? 'Draft voucher'} · {voucher.projectCode}
          </h2>
          <p className="text-sm text-muted-foreground">
            {voucher.date} · Custodian: {voucher.custodian} · {voucher.purpose}
          </p>
        </div>
        <div className="text-right">
          <p className="font-semibold">{money(voucher.amountPaise)}</p>
          <p className="text-sm capitalize text-muted-foreground">{voucher.status}</p>
        </div>
      </header>
      {voucher.expenses.length > 0 && (
        <div className="space-y-1 border-t border-border pt-3">
          {voucher.expenses.map((expense) => (
            <p key={expense.id} className="text-sm">
              {expense.date} · {expense.category} · {expense.description} ·{' '}
              {money(expense.amountPaise)}
              {expense.receiptReference ? ` · Receipt ${expense.receiptReference}` : ''}
            </p>
          ))}
          <p className="text-sm">Cash returned: {money(voucher.returnedPaise)}</p>
        </div>
      )}
      {voucher.status === 'issued' && canEdit && (
        <form
          className="grid gap-2 border-t border-border pt-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            const expensePaise = toPaise(expenseAmount);
            run({
              op: 'settle',
              id: voucher.id,
              values: {
                expectedUpdatedAt: voucher.updatedAt,
                settledOn: today(),
                expenses:
                  BigInt(expensePaise) > 0n
                    ? [{ date: today(), description, category, amountPaise: expensePaise }]
                    : [],
                returnedPaise: toPaise(returnedAmount),
              },
            });
          }}
        >
          <label className="grid gap-1 text-sm">
            Expense description
            <Input
              required={Boolean(expenseAmount)}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Category
            <Input
              required={Boolean(expenseAmount)}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Expense amount (₹)
            <Input
              inputMode="decimal"
              value={expenseAmount}
              onChange={(e) => setExpenseAmount(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Cash returned (₹)
            <Input
              inputMode="decimal"
              required
              value={returnedAmount}
              onChange={(e) => setReturnedAmount(e.target.value)}
            />
          </label>
          <Button type="submit">Settle fund</Button>
        </form>
      )}
      <div className="flex flex-wrap gap-2">
        {voucher.status === 'draft' && canCreate && (
          <Button
            size="sm"
            onClick={() =>
              run({
                op: 'action',
                id: voucher.id,
                action: 'submit',
                expectedUpdatedAt: voucher.updatedAt,
              })
            }
          >
            Submit
          </Button>
        )}
        {voucher.status === 'submitted' && canApprove && (
          <>
            <Button
              size="sm"
              onClick={() =>
                run({
                  op: 'action',
                  id: voucher.id,
                  action: 'approve',
                  expectedUpdatedAt: voucher.updatedAt,
                })
              }
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                run({
                  op: 'action',
                  id: voucher.id,
                  action: 'return',
                  expectedUpdatedAt: voucher.updatedAt,
                  note: 'Returned for changes',
                })
              }
            >
              Return
            </Button>
          </>
        )}
        {voucher.status === 'approved' && canEdit && (
          <Button
            size="sm"
            onClick={() =>
              run({
                op: 'action',
                id: voucher.id,
                action: 'issue',
                expectedUpdatedAt: voucher.updatedAt,
              })
            }
          >
            Record fund issued
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </article>
  );
}
