import {
  DEFAULT_MAX_FILE_MB,
  type DocumentSettingsView,
  FILE_SIZE_MB_MIN,
  documentSettingsSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { documentKeys, documentsClient } from '@/data/documents';
import { ErrorList, SaveBar } from './shared';

export function DocumentsTab({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: documentKeys.settings,
    queryFn: () => documentsClient().getSettings(),
  });
  if (query.isPending) return <LoadingState label="Loading document settings…" />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the document settings"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <DocumentsForm settings={query.data} canEdit={canEdit} />;
}

function DocumentsForm({
  settings,
  canEdit,
}: {
  settings: DocumentSettingsView;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [folders, setFolders] = useState<string[]>(() => [...settings.defaultFolders]);
  const [maxMb, setMaxMb] = useState(String(settings.maxFileMb));
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof documentsClient>['saveSettings']>[0]) =>
      documentsClient().saveSettings(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(documentKeys.settings, saved);
      setFolders([...saved.defaultFolders]);
      setMaxMb(String(saved.maxFileMb));
      setSubmitted(false);
      toast.success('Document settings saved.');
    },
  });

  const ceiling = settings.serverMaxFileMb;
  const mbText = maxMb.trim();
  const mb = /^\d+$/.test(mbText) ? Number(mbText) : NaN;
  const parsed = documentSettingsSchema.safeParse({
    defaultFolders: folders,
    maxFileMb: mb,
  });
  let sizeError: string | undefined;
  if (Number.isNaN(mb)) sizeError = 'Use a whole number of MB.';
  else if (mb > ceiling) sizeError = `The server accepts at most ${ceiling} MB.`;
  else if (!parsed.success)
    sizeError = parsed.error.issues.find((i) => i.path[0] === 'maxFileMb')?.message;
  const folderIssues = parsed.success
    ? []
    : parsed.error.issues.filter((i) => i.path[0] === 'defaultFolders');
  const rowError = (index: number) => folderIssues.find((i) => i.path[1] === index)?.message;
  const listError = folderIssues.find((i) => i.path.length === 1)?.message;
  const valid = parsed.success && !sizeError;

  const change = (next: string[]) => {
    save.reset();
    setFolders(next);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success || !valid) return;
    save.mutate(parsed.data);
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Document settings"
      className="max-w-2xl space-y-6"
    >
      <p className="text-sm text-muted-foreground">
        The folders every new project starts with, and the largest file people may upload. A change
        applies to new projects and new uploads. These are starting values: verify with the company
        before go-live.
      </p>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Default folders for new projects</legend>
        {folders.length === 0 && (
          <p className="text-sm text-muted-foreground">No folders: new projects start empty.</p>
        )}
        <ul className="space-y-3">
          {folders.map((name, index) => (
            <li key={index} className="flex items-start gap-2">
              <FormField
                label={`Folder ${index + 1}`}
                error={submitted ? rowError(index) : undefined}
                className="flex-1"
              >
                <Input
                  value={name}
                  disabled={!canEdit}
                  onChange={(e) =>
                    change(folders.map((f, i) => (i === index ? e.target.value : f)))
                  }
                />
              </FormField>
              {canEdit && (
                <Button
                  variant="outline"
                  className="mt-6"
                  aria-label={`Remove folder ${index + 1}`}
                  onClick={() => change(folders.filter((_, i) => i !== index))}
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
        {submitted && listError && <p className="text-sm text-danger">{listError}</p>}
        {canEdit && (
          <Button variant="outline" onClick={() => change([...folders, ''])}>
            <Plus aria-hidden />
            Add folder
          </Button>
        )}
      </fieldset>
      <div className="max-w-xs">
        <FormField
          label="Largest file (MB)"
          error={submitted ? sizeError : undefined}
          hint={`From ${FILE_SIZE_MB_MIN} to ${ceiling}. The usual limit is ${DEFAULT_MAX_FILE_MB}.`}
        >
          <Input
            inputMode="numeric"
            value={maxMb}
            disabled={!canEdit}
            onChange={(e) => {
              save.reset();
              setMaxMb(e.target.value);
            }}
          />
        </FormField>
      </div>
      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save document settings" />
    </form>
  );
}
