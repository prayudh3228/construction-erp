import {
  type CompanyProfile,
  INDIAN_STATES,
  companyProfileProblems,
  updateCompanyProfileRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { ErrorState, LoadingState } from '@/components/states';
import { FormField } from '@/components/ui/form-field';
import { Input, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { settingsClient, settingsKeys } from '@/data/settings';
import { ErrorList, SaveBar, issueMap } from './shared';

const FIELDS = [
  'legalName',
  'tradeName',
  'addressLine1',
  'addressLine2',
  'city',
  'stateCode',
  'pinCode',
  'gstin',
  'pan',
  'tan',
  'cin',
  'phone',
  'email',
  'website',
] as const;
type Field = (typeof FIELDS)[number];
type Values = Record<Field, string>;

const CODE_FIELDS: readonly Field[] = ['gstin', 'pan', 'tan', 'cin'];

const toValues = (p: CompanyProfile | null): Values =>
  Object.fromEntries(FIELDS.map((f) => [f, p?.[f] ?? ''])) as Values;

export function CompanyTab({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: settingsKeys.company,
    queryFn: () => settingsClient().getCompany(),
  });
  if (query.isPending) return <LoadingState label="Loading company profile…" />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the company profile"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  return <CompanyForm profile={query.data.profile} canEdit={canEdit} />;
}

function CompanyForm({ profile, canEdit }: { profile: CompanyProfile | null; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Values>(() => toValues(profile));
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof settingsClient>['saveCompany']>[0]) =>
      settingsClient().saveCompany(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsKeys.company, { profile: saved });
      setValues(toValues(saved));
      toast.success('Company profile saved.');
    },
  });

  // Field rules from the shared schema, plus the rules between fields (GSTIN vs state and PAN).
  const parsed = updateCompanyProfileRequestSchema.safeParse(values);
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);
  const upper = (v: string) => v.trim().toUpperCase();
  for (const p of companyProfileProblems({
    stateCode: values.stateCode,
    gstin: upper(values.gstin) || null,
    pan: upper(values.pan) || null,
  })) {
    errors[p.path] ??= p.message;
  }
  const shown = (f: Field) => (submitted || touched[f] ? errors[f] : undefined);
  const bind = (f: Field) => ({
    value: values[f],
    disabled: !canEdit,
    onChange: (e: { target: { value: string } }) => {
      save.reset();
      setValues((v) => ({
        ...v,
        [f]: CODE_FIELDS.includes(f) ? e.target.value.toUpperCase() : e.target.value,
      }));
    },
    onBlur: () => setTouched((t) => ({ ...t, [f]: true })),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success || Object.keys(errors).length > 0) return;
    save.mutate(parsed.data);
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      className="max-w-3xl space-y-6"
      aria-label="Company profile"
    >
      {profile === null && (
        <p className="rounded-md border border-border bg-surface-muted p-3 text-sm">
          Not set up yet. Fill in the company details below and save.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Legal name" required error={shown('legalName')}>
          <Input autoComplete="organization" {...bind('legalName')} />
        </FormField>
        <FormField label="Trade name" error={shown('tradeName')}>
          <Input {...bind('tradeName')} />
        </FormField>
        <FormField
          label="Address line 1"
          required
          error={shown('addressLine1')}
          className="sm:col-span-2"
        >
          <Input autoComplete="address-line1" {...bind('addressLine1')} />
        </FormField>
        <FormField label="Address line 2" error={shown('addressLine2')} className="sm:col-span-2">
          <Input autoComplete="address-line2" {...bind('addressLine2')} />
        </FormField>
        <FormField label="City" required error={shown('city')}>
          <Input autoComplete="address-level2" {...bind('city')} />
        </FormField>
        <FormField label="State" required error={shown('stateCode')}>
          <NativeSelect {...bind('stateCode')}>
            <option value="">Choose a state</option>
            {INDIAN_STATES.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="PIN code" required error={shown('pinCode')}>
          <Input
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={6}
            {...bind('pinCode')}
          />
        </FormField>
      </div>

      <div className="space-y-2">
        <h2 className="text-sm font-semibold">Registration numbers</h2>
        <p className="text-xs text-muted-foreground">
          Only the format is checked here. Ask the company&apos;s CA to confirm the numbers.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="GSTIN" error={shown('gstin')} hint="For example 27ABCDE1234F1Z5.">
            <Input
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={15}
              {...bind('gstin')}
            />
          </FormField>
          <FormField label="PAN" error={shown('pan')}>
            <Input autoCapitalize="characters" spellCheck={false} maxLength={10} {...bind('pan')} />
          </FormField>
          <FormField label="TAN" error={shown('tan')}>
            <Input autoCapitalize="characters" spellCheck={false} maxLength={10} {...bind('tan')} />
          </FormField>
          <FormField label="CIN" error={shown('cin')}>
            <Input autoCapitalize="characters" spellCheck={false} maxLength={21} {...bind('cin')} />
          </FormField>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Phone" error={shown('phone')}>
          <Input type="tel" autoComplete="tel" {...bind('phone')} />
        </FormField>
        <FormField label="Email" error={shown('email')}>
          <Input type="email" autoComplete="email" {...bind('email')} />
        </FormField>
        <FormField label="Website" error={shown('website')} className="sm:col-span-2">
          <Input autoComplete="url" {...bind('website')} />
        </FormField>
      </div>

      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save company profile" />
    </form>
  );
}
