import {
  PROJECT_STATUS_LABELS,
  type ProjectStatus,
  type ScheduleAlertRow,
  type ScheduleSummaryRow,
  formatDate,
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
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { scheduleClient, scheduleKeys } from '@/data/schedule';
import { StatusBadge } from './projects/common';
import { AlertBadge, Delay } from './schedule/common';

const TITLE = 'Schedules';
const date = (d: string | null) => (d ? <span className="tabular">{formatDate(d)}</span> : '—');

/** Planning > Schedules: every visible project's completion picture, and the open alerts. */
export function SchedulesPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const { scope, setScope } = useProjectScope();
  const canView = session?.can('schedule', 'view') ?? false;
  const summary = useQuery({
    queryKey: scheduleKeys.summary,
    queryFn: () => scheduleClient().summary(),
    enabled: canView,
  });
  const alerts = useQuery({
    queryKey: scheduleKeys.alerts,
    queryFn: () => scheduleClient().alerts(),
    enabled: canView,
  });

  const columns = useMemo<ColumnDef<ScheduleSummaryRow, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: 'Project',
        enableHiding: false,
        cell: ({ row }) => (
          <Link
            to="/projects/$projectId"
            params={{ projectId: row.original.projectId }}
            search={{ tab: 'schedule' }}
            aria-label={`${row.original.code} schedule`}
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
          searchText: (r) => PROJECT_STATUS_LABELS[r.status as ProjectStatus],
          filterOptions: Object.entries(PROJECT_STATUS_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => <StatusBadge status={row.original.status as ProjectStatus} />,
      },
      {
        id: 'planned',
        header: 'Planned completion',
        accessorFn: (r) => r.plannedCompletion ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: () => '' },
        cell: ({ row }) => date(row.original.plannedCompletion),
      },
      {
        id: 'forecast',
        header: 'Forecast completion',
        accessorFn: (r) => r.forecastCompletion ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: () => '' },
        cell: ({ row }) => date(row.original.forecastCompletion),
      },
      {
        id: 'delay',
        header: 'Against plan',
        accessorFn: (r) => r.delayDays ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: () => '' },
        cell: ({ row }) => <Delay days={row.original.delayDays} />,
      },
      {
        id: 'progress',
        header: 'Progress',
        accessorFn: (r) => r.progressPercent,
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) => <span className="tabular">{row.original.progressPercent}%</span>,
      },
      {
        id: 'done',
        header: 'Done',
        accessorFn: (r) => r.doneCount,
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) => (
          <span className="tabular">
            {row.original.doneCount} of {row.original.taskCount}
          </span>
        ),
      },
      {
        id: 'baseline',
        header: 'Baseline',
        accessorFn: (r) => r.baselineVersion ?? undefined,
        sortUndefined: 'last',
        meta: { searchText: () => '' },
        cell: ({ row }) =>
          row.original.baselineVersion === null ? (
            <span className="text-muted-foreground">None</span>
          ) : (
            `B${row.original.baselineVersion}`
          ),
      },
      {
        id: 'alerts',
        header: 'Alerts',
        accessorFn: (r) => r.alerts.danger * 10000 + r.alerts.warning * 100 + r.alerts.info,
        meta: { searchText: () => '' },
        cell: ({ row }) => {
          const a = row.original.alerts;
          if (a.danger + a.warning + a.info === 0)
            return <span className="text-muted-foreground">None</span>;
          return (
            <span className="flex flex-wrap gap-1">
              {a.danger > 0 && <Badge tone="danger">{a.danger} serious</Badge>}
              {a.warning > 0 && <Badge tone="warning">{a.warning} warning</Badge>}
              {a.info > 0 && <Badge tone="info">{a.info} info</Badge>}
            </span>
          );
        },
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
          title="You do not have access to Schedules"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const chosen = scope.kind === 'project' ? scope.projectId : null;
  const rows =
    chosen === null
      ? summary.data
      : summary.data?.filter((r) => r.projectId === chosen || r.code === chosen);
  const alertRows =
    chosen === null
      ? alerts.data
      : alerts.data?.filter((r) => r.projectId === chosen || r.projectCode === chosen);

  return (
    <div className="space-y-6">
      <PageHeader
        title={TITLE}
        eyebrow="Planning · all projects"
        description="Planned and forecast completion, progress and alerts for each project. Open a project to see its tasks."
        actions={
          chosen !== null ? (
            <Button variant="outline" onClick={() => setScope({ kind: 'all' })}>
              Show all projects
            </Button>
          ) : undefined
        }
      />
      <DataTable
        label="Project schedules"
        columns={columns}
        data={rows}
        getRowId={(r) => r.projectId}
        isLoading={summary.isPending}
        error={summary.isError && !summary.data ? summary.error : undefined}
        onRetry={() => void summary.refetch()}
        searchPlaceholder="Search projects…"
        initialSorting={[{ id: 'code', desc: false }]}
        empty={{
          title: 'No projects yet',
          description: 'Projects you are assigned to will appear here with their schedules.',
        }}
      />
      <AlertsSection
        rows={alertRows}
        loading={alerts.isPending}
        failed={alerts.isError}
        retry={() => void alerts.refetch()}
      />
    </div>
  );
}

function AlertsSection({
  rows,
  loading,
  failed,
  retry,
}: {
  rows: ScheduleAlertRow[] | undefined;
  loading: boolean;
  failed: boolean;
  retry: () => void;
}) {
  return (
    <section aria-labelledby="all-alerts-heading" className="space-y-2">
      <h2 id="all-alerts-heading" className="text-base font-semibold">
        Alerts
      </h2>
      {loading ? (
        <LoadingState label="Loading alerts…" rows={2} />
      ) : failed || !rows ? (
        <ErrorState
          title="Could not load the alerts"
          description="Check your connection and try again."
          onRetry={retry}
        />
      ) : rows.length === 0 ? (
        <p className="rounded-md border border-border bg-surface-muted p-3 text-sm text-muted-foreground">
          No alerts
        </p>
      ) : (
        <div
          className="overflow-x-auto rounded-lg border border-border"
          role="region"
          aria-label="Schedule alerts"
          tabIndex={0}
        >
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Schedule alerts, most serious first</caption>
            <thead className="bg-surface-muted text-muted-foreground">
              <tr>
                {['Alert', 'Project', 'Task', 'Message'].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r, i) => (
                <tr key={i} className="align-top">
                  <td className="px-3 py-2">
                    <AlertBadge alert={r} />
                  </td>
                  <td className="px-3 py-2">
                    <Link
                      to="/projects/$projectId"
                      params={{ projectId: r.projectId }}
                      search={{ tab: 'schedule' }}
                      className="tabular text-primary underline-offset-4 hover:underline"
                    >
                      {r.projectCode}
                    </Link>
                    <span className="block text-xs text-muted-foreground">{r.projectName}</span>
                  </td>
                  <td className="px-3 py-2">{r.taskName ?? '—'}</td>
                  <td className="px-3 py-2">{r.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
