import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { formatINR, fromPaiseString, rupees, toIsoDateInIndia, toPaiseString } from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import {
  useTallyImports,
  useTallyMappings,
  useTallyMutation,
  useTallyReconciliation,
} from '@/data/tally';

const today = () => toIsoDateInIndia(new Date());
const monthStart = () => `${today().slice(0, 7)}-01`;
const money = (paise: string) => formatINR(fromPaiseString(paise));

export function TallyPage() {
  usePageTitle('Tally integration');
  const session = useSession();
  const canView = session?.can('tally', 'view') ?? false;
  const canEdit = session?.can('tally', 'edit') ?? false;
  const canCreate = session?.can('tally', 'create') ?? false;
  const canExport = session?.can('tally', 'export') ?? false;
  const mappingsQuery = useTallyMappings(canView);
  const importsQuery = useTallyImports(canView);
  const mutation = useTallyMutation();
  const [ledgerNames, setLedgerNames] = useState<Record<string, string>>({});
  const [selectedBatch, setSelectedBatch] = useState('');
  const [companyName, setCompanyName] = useState('Construction ERP Demo');
  const [voucherType, setVoucherType] = useState('Journal');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [sourceName, setSourceName] = useState('Demo opening balance sheet');
  const [sourceReference, setSourceReference] = useState('DEMO-OPENING-001');
  const [asOfDate, setAsOfDate] = useState('2026-04-01');
  const [rowsCsv, setRowsCsv] = useState('ACCOUNT_CODE,DEBIT_RUPEES,CREDIT_RUPEES');
  const mappingRows = mappingsQuery.data ?? [];
  const reconciliation = useTallyReconciliation(selectedBatch, canView);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- populate the editable mapping form from query results
    setLedgerNames(
      Object.fromEntries(mappingRows.map((row) => [row.accountId, row.ledgerName ?? ''])),
    );
  }, [mappingsQuery.data]);
  const batchOptions = useMemo(() => importsQuery.data ?? [], [importsQuery.data]);
  useEffect(() => {
    if (!selectedBatch && batchOptions.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- choose the first available reconciliation batch
      setSelectedBatch(batchOptions[0]!.id);
    }
  }, [batchOptions, selectedBatch]);
  const saveMappings = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate({
      op: 'mapping',
      value: {
        mappings: mappingRows.flatMap((row) => {
          const ledgerName = ledgerNames[row.accountId]?.trim();
          return ledgerName ? [{ accountId: row.accountId, ledgerName }] : [];
        }),
      },
    });
  };
  const importOpenings = (event: FormEvent) => {
    event.preventDefault();
    try {
      const rows = rowsCsv
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .filter((line) => !line.toLowerCase().startsWith('account_code'))
        .map((line) => {
          const [code, debit = '0', credit = '0'] = line.split(',').map((part) => part.trim());
          const account = mappingRows.find(
            (item) => item.code.toLowerCase() === code?.toLowerCase() && item.ledgerName,
          );
          if (!account) throw new Error(`No active Tally mapping for account ${code}.`);
          return {
            accountId: account.accountId,
            debitPaise: toPaiseString(rupees(debit || '0')),
            creditPaise: toPaiseString(rupees(credit || '0')),
          };
        });
      mutation.mutate({ op: 'opening', value: { sourceName, sourceReference, asOfDate, rows } });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not read opening balance rows.');
    }
  };
  const exportJournals = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate({ op: 'export', value: { from, to, companyName, voucherType } });
  };
  const downloadXml = () => {
    if (!mutation.data || !('xml' in mutation.data)) return;
    const url = URL.createObjectURL(
      new Blob([mutation.data.xml], { type: 'application/xml;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `tally-journals-${from}-to-${to}.xml`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const downloadCsv = () => {
    if (!mutation.data || !('csv' in mutation.data)) return;
    const url = URL.createObjectURL(
      new Blob([mutation.data.csv], { type: 'text/csv;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `tally-journals-${from}-to-${to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  if (!canView)
    return (
      <EmptyState
        title="You do not have access to Tally integration"
        description="Ask an Admin if you need Tally access."
      />
    );
  if (mappingsQuery.isPending || importsQuery.isPending)
    return <LoadingState label="Loading Tally integration…" />;
  if (mappingsQuery.isError)
    return (
      <ErrorState
        title="Could not load Tally ledger mappings"
        description={mappingsQuery.error.message}
        onRetry={() => void mappingsQuery.refetch()}
      />
    );
  if (importsQuery.isError)
    return (
      <ErrorState
        title="Could not load Tally imports"
        description={importsQuery.error.message}
        onRetry={() => void importsQuery.refetch()}
      />
    );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tally integration"
        description="Map the editable ERP chart, import opening balances, export approved journals, and compare imported trial balance snapshots."
      />
      {canEdit && (
        <form
          onSubmit={saveMappings}
          className="space-y-3 rounded-xl border border-border bg-surface p-4"
        >
          <div>
            <h2 className="font-semibold">ERP to Tally ledger mapping</h2>
            <p className="text-sm text-muted-foreground">
              Tally ledger names are demo values. Replace them with the exact ledger names in your
              company file.
            </p>
          </div>
          <div className="space-y-2">
            {mappingRows.map((row) => (
              <label
                key={row.accountId}
                className="grid items-center gap-2 text-sm sm:grid-cols-[8rem_1fr_1fr]"
              >
                <span>{row.code}</span>
                <span>
                  {row.name}
                  {!row.active ? ' (inactive)' : ''}
                </span>
                <Input
                  value={ledgerNames[row.accountId] ?? ''}
                  onChange={(e) =>
                    setLedgerNames((prev) => ({ ...prev, [row.accountId]: e.target.value }))
                  }
                  placeholder="Tally ledger name"
                />
              </label>
            ))}
          </div>
          <Button type="submit" disabled={mutation.isPending}>
            Save mappings
          </Button>
        </form>
      )}
      {canCreate && (
        <form
          onSubmit={importOpenings}
          className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2"
        >
          <h2 className="font-semibold sm:col-span-2">
            Import opening balances or a Tally trial balance
          </h2>
          <label className="grid gap-1 text-sm">
            Source name
            <Input required value={sourceName} onChange={(e) => setSourceName(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Unique source reference
            <Input
              required
              value={sourceReference}
              onChange={(e) => setSourceReference(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Balances as of
            <Input
              type="date"
              required
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm sm:col-span-2">
            CSV rows: account code, debit rupees, credit rupees
            <textarea
              className="form-input min-h-36 font-mono text-xs"
              value={rowsCsv}
              onChange={(e) => setRowsCsv(e.target.value)}
            />
          </label>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Use one ERP account per row. Debits and credits must balance. A reference can be
            imported only once.
          </p>
          <Button type="submit" disabled={mutation.isPending}>
            Import balances
          </Button>
        </form>
      )}
      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="font-semibold">Opening imports and reconciliation</h2>
        {batchOptions.length ? (
          <>
            <label className="grid max-w-xl gap-1 text-sm">
              Import snapshot
              <NativeSelect
                value={selectedBatch}
                onChange={(e) => setSelectedBatch(e.target.value)}
              >
                {batchOptions.map((batch) => (
                  <option key={batch.id} value={batch.id}>
                    {batch.asOfDate} · {batch.sourceName} · {batch.sourceReference}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {reconciliation.isPending ? (
              <LoadingState label="Reconciling Tally balances…" />
            ) : reconciliation.isError ? (
              <p role="alert" className="text-sm text-danger">
                {reconciliation.error.message}
              </p>
            ) : (
              reconciliation.data && (
                <>
                  <p className="text-sm">
                    As of {reconciliation.data.asOfDate}:{' '}
                    {reconciliation.data.balanced
                      ? 'all imported balances reconcile'
                      : 'differences need review'}
                    .
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr>
                          <th>ERP ledger</th>
                          <th>Tally ledger</th>
                          <th>ERP balance</th>
                          <th>Tally balance</th>
                          <th>Variance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reconciliation.data.rows.map((row) => (
                          <tr key={row.accountId} className="border-t border-border">
                            <td>
                              {row.code} · {row.erpName}
                            </td>
                            <td>{row.tallyName}</td>
                            <td>{money(row.erpBalancePaise)}</td>
                            <td>{money(row.tallyBalancePaise)}</td>
                            <td className={row.variancePaise === '0' ? '' : 'text-danger'}>
                              {money(row.variancePaise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No Tally balance snapshots have been imported yet.
          </p>
        )}
      </section>
      {canExport && (
        <form
          onSubmit={exportJournals}
          className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <h2 className="font-semibold sm:col-span-2 lg:col-span-4">
            Export approved manual journals to Tally XML
          </h2>
          <label className="grid gap-1 text-sm">
            Company name in Tally
            <Input required value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Tally voucher type
            <Input required value={voucherType} onChange={(e) => setVoucherType(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            From
            <Input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            To
            <Input type="date" required value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <Button type="submit" disabled={mutation.isPending}>
            Create export batch
          </Button>
          {mutation.data && 'xml' in mutation.data && (
            <div className="space-y-2 sm:col-span-2 lg:col-span-4">
              <p className="text-sm">
                Export batch {mutation.data.id} includes {mutation.data.journalCount} journal(s).
                Each journal can be exported once.
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={downloadXml}>
                  Download XML
                </Button>
                <Button type="button" variant="secondary" onClick={downloadCsv}>
                  Download CSV
                </Button>
              </div>
            </div>
          )}
        </form>
      )}
      {mutation.isError && (
        <p role="alert" className="text-sm text-danger">
          {mutation.error.message}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Tally import conventions and exact ledger names must be checked against the company's Tally
        version and a real anonymized sample before go-live. The demo exporter covers approved
        manual journals only.
      </p>
    </div>
  );
}
