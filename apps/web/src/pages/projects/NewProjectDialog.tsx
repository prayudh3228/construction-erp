import { PROJECT_ERROR_CODES, createProjectRequestSchema } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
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
import { toast } from '@/components/ui/toaster';
import { invalidateProjectData, projectMasterClient } from '@/data/project-master';
import { ErrorList, issueMap } from '../settings/shared';
import {
  ProjectFields,
  type ProjectFormValues,
  emptyProjectValues,
  fieldsInputOf,
} from './ProjectForm';

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [values, setValues] = useState<ProjectFormValues>(emptyProjectValues);
  const [submitted, setSubmitted] = useState(false);

  const create = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof projectMasterClient>['create']>[0]) =>
      projectMasterClient().create(input),
    onSuccess: async (project) => {
      await invalidateProjectData(queryClient);
      toast.success(`Project ${project.code} created.`);
      onClose();
      void navigate({ to: '/projects/$projectId', params: { projectId: project.id } });
    },
  });

  const parsed = createProjectRequestSchema.safeParse({
    code: values.code,
    type: values.type,
    ...fieldsInputOf(values),
  });
  const errors: Record<string, string | undefined> = parsed.success
    ? {}
    : issueMap(parsed.error.issues);
  const serverError = create.error;
  const codeTaken = isApiError(serverError) && serverError.code === PROJECT_ERROR_CODES.codeTaken;
  if (isApiError(serverError) && codeTaken) errors.code = serverError.message;
  const shown = submitted ? errors : {};

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    create.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>
          The project starts as planned. Add blocks and cost codes after saving, then ask a Director
          to start it.
        </DialogDescription>
        <form noValidate onSubmit={submit} className="space-y-4" aria-label="New project">
          <ProjectFields
            mode="create"
            values={values}
            errors={shown}
            onChange={(f, v) => {
              create.reset();
              setValues((x) => ({ ...x, [f]: v }));
            }}
          />
          {!codeTaken && <ErrorList error={create.error} />}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
