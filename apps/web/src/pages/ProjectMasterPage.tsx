import { type ProjectDetail, PROJECT_STATUS_LABELS, PROJECT_TYPE_LABELS } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ColumnDef } from '@tanstack/react-table';
import { Download, Plus, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { DataTable } from '@/components/data-table/data-table';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { projectMasterClient, projectMasterKeys } from '@/data/project-master';
import { ErrorList } from './settings/shared';
import { NewProjectDialog } from './projects/NewProjectDialog';
import { StatusBadge, TypeBadge, showDate } from './projects/common';

const TITLE = 'Project master';

/** All projects the user may see (projects:view). The API decides which; it never sends the rest. */
export function ProjectMasterPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  const canView = session?.can('projects', 'view') ?? false;
  const query = useQuery({
    queryKey: projectMasterKeys.list,
    queryFn: () => projectMasterClient().list(),
    enabled: canView,
  });

  const columns = useMemo<ColumnDef<ProjectDetail, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: 'Code',
        enableHiding: false,
        cell: ({ row }) => <span className="tabular whitespace-nowrap">{row.original.code}</span>,
      },
      { accessorKey: 'name', header: 'Name' },
      {
        accessorKey: 'type',
        header: 'Type',
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All types',
          searchText: (p) => PROJECT_TYPE_LABELS[p.type],
          filterOptions: Object.entries(PROJECT_TYPE_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => <TypeBadge type={row.original.type} />,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (p) => PROJECT_STATUS_LABELS[p.status],
          filterOptions: Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      { accessorKey: 'city', header: 'City' },
      {
        id: 'estimatedStart',
        header: 'Est. start',
        accessorFn: (p) => p.estimatedStart ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: (p) => showDate(p.estimatedStart) },
        cell: ({ row }) => (
          <span className="tabular whitespace-nowrap">{showDate(row.original.estimatedStart)}</span>
        ),
      },
      {
        id: 'estimatedCompletion',
        header: 'Est. completion',
        accessorFn: (p) => p.estimatedCompletion ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: (p) => showDate(p.estimatedCompletion) },
        cell: ({ row }) => (
          <span className="tabular whitespace-nowrap">
            {showDate(row.original.estimatedCompletion)}
          </span>
        ),
      },
      {
        id: 'client',
        header: 'Client',
        accessorFn: (p) => p.clientPartyName ?? p.clientName ?? '',
        cell: ({ row }) => row.original.clientPartyName ?? row.original.clientName ?? '—',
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
          title="You do not have access to the Project master"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const canCreate = session.can('projects', 'create');
  const canExport = session.can('projects', 'export');

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await projectMasterClient().exportProjectsCsv();
    } catch (e) {
      setExportError(e);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={TITLE}
        description="Every project the company runs. Records in all other screens point at a project from this list."
        actions={
          <>
            {canExport && (
              <Button variant="outline" onClick={() => void runExport()} loading={exporting}>
                {!exporting && <Download aria-hidden />}
                Export CSV
              </Button>
            )}
            {canCreate && (
              <Button onClick={() => setCreating(true)}>
                <Plus aria-hidden />
                New project
              </Button>
            )}
          </>
        }
      />
      {exportError ? <ErrorList error={exportError} /> : null}
      <DataTable
        label="Projects"
        columns={columns}
        data={query.data}
        getRowId={(p) => p.id}
        isLoading={query.isPending}
        error={query.isError ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search projects…"
        initialSorting={[{ id: 'code', desc: false }]}
        onRowClick={(p) =>
          void navigate({ to: '/projects/$projectId', params: { projectId: p.id } })
        }
        rowActionLabel={(p) => `Open ${p.code} ${p.name}`}
        empty={{
          title: 'No projects yet',
          description: canCreate
            ? 'Create the first project to get started.'
            : 'Projects you may see will appear here once Planning creates them.',
        }}
      />
      {creating && <NewProjectDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
