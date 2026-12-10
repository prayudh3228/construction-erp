import {
  OVER_BUDGET_RULES,
  OVER_BUDGET_RULE_HELP,
  OVER_BUDGET_RULE_LABELS,
  type OverBudgetRule,
  type PurchaseSettingsView,
  RFQ_GST_RULES,
  RFQ_GST_RULE_HELP,
  RFQ_GST_RULE_LABELS,
  RFQ_MIN_QUOTES_MAX,
  type RfqGstRule,
} from '@erp/shared';
import { type FormEvent, useState } from 'react';
import { ErrorState, LoadingState } from '@/components/states';
import { Input } from '@/components/ui/input';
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
  const [gstRule, setGstRule] = useState<RfqGstRule>(settings.rfqGstInLandedCost);
  const [minQuotes, setMinQuotes] = useState(String(settings.rfqMinQuotes));
  const [minError, setMinError] = useState<string | null>(null);
  const save = useSavePurchaseSettings();

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(minQuotes);
    if (!/^\d+$/.test(minQuotes) || n < 1 || n > RFQ_MIN_QUOTES_MAX) {
      setMinError(`Enter a whole number from 1 to ${RFQ_MIN_QUOTES_MAX}.`);
      return;
    }
    setMinError(null);
    save.mutate(
      { indentOverBudget: rule, rfqGstInLandedCost: gstRule, rfqMinQuotes: n },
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
        How indents are checked against the budget and how quotes are compared. When an indent asks
        for more than its project budget allows, or for a cost code with no budget, whoever submits
        it always gives a reason.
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
      <fieldset className="space-y-3" disabled={!canEdit}>
        <legend className="text-sm font-medium">GST in the landed cost of quotes</legend>
        <p className="text-sm text-muted-foreground">
          Whether the comparative statement ranks quotes with or without GST. Verify with the
          company's CA before go-live.
        </p>
        {RFQ_GST_RULES.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary"
          >
            <input
              type="radio"
              name="rfqGstInLandedCost"
              value={value}
              checked={gstRule === value}
              className="mt-1"
              onChange={() => {
                save.reset();
                setGstRule(value);
              }}
            />
            <span>
              <span className="block text-sm font-medium">{RFQ_GST_RULE_LABELS[value]}</span>
              <span className="block text-sm text-muted-foreground">
                {RFQ_GST_RULE_HELP[value]}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="space-y-1">
        <label htmlFor="rfq-min-quotes" className="text-sm font-medium">
          Minimum valid quotes before an award
        </label>
        <p id="rfq-min-quotes-help" className="text-sm text-muted-foreground">
          With fewer valid quotes, whoever awards must write a note saying why.
        </p>
        <Input
          id="rfq-min-quotes"
          inputMode="numeric"
          className="w-24"
          disabled={!canEdit}
          value={minQuotes}
          aria-invalid={minError ? true : undefined}
          aria-describedby={
            minError ? 'rfq-min-quotes-help rfq-min-quotes-error' : 'rfq-min-quotes-help'
          }
          onChange={(e) => {
            save.reset();
            setMinQuotes(e.target.value.trim());
          }}
        />
        {minError && (
          <p id="rfq-min-quotes-error" className="text-sm text-destructive">
            {minError}
          </p>
        )}
      </div>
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
