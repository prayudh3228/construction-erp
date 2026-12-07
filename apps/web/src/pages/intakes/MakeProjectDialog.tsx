import {
  PROJECT_CODE_MAX,
  PROJECT_ERROR_CODES,
  type IntakeDetail,
  convertIntakeRequestSchema,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { isApiError } from '@/api/client';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { documentKeys, intakesClient, invalidateIntakes } from '@/data/documents';
import { StaleNotice } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';
import { isStaleIntake } from './common';

/** Turns an approved intake into a planned project (the code is fixed for good). */
export function MakeProjectDialog({
  intake,
  onClose,
  onReload,
  reloading,
}: {
  intake: IntakeDetail;
  onClose: () => void;
  onReload: () => void;
  reloading: boolean;
}) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState(intake.title);
  const [submitted, setSubmitted] = useState(false);

  const parsed = convertIntakeRequestSchema.safeParse({
    code,
    name,
    expectedUpdatedAt: intake.updatedAt,
  });
  const problems = parsed.success ? {} : issueMap(parsed.error.issues);

  const make = useMutation({
    mutationFn: (input: NonNullable<typeof parsed.data>) =>
      intakesClient().convert(intake.id, input),
    onSuccess: async (saved) => {
      queryClient.setQueryData(documentKeys.intake(intake.id), saved);
      await Promise.all([
        invalidateIntakes(queryClient),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ]);
      toast.success(`Project ${saved.projectCode ?? ''} created from intake ${intake.number}.`);
      onClose();
    },
  });

  const taken = isApiError(make.error) && make.error.code === PROJECT_ERROR_CODES.codeTaken;
  const stale = isStaleIntake(make.error);
  const codeError =
    (submitted ? problems.code : undefined) ??
    (taken && isApiError(make.error) ? make.error.message : undefined);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    make.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>Make project</DialogTitle>
        <DialogDescription>
          Creates a planned project from intake {intake.number}. The papers move to the
          project&apos;s folders.
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label="Make project">
          <FormField
            label="Project code"
            required
            error={codeError}
            hint={`2 to ${PROJECT_CODE_MAX} capital letters, digits or hyphens, starting with a letter or digit. Used in document numbers; it cannot be changed later.`}
          >
            <Input
              value={code}
              autoComplete="off"
              onChange={(e) => {
                make.reset();
                setCode(e.target.value.toUpperCase());
              }}
            />
          </FormField>
          <FormField
            label="Project name"
            error={submitted ? problems.name : undefined}
            hint="Leave as it is to use the intake title."
          >
            <Input
              value={name}
              onChange={(e) => {
                make.reset();
                setName(e.target.value);
              }}
            />
          </FormField>
          {stale ? (
            <StaleNotice what="intake" onReload={onReload} busy={reloading} />
          ) : taken ? null : (
            <ErrorList error={make.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={make.isPending}>
              Make project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
