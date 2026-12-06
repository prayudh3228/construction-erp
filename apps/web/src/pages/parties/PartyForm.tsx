import {
  CONSTITUTIONS,
  CONSTITUTION_LABELS,
  type Constitution,
  GST_REGISTRATIONS,
  GST_REGISTRATION_LABELS,
  type GstRegistration,
  INDIAN_STATES,
  type PartyDetail,
  type PartyGroup,
  type TdsCategory,
  isValidGstin,
  panConstitutionWarning,
  partyProblems,
} from '@erp/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Checkbox } from '@/components/ui/checkbox';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { partiesClient, partyKeys } from '@/data/parties';
import { Textarea } from '../projects/common';
import { DuplicateMatches, useDebounced } from './common';

export interface PartyFormValues {
  tallyName: string;
  legalName: string;
  groupId: string;
  isCreditor: boolean;
  isDebtor: boolean;
  constitution: Constitution;
  gstRegistration: GstRegistration;
  gstin: string;
  pan: string;
  stateCode: string;
  address: string;
  city: string;
  pinCode: string;
  contactPerson: string;
  phone: string;
  email: string;
  creditPeriodDays: string;
  tdsCategory: string;
  notes: string;
}

export const emptyPartyValues: PartyFormValues = {
  tallyName: '',
  legalName: '',
  groupId: '',
  isCreditor: false,
  isDebtor: false,
  constitution: 'company',
  gstRegistration: 'unregistered',
  gstin: '',
  pan: '',
  stateCode: '',
  address: '',
  city: '',
  pinCode: '',
  contactPerson: '',
  phone: '',
  email: '',
  creditPeriodDays: '',
  tdsCategory: '',
  notes: '',
};

export const valuesOfParty = (p: PartyDetail): PartyFormValues => ({
  tallyName: p.tallyName,
  legalName: p.legalName,
  groupId: p.groupId,
  isCreditor: p.isCreditor,
  isDebtor: p.isDebtor,
  constitution: p.constitution,
  gstRegistration: p.gstRegistration,
  gstin: p.gstin ?? '',
  pan: p.pan ?? '',
  stateCode: p.stateCode ?? '',
  address: p.address ?? '',
  city: p.city ?? '',
  pinCode: p.pinCode ?? '',
  contactPerson: p.contactPerson ?? '',
  phone: p.phone ?? '',
  email: p.email ?? '',
  creditPeriodDays: p.creditPeriodDays === null ? '' : String(p.creditPeriodDays),
  tdsCategory: p.tdsCategory ?? '',
  notes: p.notes ?? '',
});

const orNull = (s: string) => (s.trim() === '' ? null : s);

/** The form as the request schemas expect it (before the schemas tidy it up). */
export const fieldsInputOf = (v: PartyFormValues) => ({
  tallyName: v.tallyName,
  legalName: v.legalName,
  groupId: v.groupId,
  isCreditor: v.isCreditor,
  isDebtor: v.isDebtor,
  constitution: v.constitution,
  gstRegistration: v.gstRegistration,
  gstin: orNull(v.gstin),
  pan: orNull(v.pan),
  stateCode: orNull(v.stateCode),
  address: v.address,
  city: v.city,
  pinCode: orNull(v.pinCode),
  contactPerson: v.contactPerson,
  phone: v.phone,
  email: v.email,
  creditPeriodDays: v.creditPeriodDays.trim() === '' ? null : Number(v.creditPeriodDays),
  tdsCategory: orNull(v.tdsCategory),
  notes: v.notes,
});

/**
 * Zod's messages first, then the rules between fields (shared partyProblems), then the rule
 * between the group and the roles. One message per field.
 */
export function partyFormErrors(
  values: PartyFormValues,
  zodErrors: Record<string, string>,
  groups: readonly PartyGroup[],
): Record<string, string> {
  const out = { ...zodErrors };
  const input = fieldsInputOf(values);
  for (const p of partyProblems({
    isCreditor: input.isCreditor,
    isDebtor: input.isDebtor,
    gstRegistration: input.gstRegistration,
    gstin: input.gstin?.trim().toUpperCase() ?? null,
    pan: input.pan?.trim().toUpperCase() ?? null,
    stateCode: input.stateCode,
  })) {
    out[p.path] ??= p.message;
  }
  const group = groups.find((g) => g.id === values.groupId);
  if (group && !(group.nature === 'creditor' ? values.isCreditor : values.isDebtor)) {
    out.groupId ??= `The group ${group.name} is for ${group.nature}s. Tick ${group.nature} or choose another group.`;
  }
  return out;
}

