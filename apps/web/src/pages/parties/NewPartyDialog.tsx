import { createPartyRequestSchema } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient } from '@/data/parties';
import { PartyEditor } from './PartyEditor';
import { emptyPartyValues } from './PartyForm';

export function NewPartyDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const create = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof partiesClient>['create']>[0]) =>
      partiesClient().create(input),
    onSuccess: async (party) => {
      await invalidatePartyData(queryClient);
      toast.success(`Party ${party.tallyName} created.`);
      onClose();
      void navigate({ to: '/parties/$partyId', params: { partyId: party.id } });
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogTitle>New party</DialogTitle>
        <DialogDescription>
          A vendor, contractor, consultant, client or customer. Bank accounts are added on the party
          page after saving.
        </DialogDescription>
        <PartyEditor
          ariaLabel="New party"
          inDialog
          initial={emptyPartyValues}
          parse={(input) => createPartyRequestSchema.safeParse(input)}
          mutation={create}
          submitLabel="Create party"
          onCancel={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}
