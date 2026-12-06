import { GST_REGISTRATION_LABELS, type PartyDetail, partyRolesLabel, stateName } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type ColumnDef } from '@tanstack/react-table';
import { Download, FolderTree, Plus, ShieldAlert, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { DataTable } from '@/components/data-table/data-table';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { partiesClient, partyKeys } from '@/data/parties';
import { GroupsDialog } from './parties/GroupsDialog';
import { ImportDialog } from './parties/ImportDialog';
import { NewPartyDialog } from './parties/NewPartyDialog';
import { PARTY_STATUS_LABELS, PartyStatusBadge, partyStatus } from './parties/common';
import { ErrorList } from './settings/shared';

const TITLE = 'Party master';

type RoleKey = 'creditor' | 'debtor' | 'both';
const roleKey = (p: PartyDetail): RoleKey =>
  p.isCreditor && p.isDebtor ? 'both' : p.isCreditor ? 'creditor' : 'debtor';
const ROLE_LABELS: Record<RoleKey, string> = {
  creditor: 'Creditor',
  debtor: 'Debtor',
  both: 'Creditor and debtor',
};

const where = (p: PartyDetail) =>
  [p.city, p.stateCode ? stateName(p.stateCode) : null].filter(Boolean).join(', ');

/** All parties (parties:view), including switched-off and merged ones. */
export function PartyMasterPage() {
  usePageTitle(TITLE);
  const session = useSession();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'new' | 'import' | 'groups' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);

  const canView = session?.can('parties', 'view') ?? false;
  const query = useQuery({
    queryKey: partyKeys.list,
    queryFn: () => partiesClient().list(),
    enabled: canView,
  });

  const groupOptions = useMemo(
    () =>
      [...new Set((query.data ?? []).map((p) => p.groupPath))]
        .sort((a, b) => a.localeCompare(b, 'en-IN'))
        .map((path) => ({ value: path, label: path })),
    [query.data],
  );

  const columns = useMemo<ColumnDef<PartyDetail, unknown>[]>(
    () => [
      { accessorKey: 'tallyName', header: 'Tally name', enableHiding: false },
      { accessorKey: 'legalName', header: 'Legal name' },
      {
        id: 'group',
        header: 'Group',
        accessorFn: (p) => p.groupPath,
        filterFn: 'equalsString',
        meta: { filterAllLabel: 'All groups', filterOptions: groupOptions },
      },
      {
        id: 'roles',
        header: 'Role',
        accessorFn: roleKey,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All roles',
          searchText: (p) => partyRolesLabel(p),
          filterOptions: (Object.keys(ROLE_LABELS) as RoleKey[]).map((value) => ({
            value,
            label: ROLE_LABELS[value],
          })),
        },
        cell: ({ row }) => partyRolesLabel(row.original),
      },
      {
        id: 'gstin',
        header: 'GSTIN',
        accessorFn: (p) => p.gstin ?? '',
        cell: ({ row }) => (
          <span className="tabular whitespace-nowrap">{row.original.gstin ?? '—'}</span>
        ),
      },
      {
        id: 'gstRegistration',
        header: 'GST registration',
        accessorFn: (p) => p.gstRegistration,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All GST registrations',
          searchText: (p) => GST_REGISTRATION_LABELS[p.gstRegistration],
          filterOptions: Object.entries(GST_REGISTRATION_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => GST_REGISTRATION_LABELS[row.original.gstRegistration],
      },
      {
        id: 'pan',
        header: 'PAN',
        accessorFn: (p) => p.pan ?? '',
        cell: ({ row }) => (
          <span className="tabular whitespace-nowrap">{row.original.pan ?? '—'}</span>
        ),
      },
      {
        id: 'location',
        header: 'City and state',
        accessorFn: where,
        cell: ({ row }) => where(row.original) || '—',
      },
      {
        id: 'creditPeriod',
        header: 'Credit period',
        accessorFn: (p) => p.creditPeriodDays ?? undefined,
        sortUndefined: 'last',
        meta: {
          align: 'right',
          searchText: (p) => (p.creditPeriodDays === null ? '' : `${p.creditPeriodDays} days`),
        },
        cell: ({ row }) => {
          const d = row.original.creditPeriodDays;
          return d === null ? '—' : `${d} ${d === 1 ? 'day' : 'days'}`;
        },
      },
      {
        id: 'status',
        header: 'Status',
        accessorFn: partyStatus,
        filterFn: 'equalsString',
        meta: {
          filterAllLabel: 'All statuses',
          searchText: (p) => PARTY_STATUS_LABELS[partyStatus(p)],
          filterOptions: Object.entries(PARTY_STATUS_LABELS).map(([value, label]) => ({
            value,
            label,
          })),
        },
        cell: ({ row }) => <PartyStatusBadge party={row.original} />,
      },
    ],
    [groupOptions],
  );

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title={TITLE} />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to the Party master"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }

  const canCreate = session.can('parties', 'create');
  const canExport = session.can('parties', 'export');

  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await partiesClient().exportCsv();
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
        description="Vendors, contractors, consultants, clients and customers. Records in other screens point at a party from this list."
        actions={
          <div className="flex flex-wrap gap-2">
            {canExport && (
              <Button variant="outline" onClick={() => void runExport()} loading={exporting}>
                {!exporting && <Download aria-hidden />}
                Export CSV
              </Button>
            )}
            {canCreate && (
              <Button variant="outline" onClick={() => setDialog('import')}>
                <Upload aria-hidden />
                Import
              </Button>
            )}
            <Button variant="outline" onClick={() => setDialog('groups')}>
              <FolderTree aria-hidden />
              Groups
            </Button>
            {canCreate && (
              <Button onClick={() => setDialog('new')}>
                <Plus aria-hidden />
                New party
              </Button>
            )}
          </div>
        }
      />
      {exportError ? <ErrorList error={exportError} /> : null}
      <DataTable
        label="Parties"
        columns={columns}
        data={query.data}
        getRowId={(p) => p.id}
        isLoading={query.isPending}
        error={query.isError && !query.data ? query.error : undefined}
        onRetry={() => void query.refetch()}
        searchPlaceholder="Search parties…"
        initialSorting={[{ id: 'tallyName', desc: false }]}
        onRowClick={(p) => void navigate({ to: '/parties/$partyId', params: { partyId: p.id } })}
        rowActionLabel={(p) => `Open ${p.tallyName}`}
        empty={{
          title: 'No parties yet',
          description: canCreate
            ? 'Add the first party, or import a list from Excel.'
            : 'Parties will appear here once Accounts or Purchase add them.',
        }}
      />
      {dialog === 'new' && <NewPartyDialog onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog === 'groups' && (
        <GroupsDialog
          onClose={() => setDialog(null)}
          canCreate={canCreate}
          canEdit={session.can('parties', 'edit')}
          canDelete={session.can('parties', 'delete')}
        />
      )}
    </div>
  );
}
