import { useState } from 'react';
import { usePageTitle } from '@/app/page-title';
import { useSession } from '@/app/auth';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  useAddEmployeePay,
  useCreatePayrollRun,
  usePayrollAction,
  usePayrollEmployees,
  usePayrollPay,
  usePayrollPolicies,
  usePayrollRuns,
} from '@/data/payroll';

export function PayrollPage() {
  usePageTitle('Payroll');
  const session = useSession();
  const runs = usePayrollRuns();
  const pay = usePayrollPay();
  const policies = usePayrollPolicies();
  const employees = usePayrollEmployees();
  const create = useCreatePayrollRun();
  const addPay = useAddEmployeePay();
  const act = usePayrollAction();
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [employeeId, setEmployeeId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [salary, setSalary] = useState('');
  if (!session?.can('payroll', 'view'))
    return <p className="p-6">You do not have access to payroll.</p>;
  return (
    <main className="space-y-6 p-6">
      <PageHeader
        title="Payroll"
        description="Calculate monthly demo payroll from effective pay, attendance and the dated statutory policy. All amounts are stored in paise."
      />
      <section className="space-y-3 rounded border p-4">
        <h2 className="text-lg font-semibold">Calculate a monthly run</h2>
        <div className="flex gap-3">
          <Input
            aria-label="Payroll period"
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          />
          <Button
            disabled={!session.can('payroll', 'create') || create.isPending}
            onClick={() => create.mutate(period)}
          >
            Calculate draft
          </Button>
        </div>
      </section>
      {runs.data?.map((r) => (
        <section key={String(r.id)} className="space-y-3 rounded border p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">
              {String(r.period)} · {String(r.status).toUpperCase()}
            </h2>
            <div className="text-sm">
              {String(r.employeeCount)} employees · Net ₹
              {(Number(r.netPaise) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
            </div>
          </div>
          <div className="flex gap-2">
            {r.status === 'draft' && session.can('payroll', 'edit') && (
              <Button
                onClick={() =>
                  act.mutate({
                    id: String(r.id),
                    action: 'submit',
                    expectedUpdatedAt: String(r.updatedAt),
                  })
                }
              >
                Submit
              </Button>
            )}
            {r.status === 'submitted' && session.can('payroll', 'approve') && (
              <Button
                onClick={() =>
                  act.mutate({
                    id: String(r.id),
                    action: 'approve',
                    expectedUpdatedAt: String(r.updatedAt),
                  })
                }
              >
                Approve
              </Button>
            )}
            {r.status === 'approved' && session.can('payroll', 'edit') && (
              <Button
                onClick={() =>
                  act.mutate({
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
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Payable days</th>
                  <th>Gross paise</th>
                  <th>Deductions paise</th>
                  <th>Net paise</th>
                </tr>
              </thead>
              <tbody>
                {(r.slips as Array<Record<string, unknown>>).map((s) => (
                  <tr key={String(s.id)}>
                    <td>
                      {String(s.employeeCode)} · {String(s.employeeName)}
                    </td>
                    <td>
                      {String(s.payableDays)} / {String(s.calendarDays)}
                    </td>
                    <td>{String(s.grossPaise)}</td>
                    <td>
                      {[
                        s.employeePfPaise,
                        s.employeeEsiPaise,
                        s.professionalTaxPaise,
                        s.incomeTaxPaise,
                      ]
                        .map(String)
                        .join(' + ')}
                    </td>
                    <td>{String(s.netPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {session.can('payroll', 'edit') && (
        <section className="space-y-3 rounded border p-4">
          <h2 className="text-lg font-semibold">Add dated salary</h2>
          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Employee"
              className="rounded border p-2"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
            >
              <option value="">Select employee</option>
              {employees.data?.map((e) => (
                <option key={String(e.id)} value={String(e.id)}>
                  {String(e.code)} · {String(e.name)}
                </option>
              ))}
            </select>
            <Input
              aria-label="Effective from"
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
            <Input
              aria-label="Monthly gross paise"
              inputMode="numeric"
              value={salary}
              onChange={(e) => setSalary(e.target.value)}
              placeholder="Gross monthly paise"
            />
            <Button
              disabled={!employeeId || !salary || addPay.isPending}
              onClick={() =>
                addPay.mutate({ employeeId, effectiveFrom, monthlyGrossPaise: salary })
              }
            >
              Save salary version
            </Button>
          </div>
        </section>
      )}
      <section className="rounded border p-4">
        <h2 className="mb-2 text-lg font-semibold">Effective salary records</h2>
        {pay.data?.map((p) => {
          const emp = p.employee as Record<string, unknown>;
          return (
            <p key={String(p.id)}>
              {String(emp.code)} {String(emp.name)} · {String(p.effectiveFrom).slice(0, 10)} ·{' '}
              {String(p.monthlyGrossPaise)} paise/month
            </p>
          );
        })}
      </section>
      <section className="rounded border p-4">
        <h2 className="mb-2 text-lg font-semibold">Applicable policy versions</h2>
        {policies.data?.map((p) => (
          <p key={String(p.id)}>
            {String(p.effectiveFrom).slice(0, 10)} · employee PF {String(p.employeePfRateBp)} bp ·
            employee ESI {String(p.employeeEsiRateBp)} bp · {String(p.note ?? '')}
          </p>
        ))}
      </section>
    </main>
  );
}
