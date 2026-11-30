import {
  LOGO_MAX_BYTES,
  LOGO_TYPES,
  type LogoType,
  defaultBranding,
  logoProblem,
  updateBrandingRequestSchema,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import { brandingQueryKey } from '@/app/branding';
import { ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { settingsClient, settingsKeys } from '@/data/settings';
import { ErrorList, SaveBar, issueMap } from './shared';

export function BrandingTab({ canEdit }: { canEdit: boolean }) {
  const query = useQuery({
    queryKey: settingsKeys.branding,
    queryFn: () => settingsClient().getBranding(),
  });
  const queryClient = useQueryClient();
  const [names, setNames] = useState<{ companyName: string; productName: string } | null>(null);
  /** undefined = keep the logo as it is, null = go back to the placeholder, string = a new file. */
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof settingsClient>['saveBranding']>[0]) =>
      settingsClient().saveBranding(input),
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsKeys.branding, saved);
      // Every screen's sign-in page, sidebar and tab titles read this.
      void queryClient.invalidateQueries({ queryKey: brandingQueryKey });
      setNames(null);
      setLogo(undefined);
      toast.success('Branding saved.');
    },
  });

  if (query.isPending) return <LoadingState label="Loading branding…" />;
  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the branding"
        description="Check your connection and try again."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const saved = query.data;
  const values = names ?? { companyName: saved.companyName, productName: saved.productName };
  const parsed = updateBrandingRequestSchema.safeParse(values);
  const errors = parsed.success ? {} : issueMap(parsed.error.issues);
  const previewUrl =
    logo === undefined ? saved.logoUrl : logo === null ? defaultBranding.logoUrl : logo;
  const showingPlaceholder = logo === undefined ? saved.placeholderLogo : logo === null;

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLogoError(null);
    if (!(LOGO_TYPES as readonly string[]).includes(file.type)) {
      setLogoError('Choose a PNG, JPEG, WebP or SVG file.');
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setLogoError('The logo file is larger than 256 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
      const problem = logoProblem(file.type as LogoType, bytes);
      if (problem) {
        setLogoError(problem);
        return;
      }
      save.reset();
      setLogo(url);
    };
    reader.onerror = () => setLogoError('The file could not be read. Try another file.');
    reader.readAsDataURL(file);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.success) return;
    save.mutate({ ...parsed.data, ...(logo !== undefined ? { logo } : {}) });
  };

  return (
    <form noValidate onSubmit={onSubmit} aria-label="Branding" className="max-w-2xl space-y-6">
      <p className="text-sm text-muted-foreground">
        The name and logo shown on the sign-in page, the sidebar and browser tabs.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Company name" required error={submitted ? errors.companyName : undefined}>
          <Input
            value={values.companyName}
            disabled={!canEdit}
            onChange={(e) => setNames({ ...values, companyName: e.target.value })}
          />
        </FormField>
        <FormField label="Product name" required error={submitted ? errors.productName : undefined}>
          <Input
            value={values.productName}
            disabled={!canEdit}
            onChange={(e) => setNames({ ...values, productName: e.target.value })}
          />
        </FormField>
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-semibold">Logo</h2>
        <div className="flex items-center gap-4">
          <img
            src={previewUrl}
            alt="Logo preview"
            className="size-16 rounded-md border border-border bg-surface-muted object-contain p-1"
          />
          <p className="text-sm text-muted-foreground">
            {showingPlaceholder
              ? 'A placeholder is shown until you add the company logo.'
              : logo
                ? 'New logo. Save to use it everywhere.'
                : 'Current logo.'}
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              id="logo-file"
              aria-label="Logo file"
              type="file"
              accept={LOGO_TYPES.join(',')}
              onChange={onFile}
              className="sr-only"
              aria-describedby="logo-hint"
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              Choose logo file
            </Button>
            <Button
              variant="ghost"
              disabled={showingPlaceholder}
              onClick={() => {
                setLogoError(null);
                setLogo(null);
              }}
            >
              Remove logo
            </Button>
          </div>
        )}
        <p id="logo-hint" className="text-xs text-muted-foreground">
          PNG, JPEG, WebP or SVG, up to 256 KB. A square image works best.
        </p>
        {logoError && (
          <p role="alert" className="text-sm text-danger">
            {logoError}
          </p>
        )}
      </div>

      <ErrorList error={save.error} />
      <SaveBar canEdit={canEdit} busy={save.isPending} label="Save branding" />
    </form>
  );
}
