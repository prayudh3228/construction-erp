import {
  type AccountsSettingsView,
  type BillMatchOptions,
  type CreatePayment,
  type CreateVendorBill,
  type PaymentView,
  type VendorBillView,
  type UpdateAccountsSettings,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const qs = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v) search.set(k, v);
  });
  const value = search.toString();
  return value ? `?${value}` : '';
};
const billPath = (id: string) => `/vendor-bills/${encodeURIComponent(id)}`;
const paymentPath = (id: string) => `/payments/${encodeURIComponent(id)}`;

export const accountsClient = {
  bills: (projectId?: string) =>
    apiFetch(`/vendor-bills${qs({ projectId })}`, { schema: list<VendorBillView>() }),
  billOptions: (projectId?: string) =>
    apiFetch(`/vendor-bills/match-options${qs({ projectId })}`, { schema: as<BillMatchOptions>() }),
  createBill: (input: CreateVendorBill) =>
    apiFetch('/vendor-bills', { method: 'POST', body: input, schema: as<VendorBillView>() }),
  updateBill: (id: string, expectedUpdatedAt: string, values: CreateVendorBill) =>
    apiFetch(`/vendor-bills/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { expectedUpdatedAt, values },
      schema: as<VendorBillView>(),
    }),
  submitBill: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`${billPath(id)}/submit`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<VendorBillView>(),
    }),
  approveBill: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`${billPath(id)}/approve`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<VendorBillView>(),
    }),
  returnBill: (id: string, expectedUpdatedAt: string, note: string) =>
    apiFetch(`${billPath(id)}/return`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<VendorBillView>(),
    }),
  payments: (projectId?: string) =>
    apiFetch(`/payments${qs({ projectId })}`, { schema: list<PaymentView>() }),
  paymentMethods: () =>
    apiFetch('/payments/methods', { schema: list<{ key: string; label: string }>() }),
  accountsSettings: () =>
    apiFetch('/admin/settings/bills-payments', { schema: as<AccountsSettingsView>() }),
  saveAccountsSettings: (input: UpdateAccountsSettings) =>
    apiFetch('/admin/settings/bills-payments', {
      method: 'PUT',
      body: input,
      schema: as<AccountsSettingsView>(),
    }),
  createPayment: (input: CreatePayment) =>
    apiFetch('/payments', { method: 'POST', body: input, schema: as<PaymentView>() }),
  updatePayment: (id: string, expectedUpdatedAt: string, values: CreatePayment) =>
    apiFetch(`/payments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { expectedUpdatedAt, values },
      schema: as<PaymentView>(),
    }),
  submitPayment: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`${paymentPath(id)}/submit`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<PaymentView>(),
    }),
  approvePayment: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`${paymentPath(id)}/approve`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<PaymentView>(),
    }),
  returnPayment: (id: string, expectedUpdatedAt: string, note: string) =>
    apiFetch(`${paymentPath(id)}/return`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<PaymentView>(),
    }),
  markPaid: (id: string, expectedUpdatedAt: string, note: string) =>
    apiFetch(`${paymentPath(id)}/paid`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<PaymentView>(),
    }),
};

const keys = {
  all: ['accounts'] as const,
  bills: (projectId?: string) => ['accounts', 'bills', projectId ?? 'all'] as const,
  options: (projectId?: string) => ['accounts', 'bill-options', projectId ?? 'all'] as const,
  payments: (projectId?: string) => ['accounts', 'payments', projectId ?? 'all'] as const,
  paymentMethods: ['accounts', 'payment-methods'] as const,
  settings: ['settings', 'bills-payments'] as const,
};
export function useVendorBills(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: keys.bills(projectId),
    queryFn: () => accountsClient.bills(projectId),
    enabled,
  });
}
export function useBillMatchOptions(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: keys.options(projectId),
    queryFn: () => accountsClient.billOptions(projectId),
    enabled,
  });
}
export function usePayments(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: keys.payments(projectId),
    queryFn: () => accountsClient.payments(projectId),
    enabled,
  });
}
export function usePaymentMethods(enabled = true) {
  return useQuery({
    queryKey: keys.paymentMethods,
    queryFn: accountsClient.paymentMethods,
    enabled,
  });
}
export function useAccountsSettings(enabled = true) {
  return useQuery({ queryKey: keys.settings, queryFn: accountsClient.accountsSettings, enabled });
}
export function useSaveAccountsSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: accountsClient.saveAccountsSettings,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.settings }),
        client.invalidateQueries({ queryKey: keys.paymentMethods }),
      ]);
    },
  });
}
function useAccountsMutation<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.all });
    },
  });
}
export function useCreateVendorBill() {
  return useAccountsMutation(accountsClient.createBill);
}
export function useUpdateVendorBill() {
  return useAccountsMutation(
    ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: CreateVendorBill;
    }) => accountsClient.updateBill(id, expectedUpdatedAt, values),
  );
}
export function useSubmitVendorBill() {
  return useAccountsMutation(
    ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      accountsClient.submitBill(id, expectedUpdatedAt),
  );
}
export function useApproveVendorBill() {
  return useAccountsMutation(
    ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      accountsClient.approveBill(id, expectedUpdatedAt),
  );
}
export function useReturnVendorBill() {
  return useAccountsMutation(
    ({ id, expectedUpdatedAt, note }: { id: string; expectedUpdatedAt: string; note: string }) =>
      accountsClient.returnBill(id, expectedUpdatedAt, note),
  );
}
export function useCreatePayment() {
  return useAccountsMutation(accountsClient.createPayment);
}
export function useUpdatePayment() {
  return useAccountsMutation(
    ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: CreatePayment;
    }) => accountsClient.updatePayment(id, expectedUpdatedAt, values),
  );
}
export function useSubmitPayment() {
  return useAccountsMutation(
    ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      accountsClient.submitPayment(id, expectedUpdatedAt),
  );
}
export function useApprovePayment() {
  return useAccountsMutation(
    ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      accountsClient.approvePayment(id, expectedUpdatedAt),
  );
}
export function useReturnPayment() {
  return useAccountsMutation(
    ({ id, expectedUpdatedAt, note }: { id: string; expectedUpdatedAt: string; note: string }) =>
      accountsClient.returnPayment(id, expectedUpdatedAt, note),
  );
}
export function useMarkPaymentPaid() {
  return useAccountsMutation(
    ({ id, expectedUpdatedAt, note }: { id: string; expectedUpdatedAt: string; note: string }) =>
      accountsClient.markPaid(id, expectedUpdatedAt, note),
  );
}
