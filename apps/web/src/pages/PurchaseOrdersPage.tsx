import {
  PO_DELIVERY_STATE_LABELS,
  PO_STATUSES,
  PO_STATUS_LABELS,
  type PoSummary,
  formatDate,
  paise,
  poLabel,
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
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useProjects } from '@/data/projects';
import { purchaseOrdersClient, usePurchaseOrders } from '@/data/purchase-orders';
import { NewPoDialog } from './purchase-orders/NewPoDialog';
import { DeliveryBadge, PoStatusBadge, compareBig } from './purchase-orders/common';
import { ErrorList } from './settings/shared';

const TITLE = 'Purchase orders';

const nextApprover = (p: PoSummary) =>
  p.status === 'submitted' && p.nextRoleNames.length > 0 ? p.nextRoleNames.join(' or ') : '';

/** Purchase > Purchase orders: orders of every visible project, newest first. */
export function PurchaseOrdersPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const navigate = useNavigate();
  const { scope, setScope } = useProjectScope();
  const [creating, setCreating] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  const canView = session?.can('purchase_orders', 'view') ?? false;
  const company = scope.kind === 'company';
  const query = usePurchaseOrders(overdueOnly ? { overdue: true } : {}, canView && !company);
  const projects = useProjects();

  const columns = useMemo<ColumnDef<PoSummary, unknown>[]>(
    () => [
      {
        id: 'number',
        header: 'Number',
        enableHiding: false,
        accessorFn: (p) => poLabel(p.number, p.revision) ?? 'Draft',
        cell: ({ row }) => {
          const label = poLabel(row.original.number, row.original.revision);
          return label ? (
            <span className="tabular font-medium">{label}</span>
          ) : (
            <span className="text-muted-foreground">Draft</span>
          );
        },
      },
      {
        id: 'project',
        header: 'Project',
        accessorFn: (p) => `${p.projectCode} ${p.projectName}`,
        cell: ({ row }) => (
          <>
            <span className="tabular">{row.original.projectCode}</span>
            <span className="block text-xs text-muted-foreground">{row.original.projectName}</span>
          </>
        ),
      },
      {
        id: 'vendor',
        header: 'Vendor',
        accessorFn: (p) => p.vendorName ?? '',
        cell: ({ row }) =>
          row.original.vendorName ?? <span className="text-muted-foreground">Not chosen</span>,
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: (p) => p.status,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (p) => PO_STATUS_LABELS[p.status],
          filterOptions: PO_STATUSES.map((value) => ({
            value,
            label: PO_STATUS_LABELS[value],
          })),
        },
        cell: ({ row }) => <PoStatusBadge status={row.original.status} />,
      },
      {
        id: 'total',
        header: 'Total',
        accessorFn: (p) => (p.total === null ? undefined : BigInt(p.total)),
        sortUndefined: 'last',
        sortingFn: (a, b) =>
          a.original.total === null || b.original.total === null
            ? a.original.total === b.original.total
              ? 0
              : a.original.total === null
                ? 1
                : -1
            : compareBig(BigInt(a.original.total), BigInt(b.original.total)),
        meta: { align: 'right', searchText: () => '' },
        cell: ({ row }) =>
          row.original.total === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <Money value={paise(BigInt(row.original.total))} />
          ),
      },
      {
        id: 'expectedDelivery',
        header: 'Expected delivery',
        accessorFn: (p) => p.expectedDelivery,
        meta: {
          searchText: (p) =>
            `${formatDate(p.expectedDelivery)} ${PO_DELIVERY_STATE_LABELS[p.deliveryState]}`,
        },
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-2">
            <IndianDate value={row.original.expectedDelivery} />
            <DeliveryBadge state={row.original.deliveryState} />
          </span>
        ),
      },
      {
        id: 'nextApprover',
        header: 'Next approver',
        accessorFn: nextApprover,
        cell: ({ row }) =>
          nextApprover(row.original) || <span className="text-muted-foreground">—</span>,
      },
      {
        id: 'raisedBy',
        header: 'Raised by',
        accessorFn: (p) => p.createdByName ?? '',
        cell: ({ row }) =>
          row.original.createdByName ?? <span className="text-muted-foreground">—</span>,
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
          title="You do not have access to Purchase orders"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const canCreate = session.can('purchase_orders', 'create');
  const canExport = session.can('purchase_orders', 'export');
  const chosen = scope.kind === 'project' ? scope.projectId : null;
  const matches = (p: { id: string; code: string }) => p.id === chosen || p.code === chosen;
  const rows =
    chosen === null
      ? query.data
      : query.data?.filter((p) => matches({ id: p.projectId, code: p.projectCode }));
  const choosable = (projects.data ?? []).filter(
    (p) => p.status !== 'completed' && (chosen === null || matches(p)),
  );
  const chosenProject = chosen === null ? undefined : projects.data?.find(matches);

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await purchaseOrdersClient().exportCsv({
        ...(chosenProject ? { projectId: chosenProject.id } : {}),
        ...(overdueOnly ? { overdue: true } : {}),
      });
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
      description="Orders to vendors, one project each. An order is checked against the project's budget, approved, then sent to the vendor and followed until the material arrives."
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
              New purchase order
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
          title="Purchase orders belong to a project"
          description="Company-wide has no purchase orders. Choose a project, or show all projects."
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
      <div className="flex items-center gap-2">
        <Switch id="overdue-only" checked={overdueOnly} onCheckedChange={setOverdueOnly} />
        <Label htmlFor="overdue-only">Overdue only</Label>
      </div>
      <DataTable
        label="Purchase orders"
        columns={columns}
        data={rows}
        getRowId={(p) => p.id}
        isLoading={query.isPending}
        error={query.isError && !query.data ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search purchase orders…"
        onRowClick={(p) => void navigate({ to: '/purchase-orders/$poId', params: { poId: p.id } })}
        rowActionLabel={(p) =>
          `Open ${poLabel(p.number, p.revision) ?? 'draft purchase order'} ${p.vendorName ?? ''}`.trim()
        }
        empty={{
          title: overdueOnly ? 'No overdue purchase orders' : 'No purchase orders yet',
          description: overdueOnly
            ? 'Every approved or sent order is on time.'
            : canCreate
              ? 'Use New purchase order to order material from a vendor.'
              : 'Purchase orders raised by the purchase team will appear here.',
        }}
      />
      {creating && <NewPoDialog projects={choosable} onClose={() => setCreating(false)} />}
    </div>
  );
}
