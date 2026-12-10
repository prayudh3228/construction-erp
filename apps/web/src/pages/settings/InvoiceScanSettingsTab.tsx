import { useEffect, useState } from 'react';
import { OCR_LANGUAGES, type OcrLanguage } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/input';
import { ErrorState, LoadingState } from '@/components/states';
import { useInvoiceScanSettings, useSaveInvoiceScanSettings } from '@/data/invoice-scans';

export function InvoiceScanSettingsTab({ canEdit }: { canEdit: boolean }) {
  const query = useInvoiceScanSettings();
  const save = useSaveInvoiceScanSettings();
  const [language, setLanguage] = useState<OcrLanguage>('eng');
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the editable form from saved settings
    if (query.data) setLanguage(query.data.language);
  }, [query.data]);
  if (query.isLoading) return <LoadingState label="Loading invoice scan settings…" />;
  if (query.isError)
    return (
      <ErrorState
        title="Could not load invoice scan settings"
        onRetry={() => void query.refetch()}
      />
    );
  return (
    <section className="space-y-4 rounded-lg border p-4" aria-label="Invoice scan settings">
      <div>
        <h2 className="text-lg font-semibold">Invoice OCR language</h2>
        <p className="text-sm text-muted-foreground">
          OCR runs in each Finance user’s browser. First use downloads the language model from
          jsDelivr; invoice images are not sent to that service. Review every extracted value.
        </p>
      </div>
      <label className="block max-w-md space-y-1 text-sm">
        Default language
        <NativeSelect
          value={language}
          disabled={!canEdit}
          onChange={(e) => setLanguage(e.target.value as OcrLanguage)}
        >
          {OCR_LANGUAGES.map((l) => (
            <option key={l.key} value={l.key}>
              {l.label}
            </option>
          ))}
        </NativeSelect>
      </label>
      {canEdit && (
        <Button
          type="button"
          disabled={save.isPending || language === query.data?.language}
          onClick={() => save.mutate({ language })}
        >
          {save.isPending ? 'Saving…' : 'Save language'}
        </Button>
      )}
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not save OCR settings.
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-sm">
          OCR language saved.
        </p>
      )}
    </section>
  );
}
