import {
  GST_RATES_MAX,
  OVER_BUDGET_RULES,
  OVER_BUDGET_RULE_HELP,
  OVER_BUDGET_RULE_LABELS,
  PO_DUE_SOON_MAX_DAYS,
  PO_SHORT_TEXT_MAX,
  PO_TERMS_MAX,
  type GstRateVersionView,
  type OverBudgetRule,
  type PurchaseSettingsView,
  formatRateBp,
  gstRateListProblems,
  toIsoDateInIndia,
  RFQ_GST_RULES,
  RFQ_GST_RULE_HELP,
  RFQ_GST_RULE_LABELS,
  RFQ_MIN_QUOTES_MAX,
  type RfqGstRule,
} from '@erp/shared';
import { type FormEvent, useState } from 'react';
import { IndianDate } from '@/components/format';
import { ErrorState, LoadingState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { usePurchaseSettings, useSavePurchaseSettings } from '@/data/indents';
import { useGstRates, useSaveGstRates } from '@/data/purchase-orders';
import { showInstant } from '../documents/common';
import { percentToBp, poRuleHelp } from '../purchase-orders/common';
import { ConfirmDialog, Textarea } from '../projects/common';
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
  return (
    <div className="space-y-10">
      <PurchaseSettingsForm settings={query.data} canEdit={canEdit} />
      <PurchaseOrderSettingsForm settings={query.data} canEdit={canEdit} />
      <GstRatesSection canEdit={canEdit} />
    </div>
  );
}

function RuleChoices({
  name,
  legend,
  value,
  help,
  onChange,
}: {
  name: string;
  legend: string;
  value: OverBudgetRule;
  help: (rule: OverBudgetRule) => string;
  onChange: (rule: OverBudgetRule) => void;
}) {
  return (
    <>
      <legend className="text-sm font-medium">{legend}</legend>
      {OVER_BUDGET_RULES.map((rule) => (
        <label
          key={rule}
          className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary"
        >
          <input
            type="radio"
            name={name}
            value={rule}
            checked={value === rule}
            className="mt-1"
            onChange={() => onChange(rule)}
          />
          <span>
            <span className="block text-sm font-medium">{OVER_BUDGET_RULE_LABELS[rule]}</span>
            <span className="block text-sm text-muted-foreground">{help(rule)}</span>
          </span>
        </label>
      ))}
    </>
  );
}

function ChangedLine({ settings }: { settings: PurchaseSettingsView }) {
  return (
    <p className="text-sm text-muted-foreground">
      {settings.updatedAt
        ? `Last changed by ${settings.updatedByName ?? 'unknown'} on ${showInstant(settings.updatedAt)}.`
        : 'Not changed yet; the starting rule is in use.'}
    </p>
  );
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
        <RuleChoices
          name="indentOverBudget"
          legend="When an indent is over budget"
          value={rule}
          help={(r) => OVER_BUDGET_RULE_HELP[r]}
          onChange={(r) => {
            save.reset();
            setRule(r);
          }}
        />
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
      <ChangedLine settings={settings} />
      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save purchase settings" />
    </form>
  );
}

/** Purchase orders: the over-budget rule, the "due soon" window and the standard terms. */
function PurchaseOrderSettingsForm({
  settings,
  canEdit,
}: {
  settings: PurchaseSettingsView;
  canEdit: boolean;
}) {
  const [rule, setRule] = useState<OverBudgetRule>(settings.poOverBudget);
  const [dueSoon, setDueSoon] = useState(String(settings.poDueSoonDays));
  const [terms, setTerms] = useState(settings.poTerms);
  const [tried, setTried] = useState(false);
  const save = useSavePurchaseSettings();

  const days = dueSoon.trim() === '' || !/^\d+$/.test(dueSoon.trim()) ? null : Number(dueSoon);
  const problems = {
    dueSoon:
      days === null || days > PO_DUE_SOON_MAX_DAYS
        ? `Use whole days, from 0 to ${PO_DUE_SOON_MAX_DAYS}.`
        : undefined,
    terms: terms.length > PO_TERMS_MAX ? `Use at most ${PO_TERMS_MAX} characters.` : undefined,
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problems.dueSoon || problems.terms || days === null) return;
    save.mutate(
      { poOverBudget: rule, poDueSoonDays: days, poTerms: terms.trim() },
      { onSuccess: () => toast.success('Purchase order settings saved.') },
    );
  };
  const touched = () => save.reset();

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Purchase order settings"
      className="max-w-2xl space-y-6"
    >
      <h2 className="text-base font-semibold">Purchase orders</h2>
      <p className="text-sm text-muted-foreground">
        What happens when a purchase order is over budget, when an approved or sent order counts as
        due soon, and the terms printed on every new order.
      </p>
      <fieldset className="space-y-3" disabled={!canEdit}>
        <RuleChoices
          name="poOverBudget"
          legend="When a purchase order is over budget"
          value={rule}
          help={poRuleHelp}
          onChange={(r) => {
            touched();
            setRule(r);
          }}
        />
      </fieldset>
      <fieldset className="space-y-4" disabled={!canEdit}>
        <FormField
          label="Due soon (days before delivery)"
          hint={`An approved or sent order shows "Due soon" this many days before its expected delivery. 0 to ${PO_DUE_SOON_MAX_DAYS}.`}
          error={tried ? problems.dueSoon : undefined}
          className="max-w-xs"
        >
          <Input
            value={dueSoon}
            inputMode="numeric"
            onChange={(e) => {
              touched();
              setDueSoon(e.target.value);
            }}
          />
        </FormField>
        <FormField
          label="Standard purchase order terms"
          hint={`Copied onto each new order; one term per line. Up to ${PO_TERMS_MAX} characters.`}
          error={tried ? problems.terms : undefined}
        >
          <Textarea
            className="min-h-40"
            value={terms}
            onChange={(e) => {
              touched();
              setTerms(e.target.value);
            }}
          />
        </FormField>
      </fieldset>
      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save purchase order settings" />
    </form>
  );
}

