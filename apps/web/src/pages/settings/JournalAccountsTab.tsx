import { useEffect, useState } from 'react';
import { type JournalAccountView, type JournalAccountType } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { useJournalSettingsAccounts, useSaveJournalAccounts } from '@/data/journals';

const types: JournalAccountType[] = ['asset', 'liability', 'equity', 'income', 'expense'];
type AccountDraft = Omit<JournalAccountView, 'id'> & { id?: string };
export function JournalAccountsTab({ canEdit }: { canEdit: boolean }) {
  const query = useJournalSettingsAccounts();
  const save = useSaveJournalAccounts();
  const [rows, setRows] = useState<AccountDraft[]>([]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate editable account rows from saved settings
    if (query.data) setRows(query.data.map((a) => ({ ...a })));
  }, [query.data]);
  if (query.isLoading) return <LoadingState label="Loading chart of accounts…" />;
  if (query.isError)
    return <ErrorState title="Could not load accounts" onRetry={() => void query.refetch()} />;
  const change = (i: number, key: keyof AccountDraft, value: string | boolean) =>
    setRows((old) => old.map((r, n) => (n === i ? { ...r, [key]: value } : r)));
  return (
    <section className="space-y-4 rounded-lg border p-4" aria-label="Chart of accounts">
      <div>
        <h2 className="text-lg font-semibold">Chart of accounts</h2>
        <p className="text-sm text-muted-foreground">
          Editable demo ledger accounts used by manual journals. Confirm the chart with the
          company’s CA before go-live.
        </p>
      </div>
      {!rows.length ? (
        <EmptyState title="No ledger accounts" />
      ) : (
        <div className="space-y-2">
          {rows.map((row, i) => (
            <div key={row.id ?? `new-${i}`} className="grid gap-2 sm:grid-cols-[1fr_2fr_1fr_auto]">
              <Input
                aria-label="Account code"
                value={row.code}
                disabled={!canEdit}
                onChange={(e) => change(i, 'code', e.target.value)}
              />
              <Input
                aria-label="Account name"
                value={row.name}
                disabled={!canEdit}
                onChange={(e) => change(i, 'name', e.target.value)}
              />
              <NativeSelect
                aria-label="Account type"
                value={row.type}
                disabled={!canEdit}
                onChange={(e) => change(i, 'type', e.target.value)}
              >
                {types.map((type) => (
                  <option key={type} value={type}>
                    {type[0]!.toUpperCase() + type.slice(1)}
                  </option>
                ))}
              </NativeSelect>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={row.active}
                  disabled={!canEdit}
                  onChange={(e) => change(i, 'active', e.target.checked)}
                />
                Active
              </label>
            </div>
          ))}
        </div>
      )}
      {canEdit && (
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setRows((old) => [...old, { code: '', name: '', type: 'expense', active: true }])
            }
          >
            Add account
          </Button>
          <Button
            type="button"
            disabled={save.isPending || rows.some((r) => !r.code.trim() || !r.name.trim())}
            onClick={() => save.mutate({ accounts: rows })}
          >
            {save.isPending ? 'Saving…' : 'Save chart'}
          </Button>
        </div>
      )}
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not save the chart. Check for duplicate account codes and try again.
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="text-sm">
          Chart saved.
        </p>
      )}
    </section>
  );
}
