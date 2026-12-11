import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/api/client';
import { z } from 'zod';

const item = z.custom<Record<string, unknown>>((v) => !!v && typeof v === 'object');
const list = z.array(item);
export type PolicyInput = {
  effectiveFrom: string;
  employeePfRateBp: number;
  employeeEsiRateBp: number;
  incomeTaxRateBp: number;
  employerPfRateBp: number;
  employerEsiRateBp: number;
  professionalTaxMonthlyPaise: string;
  incomeTaxMonthlyPaise: string;
  note?: string;
};
export type PayInput = {
  employeeId: string;
  effectiveFrom: string;
  monthlyGrossPaise: string;
  note?: string;
};
const key = ['payroll'] as const;
export const usePayrollPolicies = (admin = false) =>
  useQuery({
    queryKey: [...key, 'policies', admin],
    queryFn: () =>
      apiFetch(admin ? '/admin/settings/payroll' : '/payroll/policies', { schema: list }),
  });
export const usePayrollPay = () =>
  useQuery({
    queryKey: [...key, 'pay'],
    queryFn: () => apiFetch('/payroll/pay-versions', { schema: list }),
  });
export const usePayrollEmployees = () =>
  useQuery({
    queryKey: [...key, 'employees'],
    queryFn: () => apiFetch('/payroll/employees', { schema: list }),
  });
export const usePayrollRuns = () =>
  useQuery({
    queryKey: [...key, 'runs'],
    queryFn: () => apiFetch('/payroll/runs', { schema: list }),
  });
export const useAddPolicy = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (v: PolicyInput) =>
      apiFetch('/admin/settings/payroll', { method: 'POST', body: v, schema: item }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useAddEmployeePay = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (v: PayInput) =>
      apiFetch('/payroll/pay-versions', { method: 'POST', body: v, schema: item }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const useCreatePayrollRun = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (period: string) =>
      apiFetch('/payroll/runs', { method: 'POST', body: { period }, schema: item }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
export const usePayrollAction = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      expectedUpdatedAt,
    }: {
      id: string;
      action: 'submit' | 'approve' | 'paid';
      expectedUpdatedAt: string;
    }) =>
      apiFetch(`/payroll/runs/${id}/${action}`, {
        method: 'POST',
        body: { expectedUpdatedAt },
        schema: item,
      }),
    onSuccess: () => q.invalidateQueries({ queryKey: key }),
  });
};