/** Possible duplicates of what is typed, asked from the server once typing pauses. */
export function usePartyDuplicates(values: PartyFormValues, id?: string) {
  const typed = useDebounced({
    tallyName: values.tallyName.trim(),
    legalName: values.legalName.trim(),
    gstin: values.gstin.trim().toUpperCase(),
    pan: values.pan.trim().toUpperCase(),
    phone: values.phone.trim(),
    email: values.email.trim(),
  });
  const any = Object.values(typed).some((v) => v !== '');
  const query = useQuery({
    queryKey: [...partyKeys.all, 'check', id ?? null, typed] as const,
    queryFn: () =>
      partiesClient().check({
        ...(id ? { id } : {}),
        ...typed,
        gstin: typed.gstin || null,
        pan: typed.pan || null,
        phone: typed.phone || null,
        email: typed.email || null,
      }),
    enabled: any,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    retry: false,
  });
  return any ? (query.data ?? []) : [];
}

/** Everything the selects need. Switched-off choices stay available only when already chosen. */
export function usePartyChoices() {
  const groups = useQuery({
    queryKey: partyKeys.groups,
    queryFn: () => partiesClient().listGroups(),
  });
  const tds = useQuery({
    queryKey: partyKeys.tdsCategories,
    queryFn: () => partiesClient().listTdsCategories(),
  });
  return { groups, tds };
}

