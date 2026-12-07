import {
  INDIAN_STATES,
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS,
  type ProjectDetail,
  type ProjectType,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/app/auth';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { OptionPicker } from '@/components/ui/option-picker';
import { partiesClient, partyKeys } from '@/data/parties';
import { Textarea } from './common';

export interface ProjectFormValues {
  code: string;
  name: string;
  type: ProjectType;
  city: string;
  stateCode: string;
  clientName: string;
  /** The client chosen from the party master ('' for none). */
  clientPartyId: string;
  siteAddress: string;
  estimatedStart: string;
  estimatedCompletion: string;
  description: string;
}

export const emptyProjectValues: ProjectFormValues = {
  code: '',
  name: '',
  type: 'contract',
  city: '',
  stateCode: '',
  clientName: '',
  clientPartyId: '',
  siteAddress: '',
  estimatedStart: '',
  estimatedCompletion: '',
  description: '',
};

export const valuesOfProject = (p: ProjectDetail): ProjectFormValues => ({
  code: p.code,
  name: p.name,
  type: p.type,
  city: p.city,
  stateCode: p.stateCode ?? '',
  clientName: p.clientName ?? '',
  clientPartyId: p.clientPartyId ?? '',
  siteAddress: p.siteAddress ?? '',
  estimatedStart: p.estimatedStart ?? '',
  estimatedCompletion: p.estimatedCompletion ?? '',
  description: p.description ?? '',
});

const orNull = (s: string) => (s.trim() === '' ? null : s);

/** The fields shared by "create" and "update", as the request schemas expect them. */
export const fieldsInputOf = (v: ProjectFormValues) => ({
  name: v.name,
  city: v.city,
  stateCode: orNull(v.stateCode),
  clientName: v.clientName,
  clientPartyId: orNull(v.clientPartyId),
  siteAddress: v.siteAddress,
  description: v.description,
  estimatedStart: orNull(v.estimatedStart),
  estimatedCompletion: orNull(v.estimatedCompletion),
});

export function ProjectFields({
  values,
  onChange,
  errors,
  mode,
  typeLocked = false,
  disabled = false,
  currentClient,
}: {
  values: ProjectFormValues;
  onChange: (field: keyof ProjectFormValues, value: string) => void;
  errors: Record<string, string | undefined>;
  mode: 'create' | 'edit';
  typeLocked?: boolean;
  disabled?: boolean;
  /** The party already chosen, kept in the list even if it has since been switched off. */
  currentClient?: { id: string; name: string } | null;
}) {
  const bind = (f: keyof ProjectFormValues) => ({
    value: values[f],
    disabled,
    onChange: (e: { target: { value: string } }) => onChange(f, e.target.value),
  });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField
        label="Project code"
        required={mode === 'create'}
        error={errors.code}
        hint={
          mode === 'create'
            ? 'Used in document numbers. It cannot be changed later.'
            : 'The code cannot be changed, because issued document numbers carry it.'
        }
      >
        <Input
          {...bind('code')}
          disabled={disabled || mode === 'edit'}
          autoComplete="off"
          onChange={(e) => onChange('code', e.target.value.toUpperCase())}
        />
      </FormField>
      <FormField
        label="Type"
        required
        error={errors.type}
        {...(typeLocked ? { hint: 'The type can only change while the project is planned.' } : {})}
      >
        <NativeSelect {...bind('type')} disabled={disabled || typeLocked}>
          {PROJECT_TYPES.map((t) => (
            <option key={t} value={t}>
              {PROJECT_TYPE_LABELS[t]}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="Name" required error={errors.name} className="sm:col-span-2">
        <Input {...bind('name')} />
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
      <ClientPicker
        value={values.clientPartyId}
        onChange={(v) => onChange('clientPartyId', v ?? '')}
        error={errors.clientPartyId}
        disabled={disabled}
        currentClient={currentClient ?? null}
      />
      <FormField
        label="Client"
        error={errors.clientName}
        hint="Only for a client who is not in the party master yet."
      >
        <Input {...bind('clientName')} />
      </FormField>
      <FormField label="Site address" error={errors.siteAddress} className="sm:col-span-2">
        <Input {...bind('siteAddress')} />
      </FormField>
      <FormField label="Estimated start" error={errors.estimatedStart}>
        <Input type="date" {...bind('estimatedStart')} />
      </FormField>
      <FormField label="Estimated completion" error={errors.estimatedCompletion}>
        <Input type="date" {...bind('estimatedCompletion')} />
      </FormField>
      <FormField label="Description" error={errors.description} className="sm:col-span-2">
        <Textarea {...bind('description')} />
      </FormField>
    </div>
  );
}

/** The client from the party master: active debtors, searchable. Needs projects:edit. */
function ClientPicker({
  value,
  onChange,
  error,
  disabled,
  currentClient,
}: {
  value: string;
  onChange: (value: string | null) => void;
  error: string | undefined;
  disabled: boolean;
  currentClient: { id: string; name: string } | null;
}) {
  const session = useSession();
  const allowed = session?.can('projects', 'edit') ?? false;
  const options = useQuery({
    queryKey: partyKeys.clientOptions,
    queryFn: () => partiesClient().clientOptions(),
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
        onChange={onChange}
        loading={options.isPending}
        disabled={disabled}
        placeholder="Not chosen"
        searchPlaceholder="Search by name, city or GSTIN…"
        emptyText="No debtor party matches that search."
        clearLabel="No party from the master"
      />
    </FormField>
  );
}
