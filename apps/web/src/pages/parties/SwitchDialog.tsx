import { type PartyDetail, updatePartyRequestSchema } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient, partyKeys } from '@/data/parties';
import { Textarea } from '../projects/common';
import { ErrorList } from '../settings/shared';

/** Switch a party off (with a reason) or back on. Switched-off parties stay for history. */
export function SwitchDialog({ party, onClose }: { party: PartyDetail; onClose: () => void }) {
  const queryClient = useQueryClient();
  const turningOff = party.active;
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof partiesClient>['update']>[1]) =>
      partiesClient().update(party.id, input),
    onSuccess: async (saved) => {
      queryClient.setQueryData(partyKeys.party(party.id), saved);
      await invalidatePartyData(queryClient);
      toast.success(
        turningOff ? `${party.tallyName} switched off.` : `${party.tallyName} switched on.`,
      );
      onClose();
    },
  });

  const parsed = updatePartyRequestSchema.safeParse({
    active: !turningOff,
    ...(turningOff ? { inactiveReason: reason } : {}),
    expectedUpdatedAt: party.updatedAt,
  });
  const missing = turningOff && reason.trim() === '';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (missing || !parsed.success) return;
    save.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>
          {turningOff ? `Switch off ${party.tallyName}?` : `Switch on ${party.tallyName}?`}
        </DialogTitle>
        <DialogDescription>
          {turningOff
            ? 'A switched-off party stays in the records but cannot be chosen on new documents. You can switch it on again.'
            : 'The party can be chosen on new documents again.'}
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label="Switch party">
          {turningOff && (
            <FormField
              label="Reason"
              required
              error={submitted && missing ? 'Write down why it is switched off.' : undefined}
            >
              <Textarea
                value={reason}
                onChange={(e) => {
                  save.reset();
                  setReason(e.target.value);
                }}
              />
            </FormField>
          )}
          <ErrorList error={save.error} />
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {turningOff ? 'Switch off' : 'Switch on'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