export function PartyFields({
  values,
  onChange,
  errors,
  groups,
  tdsCategories,
  disabled = false,
  duplicates = [],
}: {
  values: PartyFormValues;
  onChange: (patch: Partial<PartyFormValues>) => void;
  errors: Record<string, string | undefined>;
  groups: readonly PartyGroup[];
  tdsCategories: readonly TdsCategory[];
  disabled?: boolean;
  duplicates?: Parameters<typeof DuplicateMatches>[0]['matches'];
}) {
  const text = (f: keyof PartyFormValues) => ({
    value: values[f] as string,
    disabled,
    onChange: (e: { target: { value: string } }) => onChange({ [f]: e.target.value }),
  });

  const setGstin = (raw: string) => {
    const gstin = raw.toUpperCase();
    const patch: Partial<PartyFormValues> = { gstin };
    // Same as the server: a valid GSTIN says the PAN and the state, when those are empty.
    if (isValidGstin(gstin.trim())) {
      if (values.pan.trim() === '') patch.pan = gstin.trim().slice(2, 12);
      if (values.stateCode === '') patch.stateCode = gstin.trim().slice(0, 2);
    }
    onChange(patch);
  };

  const setGroup = (groupId: string) => {
    const nature = groups.find((g) => g.id === groupId)?.nature;
    const patch: Partial<PartyFormValues> = { groupId };
    // Nothing ticked yet: the group says which role it is.
    if (nature && !values.isCreditor && !values.isDebtor) {
      patch[nature === 'creditor' ? 'isCreditor' : 'isDebtor'] = true;
    }
    onChange(patch);
  };

  const panHint = panConstitutionWarning(values.pan.trim().toUpperCase(), values.constitution);
  const groupOptions = groups.filter((g) => g.active || g.id === values.groupId);
  const tdsOptions = tdsCategories.filter((t) => t.active || t.key === values.tdsCategory);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Tally ledger name"
          required
          error={errors.tallyName}
          hint="The name used in Tally and on our screens. It must be different for every party."
        >
          <Input {...text('tallyName')} autoComplete="off" />
        </FormField>
        <FormField
          label="Legal name"
          required
          error={errors.legalName}
          hint="As on the GST registration or PAN card. This goes on documents."
        >
          <Input {...text('legalName')} autoComplete="off" />
        </FormField>
        <FormField label="Group" required error={errors.groupId} className="sm:col-span-2">
          <NativeSelect
            value={values.groupId}
            disabled={disabled}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">Choose a group</option>
            {groupOptions.map((g) => (
              <option key={g.id} value={g.id}>
                {g.path}
                {g.active ? '' : ' (switched off)'}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <fieldset
          className="sm:col-span-2"
          aria-describedby={errors.isCreditor ? 'roles-error' : undefined}
        >
          <legend className="mb-1.5 text-sm font-medium">
            Role{' '}
            <span className="text-danger" aria-hidden>
              *
            </span>
          </legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="party-creditor"
                checked={values.isCreditor}
                disabled={disabled}
                onCheckedChange={(c) => onChange({ isCreditor: c === true })}
              />
              <Label htmlFor="party-creditor" className="font-normal">
                Creditor (we pay them)
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="party-debtor"
                checked={values.isDebtor}
                disabled={disabled}
                onCheckedChange={(c) => onChange({ isDebtor: c === true })}
              />
              <Label htmlFor="party-debtor" className="font-normal">
                Debtor (they pay us)
              </Label>
            </div>
          </div>
          {errors.isCreditor && (
            <p id="roles-error" className="mt-1.5 text-sm text-danger">
              {errors.isCreditor}
            </p>
          )}
        </fieldset>
        <FormField label="Constitution" required error={errors.constitution}>
          <NativeSelect
            value={values.constitution}
            disabled={disabled}
            onChange={(e) => onChange({ constitution: e.target.value as Constitution })}
          >
            {CONSTITUTIONS.map((c) => (
              <option key={c} value={c}>
                {CONSTITUTION_LABELS[c]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="GST registration" required error={errors.gstRegistration}>
          <NativeSelect
            value={values.gstRegistration}
            disabled={disabled}
            onChange={(e) => onChange({ gstRegistration: e.target.value as GstRegistration })}
          >
            {GST_REGISTRATIONS.map((r) => (
              <option key={r} value={r}>
                {GST_REGISTRATION_LABELS[r]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField
          label="GSTIN"
          error={errors.gstin}
          hint="15 characters. The PAN and state are filled from it when they are empty."
        >
          <Input
            value={values.gstin}
            disabled={disabled}
            autoComplete="off"
            onChange={(e) => setGstin(e.target.value)}
          />
        </FormField>
        <FormField
          label="PAN"
          error={errors.pan}
          hint={panHint ?? '10 characters, like ABCDE1234F.'}
        >
          <Input
            value={values.pan}
            disabled={disabled}
            autoComplete="off"
            onChange={(e) => onChange({ pan: e.target.value.toUpperCase() })}
          />
        </FormField>
      </div>

      <DuplicateMatches matches={duplicates} />

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Address" error={errors.address} className="sm:col-span-2">
          <Input {...text('address')} />
        </FormField>
        <FormField label="City" error={errors.city}>
          <Input {...text('city')} />
        </FormField>
        <FormField label="State" error={errors.stateCode}>
          <NativeSelect
            value={values.stateCode}
            disabled={disabled}
            onChange={(e) => onChange({ stateCode: e.target.value })}
          >
            <option value="">Not set</option>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="PIN code" error={errors.pinCode}>
          <Input {...text('pinCode')} inputMode="numeric" autoComplete="off" />
        </FormField>
        <FormField label="Contact person" error={errors.contactPerson}>
          <Input {...text('contactPerson')} />
        </FormField>
        <FormField label="Phone" error={errors.phone}>
          <Input {...text('phone')} type="tel" />
        </FormField>
        <FormField label="Email" error={errors.email}>
          <Input {...text('email')} type="email" />
        </FormField>
        <FormField
          label="Credit period (days)"
          error={errors.creditPeriodDays}
          hint="How many days after a bill the party is paid or pays."
        >
          <Input {...text('creditPeriodDays')} inputMode="numeric" autoComplete="off" />
        </FormField>
        <FormField label="TDS category" error={errors.tdsCategory}>
          <NativeSelect
            value={values.tdsCategory}
            disabled={disabled}
            onChange={(e) => onChange({ tdsCategory: e.target.value })}
          >
            <option value="">None</option>
            {tdsOptions.map((t) => (
              <option key={t.key} value={t.key}>
                {t.name}
                {t.active ? '' : ' (switched off)'}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Notes" error={errors.notes} className="sm:col-span-2">
          <Textarea {...text('notes')} />
        </FormField>
      </div>
    </div>
  );
}