/** "0, 5, 18, 40" -> basis points; null when something in the text is not a percentage. */
export function parseRateList(text: string): number[] | null {
  const parts = text.split(/[,\s]+/).filter((p) => p !== '');
  const out: number[] = [];
  for (const p of parts) {
    const bp = percentToBp(p);
    if (bp === null) return null;
    out.push(bp);
  }
  return out;
}

/** The dated lists of GST rates a purchase order line may carry. */
function GstRatesSection({ canEdit }: { canEdit: boolean }) {
  const query = useGstRates();
  const [removing, setRemoving] = useState<GstRateVersionView | null>(null);
  const { add, remove } = useSaveGstRates();
  return (
    <section aria-labelledby="gst-rates-heading" className="max-w-2xl space-y-4">
      <h2 id="gst-rates-heading" className="text-base font-semibold">
        GST rates
      </h2>
      <p className="text-sm text-muted-foreground">
        The rates a purchase order line may use. Each list starts on a date; the list in force on
        the order date applies. Demo default list: verify with the company&apos;s CA before go-live.
      </p>
      {query.isPending ? (
        <LoadingState label="Loading GST rates…" rows={2} />
      ) : query.isError ? (
        <ErrorState
          title="Could not load the GST rates"
          description="Check your connection and try again."
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <ul aria-label="GST rate lists" className="space-y-2">
          {query.data.map((v) => (
            <li
              key={v.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border p-3 text-sm"
            >
              <div className="space-y-1">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  From <IndianDate value={v.effectiveFrom} />
                  {v.current && <Badge tone="success">In force</Badge>}
                  {v.future && <Badge tone="info">Starts later</Badge>}
                </p>
                <p className="tabular">{v.ratesBp.map(formatRateBp).join(', ')}</p>
                {v.note && <p className="text-muted-foreground">{v.note}</p>}
              </div>
              {canEdit && v.future && (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Delete the list from ${v.effectiveFrom.split('-').reverse().join('-')}`}
                  onClick={() => {
                    remove.reset();
                    setRemoving(v);
                  }}
                >
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {remove.error && !removing ? <ErrorList error={remove.error} /> : null}
      {canEdit && <AddGstRatesForm add={add} />}
      {removing && (
        <ConfirmDialog
          title="Delete this list of GST rates?"
          description="It has not started yet, so no order uses it."
          confirmLabel="Delete list"
          danger
          onClose={() => setRemoving(null)}
          run={async () => {
            await remove.mutateAsync(removing.id);
            toast.success('List deleted.');
            setRemoving(null);
          }}
        />
      )}
    </section>
  );
}

function AddGstRatesForm({ add }: { add: ReturnType<typeof useSaveGstRates>['add'] }) {
  const today = toIsoDateInIndia(new Date());
  const [date, setDate] = useState(today);
  const [rates, setRates] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  const list = parseRateList(rates);
  const listProblems =
    list === null
      ? ['Type the rates as percentages with at most two decimals, like 0, 5, 18, 40.']
      : gstRateListProblems(list);
  const problems = {
    date:
      date === ''
        ? 'Choose the date the list starts.'
        : date < today
          ? 'The list must start today or later.'
          : undefined,
    rates: listProblems.length > 0 ? listProblems.join(' ') : undefined,
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problems.date || problems.rates || list === null) return;
    add.mutate(
      { effectiveFrom: date, ratesBp: list, ...(note.trim() ? { note: note.trim() } : {}) },
      {
        onSuccess: () => {
          toast.success('GST rate list added.');
          setRates('');
          setNote('');
          setTried(false);
        },
      },
    );
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-label="Add a dated list"
      className="space-y-4 rounded-md border border-border p-4"
    >
      <h3 className="text-sm font-semibold">Add a dated list</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Starts on" required error={tried ? problems.date : undefined}>
          <Input
            type="date"
            value={date}
            min={today}
            onChange={(e) => {
              add.reset();
              setDate(e.target.value);
            }}
          />
        </FormField>
        <FormField
          label="Rates (%)"
          required
          hint={`Separated by commas, like 0, 5, 18, 40. Up to ${GST_RATES_MAX} rates.`}
          error={tried ? problems.rates : undefined}
        >
          <Input
            value={rates}
            onChange={(e) => {
              add.reset();
              setRates(e.target.value);
            }}
          />
        </FormField>
      </div>
      <FormField label="Note" hint="Optional: why the rates change.">
        <Input
          value={note}
          maxLength={PO_SHORT_TEXT_MAX}
          onChange={(e) => {
            add.reset();
            setNote(e.target.value);
          }}
        />
      </FormField>
      {list !== null && list.length > 0 && !problems.rates && (
        <p className="text-sm text-muted-foreground">
          This list: {list.map(formatRateBp).join(', ')}
        </p>
      )}
      <ErrorList error={add.error} />
      <Button type="submit" loading={add.isPending}>
        Add list
      </Button>
    </form>
  );
}
