import {
  OVER_BUDGET_RULES,
  OVER_BUDGET_RULE_HELP,
  OVER_BUDGET_RULE_LABELS,
  type OverBudgetRule,
  type PurchaseSettingsView,
} from '@erp/shared';
import { type FormEvent, useState } from 'react';
import { ErrorState, LoadingState } from '@/components/states';
import { toast } from '@/components/ui/toaster';
import { usePurchaseSettings, useSavePurchaseSettings } from '@/data/indents';
import { showInstant } from '../documents/common';
import { ErrorList, SaveBar } from './shared';

export function PurchaseSettingsTab({ canEdit }: { canEdit: boolean }) {
  const query = usePurchaseSettings();
  if (query.isPending) return <LoadingState label="Loading purchase settings…" />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the purchase settings"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <PurchaseSettingsForm settings={query.data} canEdit={canEdit} />;
}

function PurchaseSettingsForm({
  settings,
  canEdit,
}: {
  settings: PurchaseSettingsView;
  canEdit: boolean;
}) {
  const [rule, setRule] = useState<OverBudgetRule>(settings.indentOverBudget);
  const save = useSavePurchaseSettings();

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      { indentOverBudget: rule },
      { onSuccess: () => toast.success('Purchase settings saved.') },
    );
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Purchase settings"
      className="max-w-2xl space-y-6"
    >
      <p className="text-sm text-muted-foreground">
        What happens when an indent asks for more than its project budget allows, or for a cost code
        with no budget. Whoever submits it always gives a reason.
      </p>
      <fieldset className="space-y-3" disabled={!canEdit}>
        <legend className="text-sm font-medium">When an indent is over budget</legend>
        {OVER_BUDGET_RULES.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary"
          >
            <input
              type="radio"
              name="indentOverBudget"
              value={value}
              checked={rule === value}
              className="mt-1"
              onChange={() => {
                save.reset();
                setRule(value);
              }}
            />
            <span>
              <span className="block text-sm font-medium">{OVER_BUDGET_RULE_LABELS[value]}</span>
              <span className="block text-sm text-muted-foreground">
                {OVER_BUDGET_RULE_HELP[value]}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-muted-foreground">
        {settings.updatedAt
          ? `Last changed by ${settings.updatedByName ?? 'unknown'} on ${showInstant(settings.updatedAt)}.`
          : 'Not changed yet; the starting rule is in use.'}
      </p>
      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save purchase settings" />
    </form>
  );
}
