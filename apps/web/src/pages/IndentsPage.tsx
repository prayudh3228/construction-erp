import {
  INDENT_PRIORITY_LABELS,
  INDENT_STATUSES,
  INDENT_STATUS_LABELS,
  type IndentSummary,
  formatDate,
  paise,
} from '@erp/shared';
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
import { indentsClient, useIndents } from '@/data/indents';
import { useProjects } from '@/data/projects';
import { IndentPriorityBadge, IndentStatusBadge, compareBig } from './indents/common';
import { NewIndentDialog } from './indents/NewIndentDialog';
import { ErrorList } from './settings/shared';

const TITLE = 'Indents';

const nextApprover = (i: IndentSummary) =>
  i.status === 'submitted' && i.nextRoleNames.length > 0 ? i.nextRoleNames.join(' or ') : '';

/** Purchase > Indents: material requests of every visible project, newest first. */
export function IndentsPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const navigate = useNavigate();
  const { scope, setScope } = useProjectScope();
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  const canView = session?.can('indents', 'view') ?? false;
  const company = scope.kind === 'company';
  const query = useIndents({}, canView && !company);
  const projects = useProjects();

  const columns = useMemo<ColumnDef<IndentSummary, unknown>[]>(
    () => [
      {
        id: 'number',
        header: 'Number',
        enableHiding: false,
        accessorFn: (i) => i.number ?? 'Draft',
        cell: ({ row }) =>
          row.original.number ? (
            <span className="tabular font-medium">{row.original.number}</span>
          ) : (
            <span className="text-muted-foreground">Draft</span>
          ),
      },
      {
        id: 'project',
        header: 'Project',
        accessorFn: (i) => `${i.projectCode} ${i.projectName}`,
        cell: ({ row }) => (
          <>
            <span className="tabular">{row.original.projectCode}</span>
            <span className="block text-xs text-muted-foreground">{row.original.projectName}</span>
          </>
        ),
      },
      {
        id: 'purpose',
        header: 'Purpose',
        accessorFn: (i) => i.purpose ?? '',
        cell: ({ row }) => row.original.purpose ?? <span className="text-muted-foreground">—</span>,
      },
      {
        id: 'requiredBy',
        header: 'Required by',
        accessorFn: (i) => i.requiredBy,
        meta: { searchText: (i) => formatDate(i.requiredBy) },
        cell: ({ row }) => <IndianDate value={row.original.requiredBy} />,
      },
      {
        id: 'priority',
        header: 'Priority',
        accessorFn: (i) => i.priority,
        meta: { searchText: (i) => INDENT_PRIORITY_LABELS[i.priority] },
        cell: ({ row }) => <IndentPriorityBadge priority={row.original.priority} />,
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (i) => i.status,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (i) => INDENT_STATUS_LABELS[i.status],
          filterOptions: INDENT_STATUSES.map((value) => ({
            value,
            label: INDENT_STATUS_LABELS[value],
          })),
        },
        cell: ({ row }) => <IndentStatusBadge status={row.original.status} />,
      },
      {
        id: 'total',
        header: 'Total',
        accessorFn: (i) => BigInt(i.total),
        sortingFn: (a, b) => compareBig(BigInt(a.original.total), BigInt(b.original.total)),
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) => <Money value={paise(BigInt(row.original.total))} />,
      },
      {
        id: 'nextApprover',
        header: 'Next approver',
        accessorFn: nextApprover,
        cell: ({ row }) =>
          nextApprover(row.original) || <span className="text-muted-foreground">—</span>,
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
          title="You do not have access to Indents"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const canCreate = session.can('indents', 'create');
  const canExport = session.can('indents', 'export');
  const chosen = scope.kind === 'project' ? scope.projectId : null;
  const matches = (p: { id: string; code: string }) => p.id === chosen || p.code === chosen;
  const rows =
    chosen === null
      ? query.data
      : query.data?.filter((i) => matches({ id: i.projectId, code: i.projectCode }));
  const choosable = (projects.data ?? []).filter(
    (p) => p.status !== 'completed' && (chosen === null || matches(p)),
  );
  const chosenProject = chosen === null ? undefined : projects.data?.find(matches);

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await indentsClient().exportCsv(chosenProject ? { projectId: chosenProject.id } : {});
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
      description="Material requests raised against a project. An indent is checked against the project's budget, then approved before it goes to purchase."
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
              New indent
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
          title="Indents belong to a project"
          description="Company-wide has no indents. Choose a project, or show all projects."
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
        label="Indents"
        columns={columns}
        data={rows}
        getRowId={(i) => i.id}
        isLoading={query.isPending}
        error={query.isError && !query.data ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search indents…"
        onRowClick={(i) => void navigate({ to: '/indents/$indentId', params: { indentId: i.id } })}
        rowActionLabel={(i) => `Open ${i.number ?? 'draft indent'} ${i.purpose ?? ''}`.trim()}
        empty={{
          title: 'No indents yet',
          description: canCreate
            ? 'Use New indent to ask for material.'
            : 'Indents raised by site and stores will appear here.',
        }}
      />
      {creating && <NewIndentDialog projects={choosable} onClose={() => setCreating(false)} />}
    </div>
  );
}
