import {
  INDIAN_STATES,
  INTAKE_SOURCES,
  INTAKE_SOURCE_LABELS,
  INTAKE_ERROR_CODES,
  type IntakeDetail,
  type IntakeSource,
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS,
  type ProjectType,
  rupees,
  toIsoDateInIndia,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { type ZodSafeParseResult } from 'zod';
import { isApiError } from '@/api/client';
import { useSession } from '@/app/auth';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { OptionPicker } from '@/components/ui/option-picker';
import { documentKeys, intakesClient } from '@/data/documents';
import { StaleNotice, Textarea } from '../projects/common';
import { ErrorList, issueMap } from '../settings/shared';
import { isStaleIntake, paiseToRupeeText } from './common';

export interface IntakeFormValues {
  title: string;
  type: ProjectType;
  source: IntakeSource;
  receivedOn: string;
  dueOn: string;
  city: string;
  stateCode: string;
  siteAddress: string;
  clientPartyId: string;
  clientName: string;
  contactPerson: string;
  contactPhone: string;
  /** Rupees as typed. */
  estimatedValue: string;
  estimatedStart: string;
  estimatedCompletion: string;
  scope: string;
}

export const emptyIntakeValues = (): IntakeFormValues => ({
  title: '',
  type: 'contract',
  source: 'tender',
  receivedOn: toIsoDateInIndia(new Date()),
  dueOn: '',
  city: '',
  stateCode: '',
  siteAddress: '',
  clientPartyId: '',
  clientName: '',
  contactPerson: '',
  contactPhone: '',
  estimatedValue: '',
  estimatedStart: '',
  estimatedCompletion: '',
  scope: '',
});

export const valuesOfIntake = (i: IntakeDetail): IntakeFormValues => ({
  title: i.title,
  type: i.type,
  source: i.source,
  receivedOn: i.receivedOn,
  dueOn: i.dueOn ?? '',
  city: i.city,
  stateCode: i.stateCode ?? '',
  siteAddress: i.siteAddress ?? '',
  clientPartyId: i.clientPartyId ?? '',
  clientName: i.clientName ?? '',
  contactPerson: i.contactPerson ?? '',
  contactPhone: i.contactPhone ?? '',
  estimatedValue: paiseToRupeeText(i.estimatedValue),
  estimatedStart: i.estimatedStart ?? '',
  estimatedCompletion: i.estimatedCompletion ?? '',
  scope: i.scope ?? '',
});

const orNull = (s: string) => (s.trim() === '' ? null : s);

const VALUE_HELP = 'Enter the amount in rupees, for example 1850000 or 1850000.50.';

/** Typed rupees to a paise string; an empty box is no value; bad text is a message. */
export function valueToPaise(text: string): { paise: string | null; problem?: string } {
  const clean = text.replace(/[,\s]/g, '');
  if (clean === '') return { paise: null };
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return { paise: null, problem: VALUE_HELP };
  return { paise: rupees(clean).toString() };
}

/** The fields as the request schemas expect them (the amount is converted to paise). */
export function fieldsInputOf(v: IntakeFormValues) {
  return {
    title: v.title,
    type: v.type,
    source: v.source,
    receivedOn: v.receivedOn,
    dueOn: orNull(v.dueOn),
    city: v.city,
    stateCode: orNull(v.stateCode),
    siteAddress: v.siteAddress,
    clientPartyId: orNull(v.clientPartyId),
    clientName: v.clientName,
    contactPerson: v.contactPerson,
    contactPhone: v.contactPhone,
    estimatedValue: valueToPaise(v.estimatedValue).paise,
    estimatedStart: orNull(v.estimatedStart),
    estimatedCompletion: orNull(v.estimatedCompletion),
    scope: v.scope,
  };
}

function formErrors(v: IntakeFormValues, schemaErrors: Record<string, string>) {
  const errors = { ...schemaErrors };
  if (v.receivedOn === '') errors.receivedOn = 'Enter the day it was received.';
  const value = valueToPaise(v.estimatedValue);
  if (value.problem) errors.estimatedValue = value.problem;
  return errors;
}

function ClientPicker({
  value,
  onChange,
  error,
  currentClient,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
  currentClient: { id: string; name: string } | null;
}) {
  const session = useSession();
  const allowed = session?.can('documents', 'create') ?? false;
  const options = useQuery({
    queryKey: documentKeys.intakeClients,
    queryFn: () => intakesClient().clientOptions(),
    enabled: allowed,
  });
  if (!allowed) return null;
  const list = (options.data ?? []).map((o) => ({
    value: o.id,
    label: o.tallyName,
    description: [o.legalName !== o.tallyName ? o.legalName : null, o.city, o.gstin]
      .filter(Boolean)
      .join(' · '),
    keywords: [o.legalName, o.city, o.gstin],
  }));
  if (currentClient && !list.some((o) => o.value === currentClient.id)) {
    list.unshift({
      value: currentClient.id,
      label: currentClient.name,
      description: 'Switched off or not a debtor now',
      keywords: [],
    });
  }
  return (
    <FormField
      label="Client (party master)"
      error={
        error ?? (options.isError ? 'Could not load the parties. Try again later.' : undefined)
      }
      hint="Choose from the party master. Only active debtors are listed."
    >
      <OptionPicker
        options={list}
        value={value || null}
        onChange={(v) => onChange(v ?? '')}
        loading={options.isPending}
        placeholder="Not chosen"
        searchPlaceholder="Search by name, city or GSTIN…"
        emptyText="No debtor party matches that search."
        clearLabel="No party from the master"
      />
    </FormField>
  );
}

function IntakeFields({
  values,
  onChange,
  errors,
  currentClient,
}: {
  values: IntakeFormValues;
  onChange: (patch: Partial<IntakeFormValues>) => void;
  errors: Record<string, string | undefined>;
  currentClient: { id: string; name: string } | null;
}) {
  const bind = (f: keyof IntakeFormValues) => ({
    value: values[f],
    onChange: (e: { target: { value: string } }) => onChange({ [f]: e.target.value }),
  });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField label="Title" required error={errors.title} className="sm:col-span-2">
        <Input {...bind('title')} />
      </FormField>
      <FormField label="Type" required error={errors.type}>
        <NativeSelect {...bind('type')}>
          {PROJECT_TYPES.map((t) => (
            <option key={t} value={t}>
              {PROJECT_TYPE_LABELS[t]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Source" required error={errors.source}>
        <NativeSelect {...bind('source')}>
          {INTAKE_SOURCES.map((s) => (
            <option key={s} value={s}>
              {INTAKE_SOURCE_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Received on" required error={errors.receivedOn}>
        <Input type="date" {...bind('receivedOn')} />
      </FormField>
      <FormField
        label="Due on"
        error={errors.dueOn}
        hint="Tender submission or reply date, if there is one."
      >
        <Input type="date" {...bind('dueOn')} />
      </FormField>
      <FormField label="City" required error={errors.city}>
        <Input {...bind('city')} />
      </FormField>
      <FormField label="State" error={errors.stateCode}>
        <NativeSelect {...bind('stateCode')}>
          <option value="">Not set</option>
          {INDIAN_STATES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Site address" error={errors.siteAddress} className="sm:col-span-2">
        <Input {...bind('siteAddress')} />
      </FormField>
      <ClientPicker
        value={values.clientPartyId}
        onChange={(v) => onChange({ clientPartyId: v })}
        error={errors.clientPartyId}
        currentClient={currentClient}
      />
      <FormField
        label="Client name"
        error={errors.clientName}
        hint="Only for a client who is not in the party master."
      >
        <Input {...bind('clientName')} />
      </FormField>
      <FormField label="Contact person" error={errors.contactPerson}>
        <Input {...bind('contactPerson')} />
      </FormField>
      <FormField label="Contact phone" error={errors.contactPhone}>
        <Input inputMode="tel" {...bind('contactPhone')} />
      </FormField>
      <FormField
        label="Estimated value (rupees)"
        error={errors.estimatedValue}
        hint="As the client or the tender states it."
      >
        <Input inputMode="decimal" {...bind('estimatedValue')} />
      </FormField>
      <div className="hidden sm:block" aria-hidden />
      <FormField label="Estimated start" error={errors.estimatedStart}>
        <Input type="date" {...bind('estimatedStart')} />
      </FormField>
      <FormField label="Estimated completion" error={errors.estimatedCompletion}>
        <Input type="date" {...bind('estimatedCompletion')} />
      </FormField>
      <FormField label="Scope of work" error={errors.scope} className="sm:col-span-2">
        <Textarea {...bind('scope')} />
      </FormField>
    </div>
  );
}

interface SaveMutation<T> {
  mutate: (data: T) => void;
  reset: () => void;
  isPending: boolean;
  error: unknown;
}

/** The intake form with its buttons and the server's answers. Creates (dialog) and edits. */
export function IntakeEditor<T>({
  ariaLabel,
  initial,
  parse,
  mutation,
  submitLabel,
  onCancel,
  inDialog = false,
  currentClient = null,
  onReload,
  reloading = false,
}: {
  ariaLabel: string;
  initial: IntakeFormValues;
  parse: (input: ReturnType<typeof fieldsInputOf>) => ZodSafeParseResult<T>;
  mutation: SaveMutation<T>;
  submitLabel: string;
  onCancel: () => void;
  inDialog?: boolean;
  currentClient?: { id: string; name: string } | null;
  onReload?: () => void;
  reloading?: boolean;
}) {
  const [values, setValues] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const stale = isStaleIntake(mutation.error);
  const parsed = parse(fieldsInputOf(values));
  const problems = formErrors(values, parsed.success ? {} : issueMap(parsed.error.issues));
  const clientRefused =
    isApiError(mutation.error) && mutation.error.code === INTAKE_ERROR_CODES.clientNotUsable;
  const errors = {
    ...problems,
    ...(clientRefused && isApiError(mutation.error)
      ? { clientPartyId: mutation.error.message }
      : {}),
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success || Object.keys(problems).length > 0) return;
    mutation.mutate(parsed.data);
  };

  const buttons = (
    <>
      <Button variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" loading={mutation.isPending}>
        {submitLabel}
      </Button>
    </>
  );

  return (
    <form
      noValidate
      onSubmit={submit}
      className={inDialog ? 'space-y-4' : 'max-w-3xl space-y-4'}
      aria-label={ariaLabel}
    >
      <IntakeFields
        values={values}
        errors={submitted ? errors : clientRefused ? errors : {}}
        currentClient={currentClient}
        onChange={(patch) => {
          if (!stale) mutation.reset();
          setValues((v) => ({ ...v, ...patch }));
        }}
      />
      {stale ? (
        <StaleNotice what="intake" onReload={() => onReload?.()} busy={reloading} />
      ) : clientRefused ? null : (
        <ErrorList error={mutation.error} />
      )}
      {inDialog ? (
        <DialogFooter>{buttons}</DialogFooter>
      ) : (
        <div className="flex flex-row-reverse justify-end gap-3">{buttons}</div>
      )}
    </form>
  );
}
