import { type BudgetRow, estimateVersionLabel, formatINR } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { Download, ShieldAlert, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '@/app/auth';
import { Money } from '@/components/format';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/input';
import { budgetsClient, estimateKeys } from '@/data/estimates';
import { cn } from '@/lib/cn';
import { showInstant } from '../documents/common';
import { ErrorList } from '../settings/shared';
import { paiseOf } from './common';

/** A change with its sign, so the direction never depends on colour alone. */
export function ChangeAmount({ value }: { value: bigint }) {
  const text = formatINR(paiseOf(value.toString()));
  return (
    <span className={cn('tabular whitespace-nowrap', value < 0n && 'font-medium text-danger')}>
      {value > 0n ? `+${text}` : text}
    </span>
  );
}

/** The project's budget baseline (its approved estimate) by cost code, with optional comparison. */
export function BudgetTab({ projectId }: { projectId: string }) {
  const session = useSession();
  const canView = session?.can('estimates', 'view') ?? false;
  const canExport = session?.can('estimates', 'export') ?? false;
  const [compareTo, setCompareTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  const query = useQuery({
    queryKey: estimateKeys.budget(projectId, compareTo),
    queryFn: () => budgetsClient().view(projectId, compareTo || undefined),
    enabled: canView,
    // Keep the table in view while another comparison loads.
    placeholderData: (previous) => previous,
  });

  if (!canView) {
    return (
      <EmptyState
        icon={<ShieldAlert aria-hidden />}
        title="You do not have access to Budgets"
        description="Ask an Admin if you need it."
      />
    );
  }
  if (query.isPending) return <LoadingState label="Loading budget…" rows={4} />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the budget"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const view = query.data;
  const base = view.baseline;
  const pending = view.pending;
  const pendingNote = pending && (
    <p className="rounded-md border border-border bg-surface-muted p-3 text-sm" role="note">
      {estimateVersionLabel(pending.version)}{' '}
      {pending.status === 'submitted' ? 'is waiting for approval.' : 'is being prepared (draft).'}{' '}
      Approving it will replace this baseline.
    </p>
  );

  if (!base) {
    return (
      <div className="space-y-4">
        <EmptyState
          icon={<Wallet aria-hidden />}
          title="No budget yet"
          description="A project's budget is its approved estimate. Approving an estimate creates the budget baseline."
        />
        {pendingNote}
      </div>
    );
  }

  const comparing = view.compareTo !== null && view.compareTotal !== null;
  const others = view.history.filter((h) => h.id !== base.id);
  const label = estimateVersionLabel(base.version);

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await budgetsClient().exportCsv(projectId);
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <section aria-label="Current baseline" className="space-y-1">
        <h2 className="text-base font-semibold">
          Budget baseline: {label} · {base.title}
        </h2>
        <p className="text-sm text-muted-foreground">
          From estimate {label}, approved {showInstant(base.approvedAt)}. Total{' '}
          <Money value={paiseOf(view.total)} className="font-semibold text-foreground" />.
        </p>
      </section>
      {pendingNote}
      <div className="flex flex-wrap items-end gap-3">
        {others.length > 0 && (
          <div className="grid gap-1.5">
            <Label htmlFor="budget-compare">Compare with</Label>
            <NativeSelect
              id="budget-compare"
              value={compareTo}
              onChange={(e) => setCompareTo(e.target.value)}
            >
              <option value="">No comparison</option>
              {others.map((h) => (
                <option key={h.id} value={h.id}>
                  {estimateVersionLabel(h.version)} · {h.title}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        {canExport && (
          <Button variant="outline" loading={exporting} onClick={() => void runExport()}>
            {!exporting && <Download aria-hidden />}
            Export CSV
          </Button>
        )}
      </div>
      {exportError ? <ErrorList error={exportError} /> : null}
      <BudgetTable rows={view.rows} comparing={comparing} view={view} />
    </div>
  );
}

function BudgetTable({
  rows,
  comparing,
  view,
}: {
  rows: BudgetRow[];
  comparing: boolean;
  view: { total: string; compareTotal: string | null; compareTo: { version: number } | null };
}) {
  const th = 'px-3 py-2 font-medium';
  const total = BigInt(view.total);
  const compareTotal = view.compareTotal === null ? null : BigInt(view.compareTotal);
  return (
    <div
      className="max-h-[70vh] overflow-auto rounded-lg border border-border"
      role="region"
      aria-label="Budget by cost code"
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">
          Budget by cost code. Heading rows show the total of the codes below them.
        </caption>
        <thead className="sticky top-0 bg-surface-muted text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              Cost code
            </th>
            <th scope="col" className={th}>
              Name
            </th>
            <th scope="col" className={`${th} text-right`}>
              Amount
            </th>
            {comparing && (
              <>
                <th scope="col" className={`${th} text-right`}>
                  Previous
                  {view.compareTo ? ` (${estimateVersionLabel(view.compareTo.version)})` : ''}
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Change
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => {
            const own = BigInt(r.own);
            return (
              <tr
                key={r.costCodeId}
                className={cn('align-top', r.heading && 'bg-surface-muted/50 font-semibold')}
              >
                <td
                  className="tabular px-3 py-2"
                  style={{ paddingLeft: `${0.75 + Math.max(0, r.level - 1) * 1.25}rem` }}
                >
                  {r.code}
                </td>
                <td className="px-3 py-2">{r.name}</td>
                <td className="px-3 py-2 text-right">
                  <Money value={paiseOf(r.amount)} />
                  {r.heading && own !== 0n && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      includes {formatINR(paiseOf(r.own))} booked here
                    </span>
                  )}
                </td>
                {comparing && (
                  <>
                    <td className="px-3 py-2 text-right">
                      {r.compareAmount !== null && <Money value={paiseOf(r.compareAmount)} />}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {r.change !== null && <ChangeAmount value={BigInt(r.change)} />}
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
        <tfoot className="bg-surface-muted font-semibold">
          <tr>
            <th scope="row" colSpan={2} className="px-3 py-2 text-right">
              Total
            </th>
            <td className="px-3 py-2 text-right">
              <Money value={paiseOf(view.total)} />
            </td>
            {comparing && compareTotal !== null && (
              <>
                <td className="px-3 py-2 text-right">
                  <Money value={paiseOf(view.compareTotal!)} />
                </td>
                <td className="px-3 py-2 text-right">
                  <ChangeAmount value={total - compareTotal} />
                </td>
              </>
            )}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
