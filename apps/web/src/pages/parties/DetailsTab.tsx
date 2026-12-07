import {
  CONSTITUTION_LABELS,
  GST_REGISTRATION_LABELS,
  type PartyDetail,
  partyRolesLabel,
  stateName,
  updatePartyRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient, partyKeys } from '@/data/parties';
import { IndianDate } from '@/components/format';
import { PartyEditor } from './PartyEditor';
import { valuesOfParty } from './PartyForm';

function Item({
  label,
  children,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={wide ? 'space-y-0.5 sm:col-span-2' : 'space-y-0.5'}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children || '—'}</dd>
    </div>
  );
}

export function DetailsTab({
  party,
  canEdit,
  onReload,
  reloading,
}: {
  party: PartyDetail;
  canEdit: boolean;
  onReload: () => Promise<{ data?: PartyDetail }>;
  reloading: boolean;
}) {
  const [editing, setEditing] = useState(false);
  // Bumped only by the Reload button after a conflict, so a background refetch never wipes what
  // someone is typing (their save then gets the "changed since you opened it" answer instead).
  const [formVersion, setFormVersion] = useState(0);
  // The copy the open form works on: the fresh one after Reload, else the one on screen.
  const [formCopy, setFormCopy] = useState<PartyDetail | null>(null);
  const merged = party.mergedIntoId !== null;
  const tds = useQuery({
    queryKey: partyKeys.tdsCategories,
    queryFn: () => partiesClient().listTdsCategories(),
  });

  if (editing && canEdit && !merged) {
    return (
      <EditForm
        key={formVersion}
        party={formCopy ?? party}
        onDone={() => {
          setEditing(false);
          setFormCopy(null);
        }}
        onReload={async () => {
          // Reopen the form on the fresh copy itself, not on whatever the page shows by then.
          const fresh = await onReload();
          if (fresh.data) setFormCopy(fresh.data);
          setFormVersion((v) => v + 1);
        }}
        reloading={reloading}
      />
    );
  }
  const tdsName = party.tdsCategory
    ? (tds.data?.find((t) => t.key === party.tdsCategory)?.name ?? party.tdsCategory)
    : '';
  return (
    <div className="space-y-4">
      <dl className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Item label="Tally ledger name">{party.tallyName}</Item>
        <Item label="Legal name">{party.legalName}</Item>
        <Item label="Group" wide>
          {party.groupPath}
        </Item>
        <Item label="Role">{partyRolesLabel(party)}</Item>
        <Item label="Constitution">{CONSTITUTION_LABELS[party.constitution]}</Item>
        <Item label="GST registration">{GST_REGISTRATION_LABELS[party.gstRegistration]}</Item>
        <Item label="GSTIN">
          <span className="tabular">{party.gstin}</span>
        </Item>
        <Item label="PAN">
          <span className="tabular">{party.pan}</span>
        </Item>
        <Item label="Address" wide>
          {party.address}
        </Item>
        <Item label="City">{party.city}</Item>
        <Item label="State">{party.stateCode ? (stateName(party.stateCode) ?? '') : ''}</Item>
        <Item label="PIN code">
          <span className="tabular">{party.pinCode}</span>
        </Item>
        <Item label="Contact person">{party.contactPerson}</Item>
        <Item label="Phone">{party.phone}</Item>
        <Item label="Email">{party.email}</Item>
        <Item label="Credit period">
          {party.creditPeriodDays === null
            ? ''
            : `${party.creditPeriodDays} ${party.creditPeriodDays === 1 ? 'day' : 'days'}`}
        </Item>
        <Item label="TDS category">{tdsName}</Item>
        <Item label="Used as client on">
          {party.projectCount === 0
            ? 'No projects'
            : `${party.projectCount} ${party.projectCount === 1 ? 'project' : 'projects'}`}
        </Item>
        <Item label="Notes" wide>
          {party.notes}
        </Item>
        <Item label="Added on">
          <IndianDate value={new Date(party.createdAt)} />
        </Item>
        <Item label="Last changed on">
          <IndianDate value={new Date(party.updatedAt)} />
        </Item>
      </dl>
      {merged ? (
        <p className="text-sm text-muted-foreground">
          A merged party is read-only. Its records now belong to {party.mergedIntoName}.
        </p>
      ) : canEdit ? (
        <Button variant="outline" onClick={() => setEditing(true)}>
          Edit details
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">You can view this party but not edit it.</p>
      )}
    </div>
  );
}

function EditForm({
  party,
  onDone,
  onReload,
  reloading,
}: {
  party: PartyDetail;
  onDone: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const queryClient = useQueryClient();
  // The version the form was filled from: a background refetch must not make an old form
  // look current (its save would then overwrite someone else's change).
  const [openedAt] = useState(() => party.updatedAt);
  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof partiesClient>['update']>[1]) =>
      partiesClient().update(party.id, input),
    onSuccess: async (saved) => {
      queryClient.setQueryData(partyKeys.party(party.id), saved);
      await invalidatePartyData(queryClient);
      toast.success('Party details saved.');
      onDone();
    },
  });
  return (
    <PartyEditor
      ariaLabel="Edit party"
      partyId={party.id}
      initial={valuesOfParty(party)}
      parse={(input) =>
        updatePartyRequestSchema.safeParse({ ...input, expectedUpdatedAt: openedAt })
      }
      mutation={save}
      submitLabel="Save changes"
      onCancel={onDone}
      onReload={onReload}
      reloading={reloading}
    />
  );
}
