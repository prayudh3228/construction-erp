import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useSalesSettings, useSaveSalesSettings } from '@/data/sales';

const lines = (value: string) =>
  value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
export function SalesSettingsTab({ canEdit }: { canEdit: boolean }) {
  const settings = useSalesSettings(true);
  const save = useSaveSalesSettings();
  const [leadSources, setLeadSources] = useState('Walk-in, Referral, Website, Broker, Campaign');
  const [unitTypes, setUnitTypes] = useState('Apartment, Villa, Shop, Office');
  const [collectionMethods, setCollectionMethods] = useState(
    'Bank transfer, Cheque, Card, UPI, Cash',
  );
  useEffect(() => {
    if (!settings.data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the editable sales settings form from its query
    setLeadSources(settings.data.leadSources.join('\n'));
    setUnitTypes(settings.data.unitTypes.join('\n'));
    setCollectionMethods(settings.data.collectionMethods.join('\n'));
  }, [settings.data]);
  const field = (label: string, value: string, onChange: (value: string) => void) => (
    <label className="space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <textarea
        className="min-h-28 w-full rounded-md border border-input bg-surface px-3 py-2 text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={!canEdit}
      />
      <span className="block text-xs text-muted-foreground">
        One option per line. These are editable demo defaults.
      </span>
    </label>
  );
  return (
    <section className="max-w-3xl space-y-4 rounded-lg border border-border bg-surface p-4">
      <div>
        <h2 className="text-lg font-semibold">Sales defaults</h2>
        <p className="text-sm text-muted-foreground">
          Edit lead sources, unit types and collection methods used by Sales.
        </p>
      </div>
      {settings.isError ? <p role="alert">Could not load sales defaults.</p> : null}
      <div className="grid gap-4 md:grid-cols-2">
        {field('Lead sources', leadSources, setLeadSources)}
        {field('Unit types', unitTypes, setUnitTypes)}
        {field('Collection methods', collectionMethods, setCollectionMethods)}
      </div>
      {save.isError ? (
        <p role="alert">
          Could not save sales defaults. Check that every list has at least one item.
        </p>
      ) : null}
      {canEdit ? (
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate({
              leadSources: lines(leadSources),
              unitTypes: lines(unitTypes),
              collectionMethods: lines(collectionMethods),
            })
          }
        >
          {save.isPending ? 'Saving…' : 'Save sales defaults'}
        </Button>
      ) : null}
    </section>
  );
}
