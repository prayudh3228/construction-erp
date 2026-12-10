import { useState } from 'react';
import { formatINR, fromPaiseString, toIsoDateInIndia } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { projectMasterClient } from '@/data/project-master';
import { useProjects } from '@/data/projects';
import {
  useApproveJournal,
  useCreateJournal,
  useJournalAccounts,
  useJournals,
  useReturnJournal,
  useSubmitJournal,
  useTrialBalance,
  useUpdateJournal,
} from '@/data/journals';

const today = () => toIsoDateInIndia(new Date());
const money = (value: string) => formatINR(fromPaiseString(value));
const toPaise = (value: string) => {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value.trim())) return '0';
  const [w, f = ''] = value.split('.');
  return (BigInt(w || '0') * 100n + BigInt(f.padEnd(2, '0').slice(0, 2))).toString();
};
const toRupees = (value: string) => {
  const paise = BigInt(value);
  return `${paise / 100n}.${(paise % 100n).toString().padStart(2, '0')}`;
};
type LineDraft = {
  accountId: string;
  projectId: string;
  costCodeId: string;
  debit: string;
  credit: string;
};

export function JournalsPage() {
  usePageTitle('Journals');
  const session = useSession();
  const canView = session?.can('journals', 'view') ?? false;
  const canCreate = session?.can('journals', 'create') ?? false;
  const canApprove = session?.can('journals', 'approve') ?? false;
  const journals = useJournals(canView);
  const accounts = useJournalAccounts(canCreate || canApprove);
  const create = useCreateJournal();
  const update = useUpdateJournal();
  const submit = useSubmitJournal();
  const approve = useApproveJournal();
  const returnDraft = useReturnJournal();
  const [date, setDate] = useState(today());
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([
    { accountId: '', projectId: '', costCodeId: '', debit: '', credit: '' },
    { accountId: '', projectId: '', costCodeId: '', debit: '', credit: '' },
  ]);
  const [editing, setEditing] = useState<{ id: string; expectedUpdatedAt: string } | null>(null);
  const [note, setNote] = useState('');
  const [from, setFrom] = useState(`${today().slice(0, 4)}-04-01`);
  const [to, setTo] = useState(today());
  const trial = useTrialBalance(from, to, canView);
  if (!canView)
    return (
      <EmptyState
        title="Journals are not available to your role"
        description="Ask an administrator if you need access."
      />
    );
  if (journals.isLoading) return <LoadingState label="Loading journals…" />;
  if (journals.isError)
    return <ErrorState title="Could not load journals" onRetry={() => void journals.refetch()} />;
  const debitTotal = lines.reduce((n, l) => n + BigInt(toPaise(l.debit)), 0n);
  const creditTotal = lines.reduce((n, l) => n + BigInt(toPaise(l.credit)), 0n);
  const validLines =
    lines.length >= 2 &&
    lines.every(
      (l) =>
        l.accountId &&
        BigInt(toPaise(l.debit)) > 0n !== BigInt(toPaise(l.credit)) > 0n &&
        (BigInt(toPaise(l.debit)) > 0n || /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(l.debit)) &&
        (BigInt(toPaise(l.credit)) > 0n || /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(l.credit)),
    ) &&
    debitTotal > 0n &&
    debitTotal === creditTotal;
  const clearEditor = () => {
    setNarration('');
    setLines([
      { accountId: '', projectId: '', costCodeId: '', debit: '', credit: '' },
      { accountId: '', projectId: '', costCodeId: '', debit: '', credit: '' },
    ]);
    setEditing(null);
  };
  const editJournal = (j: NonNullable<typeof journals.data>[number]) => {
    setEditing({ id: j.id, expectedUpdatedAt: j.updatedAt });
    setDate(j.date);
    setNarration(j.narration);
    setLines(
      j.lines.map((l) => ({
        accountId: l.accountId,
        projectId: l.projectId ?? '',
        costCodeId: l.costCodeId ?? '',
        debit: BigInt(l.debitPaise) > 0n ? toRupees(l.debitPaise) : '',
        credit: BigInt(l.creditPaise) > 0n ? toRupees(l.creditPaise) : '',
      })),
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const saveDraft = () => {
    if (!validLines || !narration.trim()) return;
    const values = {
      date,
      narration,
      lines: lines.map((l) => ({
        accountId: l.accountId,
        ...(l.projectId ? { projectId: l.projectId } : {}),
        ...(l.costCodeId ? { costCodeId: l.costCodeId } : {}),
        debitPaise: toPaise(l.debit),
        creditPaise: toPaise(l.credit),
      })),
    };
    const onSuccess = () => clearEditor();
    if (editing) update.mutate({ ...editing, values }, { onSuccess });
    else create.mutate(values, { onSuccess });
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Journals"
        description="Create balanced double-entry vouchers, submit them for approval, and review the day book and trial balance."
      />
      {canCreate && (
        <section className="space-y-3 rounded-lg border p-4">
          <h2 className="text-lg font-semibold">
            {editing ? 'Edit draft journal' : 'New journal'}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              Date
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              Narration
              <Input
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                maxLength={1000}
              />
            </label>
          </div>
          <div className="space-y-2" aria-label="Journal lines">
            {lines.map((line, i) => (
              <JournalLineEditor
                key={i}
                line={line}
                onChange={(value) => setLines((old) => old.map((x, n) => (n === i ? value : x)))}
                onRemove={() => setLines((old) => old.filter((_, n) => n !== i))}
                canRemove={lines.length > 2}
                accounts={accounts.data ?? []}
              />
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setLines((old) => [
                    ...old,
                    { accountId: '', projectId: '', costCodeId: '', debit: '', credit: '' },
                  ])
                }
              >
                Add line
              </Button>
              <span className="text-sm">
                Debits {money(debitTotal.toString())} · Credits {money(creditTotal.toString())}
              </span>
            </div>
          </div>
          <Button
            type="button"
            disabled={create.isPending || update.isPending || !narration.trim() || !validLines}
            onClick={saveDraft}
          >
            {create.isPending || update.isPending ? 'Saving…' : 'Save draft'}
          </Button>
          {editing && (
            <Button type="button" variant="outline" onClick={clearEditor}>
              Cancel edit
            </Button>
          )}
          {(create.isError || update.isError) && (
            <p role="alert" className="text-sm text-destructive">
              Journal could not be saved. Check the accounts and amount.
            </p>
          )}
        </section>
      )}
      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Day book</h2>
        {journals.data?.length === 0 ? (
          <EmptyState title="No journal vouchers yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className="p-2">Number</th>
                  <th className="p-2">Date</th>
                  <th className="p-2">Narration</th>
                  <th className="p-2">Total</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {journals.data?.map((j) => (
                  <tr key={j.id} className="border-t">
                    <td className="p-2">{j.number ?? 'Draft'}</td>
                    <td className="p-2">{j.date}</td>
                    <td className="p-2">
                      <div>{j.narration}</div>
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs">View lines</summary>
                        <ul className="mt-1 space-y-1 text-xs">
                          {j.lines.map((line) => (
                            <li key={line.id}>
                              {line.accountCode} · {line.accountName}
                              {line.projectCode ? ` · ${line.projectCode}` : ''}
                              {line.costCode ? ` · ${line.costCode}` : ''} —{' '}
                              {BigInt(line.debitPaise) > 0n
                                ? `Dr ${money(line.debitPaise)}`
                                : `Cr ${money(line.creditPaise)}`}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </td>
                    <td className="p-2">{money(j.totalPaise)}</td>
                    <td className="p-2">{j.status}</td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-2">
                        {canCreate && j.status === 'draft' && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => editJournal(j)}>
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              onClick={() =>
                                submit.mutate({ id: j.id, expectedUpdatedAt: j.updatedAt })
                              }
                            >
                              Submit
                            </Button>
                          </>
                        )}
                        {canApprove && j.status === 'submitted' && (
                          <>
                            <Button
                              size="sm"
                              onClick={() =>
                                approve.mutate({
                                  id: j.id,
                                  expectedUpdatedAt: j.updatedAt,
                                  note: note || 'Approved',
                                })
                              }
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                returnDraft.mutate({
                                  id: j.id,
                                  expectedUpdatedAt: j.updatedAt,
                                  note: note || 'Please review',
                                })
                              }
                            >
                              Return
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(submit.isError || approve.isError || returnDraft.isError) && (
          <p role="alert" className="text-sm text-destructive">
            That action failed. Reload the list and try again.
          </p>
        )}
        {canApprove && (
          <label className="block max-w-md space-y-1 text-sm">
            Approval or return note
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </label>
        )}
      </section>
      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Trial balance</h2>
        <div className="flex flex-wrap gap-3">
          <label className="space-y-1 text-sm">
            From
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            To
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        {trial.isLoading ? (
          <LoadingState label="Loading trial balance…" />
        ) : trial.isError ? (
          <ErrorState title="Could not load trial balance" onRetry={() => void trial.refetch()} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className="p-2">Account</th>
                  <th className="p-2">Debit</th>
                  <th className="p-2">Credit</th>
                </tr>
              </thead>
              <tbody>
                {trial.data?.rows.map((r) => (
                  <tr key={r.accountId} className="border-t">
                    <td className="p-2">
                      {r.code} · {r.name}
                    </td>
                    <td className="p-2">{money(r.debitPaise)}</td>
                    <td className="p-2">{money(r.creditPaise)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <td className="p-2">Total</td>
                  <td className="p-2">{trial.data ? money(trial.data.debitTotalPaise) : '—'}</td>
                  <td className="p-2">{trial.data ? money(trial.data.creditTotalPaise) : '—'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function JournalLineEditor({
  line,
  accounts,
  onChange,
  onRemove,
  canRemove,
}: {
  line: LineDraft;
  accounts: { id: string; code: string; name: string }[];
  onChange: (value: LineDraft) => void;
  onRemove: () => void;
  canRemove: boolean;
}) {
  const projects = useProjects();
  const codes = useQuery({
    queryKey: ['journals', 'cost-codes', line.projectId || 'standard'],
    queryFn: () => projectMasterClient().listCostCodes(line.projectId || undefined),
  });
  return (
    <div className="grid gap-2 rounded border p-3 sm:grid-cols-2 lg:grid-cols-[1.5fr_1.2fr_1.2fr_1fr_1fr_auto]">
      <label className="space-y-1 text-sm">
        Account
        <NativeSelect
          value={line.accountId}
          onChange={(e) => onChange({ ...line, accountId: e.target.value })}
        >
          <option value="">Choose account</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} · {a.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="space-y-1 text-sm">
        Project allocation
        <NativeSelect
          value={line.projectId}
          onChange={(e) => onChange({ ...line, projectId: e.target.value, costCodeId: '' })}
        >
          <option value="">Company-wide</option>
          {(projects.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.name}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="space-y-1 text-sm">
        Cost code
        <NativeSelect
          value={line.costCodeId}
          onChange={(e) => onChange({ ...line, costCodeId: e.target.value })}
        >
          <option value="">No cost code</option>
          {(codes.data ?? [])
            .filter((c) => c.usable)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
        </NativeSelect>
      </label>
      <label className="space-y-1 text-sm">
        Debit ₹
        <Input
          inputMode="decimal"
          value={line.debit}
          onChange={(e) => onChange({ ...line, debit: e.target.value })}
        />
      </label>
      <label className="space-y-1 text-sm">
        Credit ₹
        <Input
          inputMode="decimal"
          value={line.credit}
          onChange={(e) => onChange({ ...line, credit: e.target.value })}
        />
      </label>
      <Button type="button" variant="outline" disabled={!canRemove} onClick={onRemove}>
        Remove
      </Button>
    </div>
  );
}
