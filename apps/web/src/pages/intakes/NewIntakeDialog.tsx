import { type CreateIntakeRequest, createIntakeRequestSchema } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { toast } from '@/components/ui/toaster';
import { intakesClient, invalidateIntakes } from '@/data/documents';
import { IntakeEditor, emptyIntakeValues } from './IntakeForm';

export function NewIntakeDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: (input: CreateIntakeRequest) => intakesClient().create(input),
    onSuccess: async (intake) => {
      await invalidateIntakes(queryClient);
      toast.success(`Intake ${intake.number} recorded.`);
      onClose();
      void navigate({ to: '/intakes/$intakeId', params: { intakeId: intake.id } });
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogTitle>New intake</DialogTitle>
        <DialogDescription>
          Write down the enquiry or tender. Papers are attached on the next page.
        </DialogDescription>
        <IntakeEditor
          ariaLabel="New intake"
          inDialog
          initial={emptyIntakeValues()}
          parse={(input) => createIntakeRequestSchema.safeParse(input)}
          mutation={create}
          submitLabel="Record intake"
          onCancel={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}
