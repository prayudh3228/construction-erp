import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAddPolicy, usePayrollPolicies } from '@/data/payroll';

const blank = {
  effectiveFrom: new Date().toISOString().slice(0, 10),
  employeePfRateBp: 0,
  employeeEsiRateBp: 0,
  incomeTaxRateBp: 0,
  employerPfRateBp: 0,
  employerEsiRateBp: 0,
  professionalTaxMonthlyPaise: '0',
  incomeTaxMonthlyPaise: '0',
  note: 'Demo default; verify with the company CA before go-live.',
};
export function PayrollSettingsTab({ canEdit }: { canEdit: boolean }) {
  const q = usePayrollPolicies(true);
  const add = useAddPolicy();
  const [v, setV] = useState(blank);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- apply the demo form default when a policy exists
    if (q.data?.length && !v.note) setV({ ...blank, note: '' });
  }, [q.data, v.note]);
  const field = (key: keyof typeof blank, label: string, type = 'text') => (
    <label className="space-y-1 text-sm">
      {label}
      <Input
        type={type}
        value={v[key]}
        onChange={(e) =>
          setV({ ...v, [key]: type === 'number' ? Number(e.target.value) : e.target.value })
        }
      />
    </label>
  );
  return (
    <div className="space-y-4 rounded border p-4">
      <h2 className="text-lg font-semibold">Payroll statutory policy</h2>
      <p className="text-sm">
        Rates and thresholds are demo placeholders. Add a dated version; existing runs keep their
        policy snapshot. Verify with the company CA before go-live.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('effectiveFrom', 'Effective from', 'date')}
        {field('employeePfRateBp', 'Employee PF (basis points)', 'number')}
        {field('employeeEsiRateBp', 'Employee ESI (basis points)', 'number')}
        {field('incomeTaxRateBp', 'Income tax (basis points)', 'number')}
        {field('employerPfRateBp', 'Employer PF (basis points)', 'number')}
        {field('employerEsiRateBp', 'Employer ESI (basis points)', 'number')}
        {field('professionalTaxMonthlyPaise', 'Professional tax (monthly paise)')}
        {field('incomeTaxMonthlyPaise', 'Income tax flat amount (monthly paise)')}
        {field('note', 'Notes')}
      </div>
      {canEdit && (
        <Button disabled={add.isPending} onClick={() => add.mutate(v)}>
          Add dated policy version
        </Button>
      )}
      <div>
        {q.data?.map((p) => (
          <p key={String(p.id)}>
            {String(p.effectiveFrom).slice(0, 10)} · PF {String(p.employeePfRateBp)} bp · ESI{' '}
            {String(p.employeeEsiRateBp)} bp · {String(p.note ?? '')}
          </p>
        ))}
      </div>
    </div>
  );
}
