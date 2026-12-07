import {
  INTAKE_SOURCE_LABELS,
  type IntakeDetail,
  PROJECT_TYPE_LABELS,
  fromPaiseString,
  intakeClientLabel,
  stateName,
  updateIntakeRequestSchema,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil } from 'lucide-react';
import { useState } from 'react';
import { IndianDate, Money } from '@/components/format';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';
import { documentKeys, intakesClient, invalidateIntakes } from '@/data/documents';
import { IntakeEditor, valuesOfIntake } from './IntakeForm';
import { Item } from './common';

const date = (v: string | null) => (v ? <IndianDate value={v} /> : null);

export function DetailsTab({
  intake,
  canEdit,
  onReload,
  reloading,
}: {
  intake: IntakeDetail;
  /** documents:edit; the form still only opens while the intake is open. */
  canEdit: boolean;
  onReload: () => Promise<{ data?: IntakeDetail }>;
  reloading: boolean;
}) {
  const [editing, setEditing] = useState(false);
  // Bumped only by Reload after a conflict, so a background refetch never wipes what is typed.
  const [formVersion, setFormVersion] = useState(0);
  const [formCopy, setFormCopy] = useState<IntakeDetail | null>(null);
  const queryClient = useQueryClient();
  const mayEdit = canEdit && intake.status === 'open';

  const copy = formCopy ?? intake;
  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof intakesClient>['update']>[1]) =>
      intakesClient().update(intake.id, input),
    onSuccess: async (saved) => {
      queryClient.setQueryData(documentKeys.intake(intake.id), saved);
      await invalidateIntakes(queryClient);
      toast.success('Intake saved.');
      setEditing(false);
      setFormCopy(null);
    },
  });

  if (editing && mayEdit) {
    return (
      <IntakeEditor
        key={formVersion}
        ariaLabel="Edit intake"
        initial={valuesOfIntake(copy)}
        parse={(input) =>
          updateIntakeRequestSchema.safeParse({ ...input, expectedUpdatedAt: copy.updatedAt })
        }
        mutation={save}
        submitLabel="Save changes"
        currentClient={
          copy.clientPartyId
            ? { id: copy.clientPartyId, name: copy.clientPartyName ?? 'Client' }
            : null
        }
        onCancel={() => {
          save.reset();
          setEditing(false);
          setFormCopy(null);
        }}
        onReload={async () => {
          const fresh = await onReload();
          save.reset();
          if (fresh.data) setFormCopy(fresh.data);
          setFormVersion((v) => v + 1);
        }}
        reloading={reloading}
      />
    );
  }

  return (
    <div className="space-y-4">
      <dl className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Item label="Type">{PROJECT_TYPE_LABELS[intake.type]}</Item>
        <Item label="Source">{INTAKE_SOURCE_LABELS[intake.source]}</Item>
        <Item label="Received on">{date(intake.receivedOn)}</Item>
        <Item label="Due on">{date(intake.dueOn)}</Item>
        <Item label="City">{intake.city}</Item>
        <Item label="State">{intake.stateCode ? (stateName(intake.stateCode) ?? '') : ''}</Item>
        <Item label="Site address" wide>
          {intake.siteAddress}
        </Item>
        <Item label="Client">{intakeClientLabel(intake)}</Item>
        <Item label="Contact person">{intake.contactPerson}</Item>
        <Item label="Contact phone">{intake.contactPhone}</Item>
        <Item label="Estimated value">
          {intake.estimatedValue === null ? null : (
            <Money value={fromPaiseString(intake.estimatedValue)} />
          )}
        </Item>
        <Item label="Estimated start">{date(intake.estimatedStart)}</Item>
        <Item label="Estimated completion">{date(intake.estimatedCompletion)}</Item>
        <Item label="Scope of work" wide>
          {intake.scope}
        </Item>
        <Item label="Recorded by">{intake.createdByName}</Item>
      </dl>
      {mayEdit ? (
        <Button variant="outline" onClick={() => setEditing(true)}>
          <Pencil aria-hidden />
          Edit
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          {intake.status === 'open'
            ? 'You can view this intake but not change it.'
            : 'Only an open intake can be edited. Reopen it first if it needs a change.'}
        </p>
      )}
    </div>
  );
}
