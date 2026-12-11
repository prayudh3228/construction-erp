import { useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  useCreateLabourStatement,
  useLabourAction,
  useLabourOptions,
  useLabourStatements,
} from '@/data/labour';

export function LabourContractorsPage() {
  usePageTitle('Labour contractors');
  const session = useSession();
  const options = useLabourOptions();
  const query = useLabourStatements();
  const create = useCreateLabourStatement();
  const action = useLabourAction();
  const [projectId, setProject] = useState('');
  const [contractorId, setContractor] = useState('');
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [trade, setTrade] = useState('General labour');
  const [workerDays, setDays] = useState('1');
  const [rate, setRate] = useState('');
  const [deduction, setDeduction] = useState('0');
  const [note, setNote] = useState('');
  if (!session?.can('labour_contractors', 'view'))
    return <p className="p-6">You do not have access to labour contractor records.</p>;
  const projects = (options.data?.projects as Array<Record<string, unknown>> | undefined) ?? [];
  const contractors =
    (options.data?.contractors as Array<Record<string, unknown>> | undefined) ?? [];
  return (
    <main className="space-y-6 p-6">
      <PageHeader
        title="Labour contractors"
        description="Record monthly contractor muster summaries, route approval and track manual payment status."
      />
      {session.can('labour_contractors', 'create') && (
        <section className="space-y-3 rounded border p-4">
          <h2 className="text-lg font-semibold">New labour statement</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <select
              aria-label="Project"
              className="rounded border p-2"
              value={projectId}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">Project</option>
              {projects.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.code)} · {String(p.name)}
                </option>
              ))}
            </select>
            <select
              aria-label="Contractor"
              className="rounded border p-2"
              value={contractorId}
              onChange={(e) => setContractor(e.target.value)}
            >
              <option value="">Contractor party</option>
              {contractors.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.tallyName || p.legalName)}
                </option>
              ))}
            </select>
            <Input
              aria-label="Period"
              type="month"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
            />
            <Input aria-label="Trade" value={trade} onChange={(e) => setTrade(e.target.value)} />
            <Input
              aria-label="Worker days"
              inputMode="numeric"
              value={workerDays}
              onChange={(e) => setDays(e.target.value)}
            />
            <Input
              aria-label="Rate per worker day (paise)"
              inputMode="numeric"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
            <Input
              aria-label="Deductions (paise)"
              inputMode="numeric"
              value={deduction}
              onChange={(e) => setDeduction(e.target.value)}
            />
            <Input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <Button
            disabled={!projectId || !contractorId || !rate || create.isPending}
            onClick={() =>
              create.mutate({
                projectId,
                contractorId,
                period,
                deductionPaise: deduction,
                lines: [{ trade, workerDays: Number(workerDays), ratePerDayPaise: rate }],
                note,
              })
            }
          >
            Save draft
          </Button>
        </section>
      )}
      {query.data?.map((r) => {
        const project = r.project as Record<string, unknown>;
        const contractor = r.contractor as Record<string, unknown>;
        return (
          <section key={String(r.id)} className="space-y-2 rounded border p-4">
            <div className="flex justify-between">
              <h2 className="font-semibold">
                {String(r.number)} · {String(r.status)}
              </h2>
              <span>
                {String(project.code)} · {String(contractor.tallyName || contractor.legalName)}
              </span>
            </div>
            <p>
              {String(r.period)} · {String(r.workerDays)} worker-days · gross {String(r.grossPaise)}{' '}
              paise · deductions {String(r.deductionPaise)} · net {String(r.netPaise)} paise
            </p>
            <div className="flex gap-2">
              {r.status === 'DRAFT' && session.can('labour_contractors', 'edit') && (
                <Button
                  onClick={() =>
                    action.mutate({
                      id: String(r.id),
                      action: 'submit',
                      expectedUpdatedAt: String(r.updatedAt),
                    })
                  }
                >
                  Submit
                </Button>
              )}
              {r.status === 'SUBMITTED' && session.can('labour_contractors', 'approve') && (
                <Button
                  onClick={() =>
                    action.mutate({
                      id: String(r.id),
                      action: 'approve',
                      expectedUpdatedAt: String(r.updatedAt),
                    })
                  }
                >
                  Approve
                </Button>
              )}
              {r.status === 'APPROVED' && session.can('labour_contractors', 'edit') && (
                <Button
                  onClick={() =>
                    action.mutate({
                      id: String(r.id),
                      action: 'paid',
                      expectedUpdatedAt: String(r.updatedAt),
                    })
                  }
                >
                  Record paid
                </Button>
              )}
            </div>
          </section>
        );
      })}
    </main>
  );
}
