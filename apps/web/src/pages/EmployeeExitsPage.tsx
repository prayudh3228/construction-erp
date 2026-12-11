import { useState } from 'react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEmployees } from '@/data/hr';
import { useCreateExit, useEmployeeExits, useExitAction, useUpdateExit } from '@/data/exits';
const checklist = [
  'Site assets',
  'Stores materials',
  'IT access',
  'Finance advances',
  'HR documents',
];
export function EmployeeExitsPage() {
  usePageTitle('Employee exits');
  const session = useSession();
  const employees = useEmployees(session?.can('employees', 'view') ?? false);
  const exits = useEmployeeExits();
  const create = useCreateExit();
  const update = useUpdateExit();
  const action = useExitAction();
  const [employeeId, setEmployee] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [gross, setGross] = useState('0');
  const [deductions, setDeductions] = useState('0');
  if (!session?.can('employees', 'view'))
    return <p className="p-6">You do not have access to employee exits.</p>;
  return (
    <main className="space-y-6 p-6">
      <PageHeader
        title="Employee exits"
        description="Track clearance, final settlement and approved employee deactivation."
      />
      {session.can('employees', 'create') && (
        <section className="space-y-3 rounded border p-4">
          <h2 className="text-lg font-semibold">Start exit</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <select
              aria-label="Employee"
              className="rounded border p-2"
              value={employeeId}
              onChange={(e) => setEmployee(e.target.value)}
            >
              <option value="">Select active employee</option>
              {employees.data
                ?.filter((e) => e.status === 'active')
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.code} · {e.name}
                  </option>
                ))}
            </select>
            <Input
              aria-label="Last working date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <Input
              aria-label="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason for exit"
            />
            <Input
              aria-label="Gross settlement paise"
              inputMode="numeric"
              value={gross}
              onChange={(e) => setGross(e.target.value)}
            />
            <Input
              aria-label="Deductions paise"
              inputMode="numeric"
              value={deductions}
              onChange={(e) => setDeductions(e.target.value)}
            />
          </div>
          <Button
            disabled={!employeeId || !reason || create.isPending}
            onClick={() =>
              create.mutate({
                employeeId,
                lastWorkingDate: date,
                reason,
                clearances: checklist.map((department) => ({ department, cleared: false })),
                grossSettlementPaise: gross,
                deductionsPaise: deductions,
              })
            }
          >
            Create exit checklist
          </Button>
        </section>
      )}
      {exits.data?.map((r) => {
        const employee = r.employee as Record<string, unknown>;
        const clearances = r.clearances as Array<{
          department: string;
          cleared: boolean;
          note?: string;
        }>;
        return (
          <section key={String(r.id)} className="space-y-3 rounded border p-4">
            <h2 className="font-semibold">
              {String(employee.code)} · {String(employee.name)} · {String(r.status)}
            </h2>
            <p>
              Last day {String(r.lastWorkingDate)} · Gross {String(r.grossSettlementPaise)} paise ·
              Deductions {String(r.deductionsPaise)} · Net {String(r.netSettlementPaise)} paise
            </p>
            {r.status === 'DRAFT' && (
              <fieldset className="space-y-2">
                <legend>Clearance checklist</legend>
                {clearances.map((c, i) => (
                  <label key={c.department} className="flex gap-2">
                    <input
                      type="checkbox"
                      checked={c.cleared}
                      onChange={(e) => {
                        const next = clearances.map((x, j) =>
                          j === i ? { ...x, cleared: e.target.checked } : x,
                        );
                        update.mutate({
                          id: String(r.id),
                          expectedUpdatedAt: String(r.updatedAt),
                          values: {
                            lastWorkingDate: r.lastWorkingDate,
                            reason: r.reason,
                            clearances: next,
                            grossSettlementPaise: r.grossSettlementPaise,
                            deductionsPaise: r.deductionsPaise,
                            note: r.note,
                          },
                        });
                      }}
                    />
                    {c.department}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex gap-2">
              {r.status === 'DRAFT' && session.can('employees', 'edit') && (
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
              {r.status === 'SUBMITTED' && session.can('employees', 'approve') && (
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
              {r.status === 'APPROVED' && session.can('employees', 'edit') && (
                <Button
                  onClick={() =>
                    action.mutate({
                      id: String(r.id),
                      action: 'complete',
                      expectedUpdatedAt: String(r.updatedAt),
                    })
                  }
                >
                  Complete exit
                </Button>
              )}
            </div>
          </section>
        );
      })}
    </main>
  );
}
