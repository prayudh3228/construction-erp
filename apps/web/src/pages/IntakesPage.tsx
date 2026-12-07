import {
  INTAKE_STATUSES,
  INTAKE_STATUS_LABELS,
  type IntakeDetail,
  PROJECT_TYPE_LABELS,
  formatDate,
  intakeClientLabel,
  paise,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ColumnDef } from '@tanstack/react-table';
import { Download, Plus, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { DataTable } from '@/components/data-table/data-table';
import { IndianDate, Money } from '@/components/format';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { documentKeys, intakesClient } from '@/data/documents';
import { IntakeStatusBadge } from './intakes/common';
import { NewIntakeDialog } from './intakes/NewIntakeDialog';
import { TypeBadge } from './projects/common';
import { ErrorList } from './settings/shared';

const TITLE = 'Project intake';

const valueOf = (i: IntakeDetail): bigint | undefined =>
  i.estimatedValue === null ? undefined : BigInt(i.estimatedValue);

/** Enquiries and tenders (documents:view), newest first. */
export function IntakesPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  const canView = session?.can('documents', 'view') ?? false;
  const query = useQuery({
    queryKey: documentKeys.intakeList(),
    queryFn: () => intakesClient().list(),
    enabled: canView,
  });

  const columns = useMemo<ColumnDef<IntakeDetail, unknown>[]>(
    () => [
      { accessorKey: 'number', header: 'Number', enableHiding: false },
      { accessorKey: 'title', header: 'Title' },
      {
        id: 'type',
        header: 'Type',
        accessorFn: (i) => i.type,
        meta: { searchText: (i) => PROJECT_TYPE_LABELS[i.type] },
        cell: ({ row }) => <TypeBadge type={row.original.type} />,
      },
      {
        id: 'client',
        header: 'Client',
        accessorFn: (i) => intakeClientLabel(i),
        cell: ({ row }) => intakeClientLabel(row.original) || '—',
      },
      {
        id: 'receivedOn',
        header: 'Received',
        accessorFn: (i) => i.receivedOn,
        meta: { searchText: (i) => formatDate(i.receivedOn) },
        cell: ({ row }) => <IndianDate value={row.original.receivedOn} />,
      },
      {
        id: 'dueOn',
        header: 'Due',
        accessorFn: (i) => i.dueOn ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: (i) => (i.dueOn ? formatDate(i.dueOn) : '') },
        cell: ({ row }) => (row.original.dueOn ? <IndianDate value={row.original.dueOn} /> : '—'),
      },
      {
        id: 'estimatedValue',
        header: 'Est. value',
        accessorFn: valueOf,
        sortUndefined: 'last',
        sortingFn: (a, b) => {
          const x = valueOf(a.original) ?? 0n;
          const y = valueOf(b.original) ?? 0n;
          return x < y ? -1 : x > y ? 1 : 0;
        },
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) => {
          const v = valueOf(row.original);
          return v === undefined ? '—' : <Money value={paise(v)} />;
        },
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (i) => i.status,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (i) => INTAKE_STATUS_LABELS[i.status],
          filterOptions: INTAKE_STATUSES.map((value) => ({
            value,
            label: INTAKE_STATUS_LABELS[value],
          })),
        },
        cell: ({ row }) => <IntakeStatusBadge status={row.original.status} />,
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
          title="You do not have access to Project intake"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const canCreate = session.can('documents', 'create');
  const canExport = session.can('documents', 'export');

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await intakesClient().exportCsv();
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
        description="Enquiries and tenders are written down here, with their papers, until the company decides. An approved one becomes a project."
        actions={
          <div className="flex flex-wrap gap-2">
            {canExport && (
              <Button variant="outline" onClick={() => void runExport()} loading={exporting}>
                {!exporting && <Download aria-hidden />}
                Export
              </Button>
            )}
            {canCreate && (
              <Button onClick={() => setCreating(true)}>
                <Plus aria-hidden />
                New intake
              </Button>
            )}
          </div>
        }
      />
      {exportError ? <ErrorList error={exportError} /> : null}
      <DataTable
        label="Intakes"
        columns={columns}
        data={query.data}
        getRowId={(i) => i.id}
        isLoading={query.isPending}
        error={query.isError && !query.data ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search intakes…"
        initialSorting={[{ id: 'receivedOn', desc: true }]}
        onRowClick={(i) => void navigate({ to: '/intakes/$intakeId', params: { intakeId: i.id } })}
        rowActionLabel={(i) => `Open ${i.number}`}
        empty={{
          title: 'No intakes yet',
          description: canCreate
            ? 'Record the first enquiry or tender.'
            : 'Enquiries will appear here once Planning records them.',
        }}
      />
      {creating && <NewIntakeDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
