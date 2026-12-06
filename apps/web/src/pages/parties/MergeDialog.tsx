import { type PartyDetail, mergePartyRequestSchema, partyUsable } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { OptionPicker } from '@/components/ui/option-picker';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient, partyKeys } from '@/data/parties';
import { Textarea } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';

/** Fold this party into another one: its projects move, its bank accounts are switched off. */
export function MergeDialog({ party, onClose }: { party: PartyDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [intoId, setIntoId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const all = useQuery({ queryKey: partyKeys.list, queryFn: () => partiesClient().list() });
  const options = useMemo(
    () =>
      (all.data ?? [])
        .filter((p) => p.id !== party.id && partyUsable(p))
        .map((p) => ({
          value: p.id,
          label: p.tallyName,
          description: [p.legalName !== p.tallyName ? p.legalName : null, p.city, p.gstin]
            .filter(Boolean)
            .join(' · '),
          keywords: [p.legalName, p.city, p.gstin, p.pan, p.groupPath],
        })),
    [all.data, party.id],
  );
  const into = all.data?.find((p) => p.id === intoId);

  const merge = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof partiesClient>['merge']>[1]) =>
      partiesClient().merge(party.id, input),
    onSuccess: async (merged) => {
      queryClient.setQueryData(partyKeys.party(party.id), merged);
      await invalidatePartyData(queryClient);
      toast.success(
        `${party.tallyName} merged into ${merged.mergedIntoName ?? 'the other party'}.`,
      );
      onClose();
    },
  });

  const parsed = mergePartyRequestSchema.safeParse({
    intoId: intoId ?? '',
    reason,
    expectedUpdatedAt: party.updatedAt,
  });
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    merge.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Merge {party.tallyName} into another party</DialogTitle>
        <DialogDescription>
          Use this when the same party was entered twice. Choose the party to keep.
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label="Merge party">
          <div
            role="note"
            className="flex gap-2 rounded-md border border-warning/30 bg-warning-subtle p-3 text-sm text-warning-foreground"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="space-y-1">
              <p className="font-medium">This cannot be undone.</p>
              <p>
                {party.tallyName} is switched off and becomes read-only. Projects that name it as
                the client move to the party you keep. Its bank accounts are switched off; add them
                to the kept party if they are still needed.
              </p>
            </div>
          </div>
          {all.isError ? (
            <ErrorList error={all.error} />
          ) : (
            <FormField
              label="Party to keep"
              required
              error={submitted ? errors.intoId : undefined}
              {...(into
                ? { hint: `${party.tallyName} will be merged into ${into.tallyName}.` }
                : {})}
            >
              <OptionPicker
                options={options}
                value={intoId}
                onChange={(v) => {
                  merge.reset();
                  setIntoId(v);
                }}
                loading={all.isPending}
                placeholder="Choose a party"
                searchPlaceholder="Search by name, city or GSTIN…"
                emptyText="No active party matches that search."
              />
            </FormField>
          )}
          <FormField label="Reason" required error={submitted ? errors.reason : undefined}>
            <Textarea
              value={reason}
              onChange={(e) => {
                merge.reset();
                setReason(e.target.value);
              }}
            />
          </FormField>
          <ErrorList error={merge.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={merge.isPending}>
              Merge parties
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
