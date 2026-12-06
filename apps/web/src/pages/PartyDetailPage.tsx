import { PARTY_ERROR_CODES, partyRolesLabel } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeft, GitMerge, Info, Power, SearchX, ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { isApiError } from '@/api/client';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient, partyKeys } from '@/data/parties';
import { BankAccountsTab } from './parties/BankAccountsTab';
import { DetailsTab } from './parties/DetailsTab';
import { MergeDialog } from './parties/MergeDialog';
import { SwitchDialog } from './parties/SwitchDialog';
import { PartyStatusBadge, showInstant } from './parties/common';
import { ConfirmDialog } from './projects/common';

const BackLink = () => (
  <Link
    to="/parties"
    className="inline-flex items-center gap-1 text-sm text-primary underline-offset-4 hover:underline [&_svg]:size-4"
  >
    <ArrowLeft aria-hidden />
    Party master
  </Link>
);

/** One party: details, and bank accounts for those who may see them. */
export function PartyDetailPage() {
  const { partyId } = useParams({ strict: false }) as { partyId?: string };
  const session = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<'switch' | 'merge' | 'delete' | null>(null);
  const canView = session?.can('parties', 'view') ?? false;
  const id = partyId ?? '';

  const query = useQuery({
    queryKey: partyKeys.party(id),
    queryFn: () => partiesClient().get(id),
    enabled: canView && id !== '',
    // A missing party will not appear by retrying.
    retry: (count, e) => !(isApiError(e) && e.status === 404) && count < 1,
  });
  const party = query.data;
  usePageTitle(party ? party.tallyName : 'Party');

  const reload = useMutation({ mutationFn: () => query.refetch() });

  if (!session) return null;
  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Party" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to the Party master"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }
  if (query.isPending) {
    return (
      <div className="space-y-6">
        <BackLink />
        <LoadingState label="Loading party…" rows={4} />
      </div>
    );
  }
  if (query.isError && !query.data) {
    const notFound =
      isApiError(query.error) &&
      (query.error.status === 404 || query.error.code === PARTY_ERROR_CODES.notFound);
    return (
      <div className="space-y-6">
        <BackLink />
        {notFound ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title="Party not found"
            description="There is no such party."
            action={
              <Button asChild variant="outline">
                <Link to="/parties">Back to the Party master</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState
            title="Could not load the party"
            description="Check your connection and try again."
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )}
      </div>
    );
  }

  const p = query.data;
  const merged = p.mergedIntoId !== null;
  const canEdit = session.can('parties', 'edit');
  const canDelete = session.can('parties', 'delete');
  const canSeeBank = session.can('vendor_bank_details', 'view');

  return (
    <div className="space-y-6">
      <BackLink />
      <PageHeader
        title={p.tallyName}
        eyebrow={
          <span className="flex flex-wrap items-center gap-2">
            <span>{partyRolesLabel(p)}</span>
            <PartyStatusBadge party={p} />
          </span>
        }
        description={p.legalName !== p.tallyName ? `Legal name: ${p.legalName}` : undefined}
        actions={
          !merged && (
            <div className="flex flex-wrap gap-2">
              {canEdit && (
                <Button variant="outline" onClick={() => setDialog('switch')}>
                  <Power aria-hidden />
                  {p.active ? 'Switch off' : 'Switch on'}
                </Button>
              )}
              {canDelete && (
                <Button variant="outline" onClick={() => setDialog('merge')}>
                  <GitMerge aria-hidden />
                  Merge into another party
                </Button>
              )}
              {canDelete && (
                <Button variant="outline" onClick={() => setDialog('delete')}>
                  <Trash2 aria-hidden />
                  Delete party
                </Button>
              )}
            </div>
          )
        }
      />
      {merged && p.mergedAt && (
        <div
          role="status"
          className="flex gap-2 rounded-md border border-info/20 bg-info-subtle p-3 text-sm text-info-foreground"
        >
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Merged into{' '}
            <Link
              to="/parties/$partyId"
              params={{ partyId: p.mergedIntoId! }}
              className="font-medium underline underline-offset-4 hover:no-underline"
            >
              {p.mergedIntoName}
            </Link>{' '}
            on {showInstant(p.mergedAt)}. This party is read-only.
          </p>
        </div>
      )}
      {!merged && !p.active && (
        <div
          role="status"
          className="flex gap-2 rounded-md border border-border bg-surface-muted p-3 text-sm"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            Switched off{p.inactiveReason ? `: ${p.inactiveReason}` : '.'} It cannot be chosen on
            new documents.
          </p>
        </div>
      )}
      <Tabs defaultValue="details">
        <TabsList aria-label="Party sections">
          <TabsTrigger value="details">Details</TabsTrigger>
          {canSeeBank && <TabsTrigger value="bank">Bank accounts</TabsTrigger>}
        </TabsList>
        <TabsContent value="details">
          <DetailsTab
            party={p}
            canEdit={canEdit}
            onReload={() => reload.mutateAsync()}
            reloading={reload.isPending}
          />
        </TabsContent>
        {canSeeBank && (
          <TabsContent value="bank">
            <BankAccountsTab
              key={p.id}
              partyId={p.id}
              canCreate={session.can('vendor_bank_details', 'create')}
              canEdit={session.can('vendor_bank_details', 'edit')}
              readOnly={merged}
            />
          </TabsContent>
        )}
      </Tabs>
      {dialog === 'switch' && <SwitchDialog party={p} onClose={() => setDialog(null)} />}
      {dialog === 'merge' && <MergeDialog party={p} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          title={`Delete ${p.tallyName}?`}
          description="Only a party that no project or bank account uses can be deleted. Otherwise switch it off or merge it. This cannot be undone."
          confirmLabel="Delete party"
          danger
          onClose={() => setDialog(null)}
          run={async () => {
            await partiesClient().remove(p.id);
            toast.success(`${p.tallyName} deleted.`);
            setDialog(null);
            // Leave the page first, so it does not refetch the deleted party and flash "not found".
            await navigate({ to: '/parties' });
            queryClient.removeQueries({ queryKey: partyKeys.party(p.id) });
            await invalidatePartyData(queryClient);
          }}
        />
      )}
    </div>
  );
}
