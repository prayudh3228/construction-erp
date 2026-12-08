import {
  ALERT_DAYS_MAX,
  ALERT_DAYS_MIN,
  DEFAULT_DUE_SOON_DAYS,
  DEFAULT_STALE_DAYS,
  DELAY_REASON_MAX,
  type ScheduleSettingsView,
  scheduleSettingsSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { scheduleClient, scheduleKeys } from '@/data/schedule';
import { ErrorList, SaveBar } from './shared';

export function ScheduleSettingsTab({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: scheduleKeys.settings,
    queryFn: () => scheduleClient().getSettings(),
  });
  if (query.isPending) return <LoadingState label="Loading schedule settings…" />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the schedule settings"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <ScheduleSettingsForm settings={query.data} canEdit={canEdit} />;
}

const whole = (text: string): number => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

function ScheduleSettingsForm({
  settings,
  canEdit,
}: {
  settings: ScheduleSettingsView;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<string[]>(() => [...settings.delayReasons]);
  const [dueSoon, setDueSoon] = useState(String(settings.dueSoonDays));
  const [stale, setStale] = useState(String(settings.staleDays));
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof scheduleClient>['saveSettings']>[0]) =>
      scheduleClient().saveSettings(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(scheduleKeys.settings, saved);
      setReasons([...saved.delayReasons]);
      setDueSoon(String(saved.dueSoonDays));
      setStale(String(saved.staleDays));
      setSubmitted(false);
      toast.success('Schedule settings saved.');
    },
  });

  const parsed = scheduleSettingsSchema.safeParse({
    delayReasons: reasons,
    dueSoonDays: whole(dueSoon),
    staleDays: whole(stale),
  });
  const issues = parsed.success ? [] : parsed.error.issues;
  const issue = (key: string) => issues.find((i) => i.path[0] === key && i.path.length === 1);
  const dayError = (key: string, text: string) =>
    Number.isNaN(whole(text)) ? 'Use a whole number of days.' : issue(key)?.message;
  const rowError = (index: number) =>
    issues.find((i) => i.path[0] === 'delayReasons' && i.path[1] === index)?.message;
  const listError = issue('delayReasons')?.message;

  const change = (next: string[]) => {
    save.reset();
    setReasons(next);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    save.mutate(parsed.data);
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Schedule settings"
      className="max-w-2xl space-y-6"
    >
      <p className="text-sm text-muted-foreground">
        The reasons people choose when a task will finish after its planned date, and when schedule
        alerts appear. Starting values; verify with the company before go-live.
      </p>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Delay reasons</legend>
        <ul className="space-y-3">
          {reasons.map((name, index) => (
            <li key={index} className="flex items-start gap-2">
              <FormField
                label={`Delay reason ${index + 1}`}
                error={submitted ? rowError(index) : undefined}
                className="flex-1"
              >
                <Input
                  value={name}
                  maxLength={DELAY_REASON_MAX + 20}
                  disabled={!canEdit}
                  onChange={(e) =>
                    change(reasons.map((r, i) => (i === index ? e.target.value : r)))
                  }
                />
              </FormField>
              {canEdit && (
                <Button
                  variant="outline"
                  className="mt-6"
                  aria-label={`Remove delay reason ${index + 1}`}
                  onClick={() => change(reasons.filter((_, i) => i !== index))}
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
        {submitted && listError && <p className="text-sm text-danger">{listError}</p>}
        {canEdit && (
          <Button variant="outline" onClick={() => change([...reasons, ''])}>
            <Plus aria-hidden />
            Add delay reason
          </Button>
        )}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Milestone due soon (days)"
          error={submitted ? dayError('dueSoonDays', dueSoon) : undefined}
          hint={`From ${ALERT_DAYS_MIN} to ${ALERT_DAYS_MAX}. The usual value is ${DEFAULT_DUE_SOON_DAYS}.`}
        >
          <Input
            inputMode="numeric"
            value={dueSoon}
            disabled={!canEdit}
            onChange={(e) => {
              save.reset();
              setDueSoon(e.target.value);
            }}
          />
        </FormField>
        <FormField
          label="No update after (days)"
          error={submitted ? dayError('staleDays', stale) : undefined}
          hint={`From ${ALERT_DAYS_MIN} to ${ALERT_DAYS_MAX}. The usual value is ${DEFAULT_STALE_DAYS}.`}
        >
          <Input
            inputMode="numeric"
            value={stale}
            disabled={!canEdit}
            onChange={(e) => {
              save.reset();
              setStale(e.target.value);
            }}
          />
        </FormField>
      </div>
      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save schedule settings" />
    </form>
  );
}
