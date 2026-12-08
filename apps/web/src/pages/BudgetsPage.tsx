import {
  type BudgetSummaryRow,
  PROJECT_STATUS_LABELS,
  estimateVersionLabel,
  ESTIMATE_STATUS_LABELS,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ColumnDef } from '@tanstack/react-table';
import { ShieldAlert } from 'lucide-react';
import { useMemo } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { DataTable } from '@/components/data-table/data-table';
import { Money } from '@/components/format';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { budgetsClient, estimateKeys } from '@/data/estimates';
import { showInstant } from './documents/common';
import { compareBig, paiseOf } from './estimates/common';
import { StatusBadge } from './projects/common';

const TITLE = 'Budgets';

const baselineOf = (r: BudgetSummaryRow): bigint | undefined =>
  r.baselineTotal === null ? undefined : BigInt(r.baselineTotal);
const pendingOf = (r: BudgetSummaryRow): bigint | undefined =>
  r.pendingTotal === null ? undefined : BigInt(r.pendingTotal);

const bigSort =
  (get: (r: BudgetSummaryRow) => bigint | undefined) =>
  (a: { original: BudgetSummaryRow }, b: { original: BudgetSummaryRow }) =>
    compareBig(get(a.original) ?? 0n, get(b.original) ?? 0n);

/** Planning > Budgets: every visible project's current baseline and any version in progress. */
export function BudgetsPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const { scope, setScope } = useProjectScope();
  const canView = session?.can('estimates', 'view') ?? false;
  const query = useQuery({
    queryKey: estimateKeys.budgetSummary,
    queryFn: () => budgetsClient().summary(),
    enabled: canView,
  });

  const columns = useMemo<ColumnDef<BudgetSummaryRow, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: 'Project',
        enableHiding: false,
        cell: ({ row }) => (
          <Link
            to="/projects/$projectId"
            params={{ projectId: row.original.projectId }}
            search={{ tab: 'budget' }}
            aria-label={`${row.original.code} budget`}
            className="tabular font-medium text-primary underline-offset-4 hover:underline"
          >
            {row.original.code}
          </Link>
        ),
      },
      { accessorKey: 'name', header: 'Name' },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (r) => r.status,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (r) => PROJECT_STATUS_LABELS[r.status],
          filterOptions: Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: 'baseline',
        header: 'Current budget',
        accessorFn: (r) => r.baselineVersion ?? undefined,
        sortUndefined: 'last',
        meta: {
          searchText: (r) => (r.baselineVersion ? estimateVersionLabel(r.baselineVersion) : ''),
        },
        cell: ({ row }) =>
          row.original.baselineVersion === null ? (
            <span className="text-muted-foreground">No budget yet</span>
          ) : (
            estimateVersionLabel(row.original.baselineVersion)
          ),
      },
      {
        id: 'baselineTotal',
        header: 'Budget total',
        accessorFn: baselineOf,
        sortUndefined: 'last',
        sortingFn: bigSort(baselineOf),
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) =>
          row.original.baselineTotal === null ? (
            '—'
          ) : (
            <Money value={paiseOf(row.original.baselineTotal)} />
          ),
      },
      {
        id: 'approvedAt',
        header: 'Approved',
        accessorFn: (r) => r.approvedAt ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: (r) => showInstant(r.approvedAt) },
        cell: ({ row }) => <span className="tabular">{showInstant(row.original.approvedAt)}</span>,
      },
      {
        id: 'pending',
        header: 'In progress',
        accessorFn: (r) => r.pendingVersion ?? undefined,
        sortUndefined: 'last',
        meta: {
          searchText: (r) => (r.pendingStatus ? ESTIMATE_STATUS_LABELS[r.pendingStatus] : ''),
        },
        cell: ({ row }) =>
          row.original.pendingVersion === null || row.original.pendingStatus === null ? (
            '—'
          ) : (
            <>
              {estimateVersionLabel(row.original.pendingVersion)}
              <span className="block text-xs text-muted-foreground">
                {ESTIMATE_STATUS_LABELS[row.original.pendingStatus]}
              </span>
            </>
          ),
      },
      {
        id: 'pendingTotal',
        header: 'In progress total',
        accessorFn: pendingOf,
        sortUndefined: 'last',
        sortingFn: bigSort(pendingOf),
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) =>
          row.original.pendingTotal === null ? (
            '—'
          ) : (
            <Money value={paiseOf(row.original.pendingTotal)} />
          ),
      },
    ],
    [],
  );

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title={TITLE} />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to Budgets"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  // The project switcher narrows the list to one project.
  const chosen = scope.kind === 'project' ? scope.projectId : null;
  const rows =
    chosen === null
      ? query.data
      : query.data?.filter((r) => r.projectId === chosen || r.code === chosen);

  return (
    <div className="space-y-6">
      <PageHeader
        title={TITLE}
        eyebrow="Planning · all projects"
        description="Each project's budget is its approved estimate. Open a project to see the budget by cost code."
        actions={
          chosen !== null ? (
            <Button variant="outline" onClick={() => setScope({ kind: 'all' })}>
              Show all projects
            </Button>
          ) : undefined
        }
      />
      <DataTable
        label="Project budgets"
        columns={columns}
        data={rows}
        getRowId={(r) => r.projectId}
        isLoading={query.isPending}
        error={query.isError && !query.data ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search projects…"
        initialSorting={[{ id: 'code', desc: false }]}
        empty={{
          title: 'No projects yet',
          description: 'Projects you are assigned to will appear here with their budgets.',
        }}
      />
    </div>
  );
}
