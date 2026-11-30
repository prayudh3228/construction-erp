import {
  SESSION_TIMEOUT_LIMITS,
  type SecuritySettings,
  type SessionTimeoutKey,
  sessionTimeoutsSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { ErrorState, LoadingState } from '@/components/states';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { settingsClient, settingsKeys } from '@/data/settings';
import { ErrorList, SaveBar, issueMap } from './shared';

const KEYS = Object.keys(SESSION_TIMEOUT_LIMITS) as SessionTimeoutKey[];

export function SecurityTab({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: settingsKeys.security,
    queryFn: () => settingsClient().getSecurity(),
  });
  if (query.isPending) return <LoadingState label="Loading sign-in settings…" />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the sign-in settings"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <SecurityForm settings={query.data} canEdit={canEdit} />;
}

function SecurityForm({ settings, canEdit }: { settings: SecuritySettings; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const initial = (s: SecuritySettings) =>
    Object.fromEntries(
      KEYS.map((k) => [k, s.saved[k] === null ? '' : String(s.saved[k])]),
    ) as Record<SessionTimeoutKey, string>;
  const [values, setValues] = useState(() => initial(settings));
  const [password, setPassword] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof settingsClient>['saveSecurity']>[0]) =>
      settingsClient().saveSecurity(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsKeys.security, saved);
      setValues(initial(saved));
      setPassword('');
      setSubmitted(false);
      toast.success('Sign-in settings saved.');
    },
  });

  // Empty means "use the server's default"; anything else must be a number inside the limits.
  const numbers = Object.fromEntries(
    KEYS.map((k) => {
      const text = values[k].trim();
      return [k, text === '' ? null : Number(text)];
    }),
  );
  const parsed = sessionTimeoutsSchema.safeParse(numbers);
  const errors: Record<string, string> = parsed.success ? {} : issueMap(parsed.error.issues);
  for (const k of KEYS) if (Number.isNaN(numbers[k])) errors[k] = 'Use a whole number.';
  const passwordError = submitted && !password ? 'Enter your password to confirm.' : undefined;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success || !password || Object.keys(errors).length > 0) return;
    save.mutate({ ...parsed.data, password });
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Sign-in settings"
      className="max-w-2xl space-y-6"
    >
      <p className="text-sm text-muted-foreground">
        How long people stay signed in. Leave a box empty to use the server&apos;s default. A change
        applies to new sign-ins.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {KEYS.map((k) => {
          const limit = SESSION_TIMEOUT_LIMITS[k];
          return (
            <FormField
              key={k}
              label={limit.label}
              error={submitted ? errors[k] : undefined}
              hint={`From ${limit.min} to ${limit.max}. Now in force: ${settings.effective[k]}.`}
            >
              <Input
                inputMode="numeric"
                value={values[k]}
                placeholder={String(settings.defaults[k])}
                disabled={!canEdit}
                onChange={(e) => {
                  save.reset();
                  setValues((v) => ({ ...v, [k]: e.target.value }));
                }}
              />
            </FormField>
          );
        })}
      </div>
      {canEdit && (
        <div className="max-w-sm">
          <FormField
            label="Your password"
            required
            error={passwordError}
            hint="Needed to change sign-in rules."
          >
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
        </div>
      )}
      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save sign-in settings" />
    </form>
  );
}
