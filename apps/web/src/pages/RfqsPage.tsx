import { RFQ_STATUSES, RFQ_STATUS_LABELS, type RfqSummary, formatDate, paise } from '@erp/shared';
import { useNavigate } from '@tanstack/react-router';
import { type ColumnDef } from '@tanstack/react-table';
import { Briefcase, Download, Plus, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { DataTable } from '@/components/data-table/data-table';
import { IndianDate, Money } from '@/components/format';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useProjects } from '@/data/projects';
import { rfqsClient, useRfqs } from '@/data/rfqs';
import { compareBig } from './indents/common';
import { RfqStatusBadge } from './rfqs/common';
import { NewRfqDialog } from './rfqs/NewRfqDialog';
import { ErrorList } from './settings/shared';

const TITLE = 'RFQs and quotes';

/** Purchase > RFQs: requests for quotation of every visible project, newest first. */
export function RfqsPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const navigate = useNavigate();
  const { scope, setScope } = useProjectScope();
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);
  const canView = session?.can('rfqs', 'view') ?? false;
  const company = scope.kind === 'company';
  const query = useRfqs({}, canView && !company);
  const projects = useProjects();

  const columns = useMemo<ColumnDef<RfqSummary, unknown>[]>(
    () => [
      {
        id: 'number',
        header: 'Number',
        enableHiding: false,
        accessorFn: (r) => r.number ?? 'Draft',
        cell: ({ row }) =>
          row.original.number ? (
            <span className="tabular font-medium">{row.original.number}</span>
          ) : (
            <span className="text-muted-foreground">Draft</span>
          ),
      },
      {
        id: 'title',
        header: 'Title',
        accessorFn: (r) => r.title,
      },
      {
        id: 'project',
        header: 'Project',
        accessorFn: (r) => `${r.projectCode} ${r.projectName}`,
        cell: ({ row }) => <span className="tabular">{row.original.projectCode}</span>,
      },
      {
        id: 'dueDate',
        header: 'Quotes due',
        accessorFn: (r) => r.dueDate,
        meta: { searchText: (r) => formatDate(r.dueDate) },
        cell: ({ row }) => <IndianDate value={row.original.dueDate} />,
      },
      {
        id: 'quotes',
        header: 'Quotes',
        accessorFn: (r) => r.quoteCount,
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) => (
          <span className="tabular">
            {row.original.quoteCount} of {row.original.vendorCount}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (r) => r.status,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (r) => RFQ_STATUS_LABELS[r.status],
          filterOptions: RFQ_STATUSES.map((value) => ({ value, label: RFQ_STATUS_LABELS[value] })),
        },
        cell: ({ row }) => <RfqStatusBadge status={row.original.status} />,
      },
      {
        id: 'awarded',
        header: 'Awarded (landed)',
        accessorFn: (r) => (r.awardedTotal === null ? -1n : BigInt(r.awardedTotal)),
        sortingFn: (a, b) =>
          compareBig(
            a.original.awardedTotal === null ? -1n : BigInt(a.original.awardedTotal),
            b.original.awardedTotal === null ? -1n : BigInt(b.original.awardedTotal),
          ),
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) =>
          row.original.awardedTotal === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <Money value={paise(BigInt(row.original.awardedTotal))} />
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
          title="You do not have access to RFQs"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const canCreate = session.can('rfqs', 'create');
  const canExport = session.can('rfqs', 'export');
  const chosen = scope.kind === 'project' ? scope.projectId : null;
  const matches = (p: { id: string; code: string }) => p.id === chosen || p.code === chosen;
  const rows =
    chosen === null
      ? query.data
      : query.data?.filter((r) => matches({ id: r.projectId, code: r.projectCode }));
  const choosable = (projects.data ?? []).filter(
    (p) => p.status !== 'completed' && p.status !== 'on_hold' && (chosen === null || matches(p)),
  );
  const chosenProject = chosen === null ? undefined : projects.data?.find(matches);

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await rfqsClient().exportCsv(chosenProject ? { projectId: chosenProject.id } : {});
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  };

  const header = (
    <PageHeader
      title={TITLE}
      eyebrow="Purchase · all projects"
      description="Ask vendors to quote for approved indent lines, compare their landed cost, and award each line."
      actions={
        <div className="flex flex-wrap gap-2">
          {chosen !== null && (
            <Button variant="outline" onClick={() => setScope({ kind: 'all' })}>
              Show all projects
            </Button>
          )}
          {canExport && !company && (
            <Button variant="outline" onClick={() => void runExport()} loading={exporting}>
              {!exporting && <Download aria-hidden />}
              Export CSV
            </Button>
          )}
          {canCreate && !company && (
            <Button onClick={() => setCreating(true)} disabled={projects.isPending}>
              <Plus aria-hidden />
              New RFQ
            </Button>
          )}
        </div>
      }
    />
  );

  if (company) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          icon={<Briefcase aria-hidden />}
          title="RFQs belong to a project"
          description="Company-wide has no RFQs. Choose a project, or show all projects."
          action={
            <Button variant="outline" onClick={() => setScope({ kind: 'all' })}>
              Show all projects
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}
      {exportError ? <ErrorList error={exportError} /> : null}
      <DataTable
        label="RFQs"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        isLoading={query.isPending}
        error={query.isError && !query.data ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search RFQs…"
        onRowClick={(r) => void navigate({ to: '/rfqs/$rfqId', params: { rfqId: r.id } })}
        rowActionLabel={(r) => `Open ${r.number ?? 'draft RFQ'} ${r.title}`}
        empty={{
          title: 'No RFQs yet',
          description: canCreate
            ? 'Use New RFQ to ask vendors to quote for approved indents.'
            : 'RFQs raised by Purchase will appear here.',
        }}
      />
      {creating && <NewRfqDialog projects={choosable} onClose={() => setCreating(false)} />}
    </div>
  );
}
