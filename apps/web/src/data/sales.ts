import {
  type SalesBookingInput,
  type SalesBookingView,
  type SalesCollectionInput,
  type SalesLeadInput,
  type SalesLeadView,
  type SalesInvoiceInput,
  type SalesInvoiceView,
  type SalesSettings,
  type SalesUnitInput,
  type SalesUnitView,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const as = <T>() => z.custom<T>((value) => typeof value === 'object' && value !== null);
const list = <T>() => z.custom<T[]>((value) => Array.isArray(value));
const keys = ['sales'] as const;
const query = (projectId?: string) =>
  projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';

export const useSalesSettings = (admin = false) =>
  useQuery({
    queryKey: [...keys, 'settings', admin],
    queryFn: () =>
      apiFetch(`/admin/settings/sales`, {
        schema: as<SalesSettings & { updatedAt: string; updatedByName: string | null }>(),
      }),
    enabled: admin,
  });
export const useSalesOptions = () =>
  useQuery({
    queryKey: [...keys, 'options'],
    queryFn: () =>
      apiFetch('/sales/settings', {
        schema: as<SalesSettings & { updatedAt: string; updatedByName: string | null }>(),
      }),
  });
export const useSaveSalesSettings = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (value: SalesSettings) =>
      apiFetch('/admin/settings/sales', {
        method: 'PUT',
        body: value,
        schema: as<SalesSettings & { updatedAt: string; updatedByName: string | null }>(),
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: keys });
    },
  });
};

export const useSalesLeads = (projectId?: string) =>
  useQuery({
    queryKey: [...keys, 'leads', projectId],
    queryFn: () => apiFetch(`/sales/leads${query(projectId)}`, { schema: list<SalesLeadView>() }),
  });
export const useSalesUnits = (projectId?: string) =>
  useQuery({
    queryKey: [...keys, 'units', projectId],
    queryFn: () => apiFetch(`/sales/units${query(projectId)}`, { schema: list<SalesUnitView>() }),
  });
export const useSalesBookings = (projectId?: string) =>
  useQuery({
    queryKey: [...keys, 'bookings', projectId],
    queryFn: () =>
      apiFetch(`/sales/bookings${query(projectId)}`, { schema: list<SalesBookingView>() }),
  });

export const useSalesInvoiceRates = (date: string) =>
  useQuery({
    queryKey: [...keys, 'gst-rates', date],
    queryFn: () =>
      apiFetch(`/sales/gst-rates?date=${encodeURIComponent(date)}`, {
        schema: z.object({
          issueDate: z.string(),
          ratesBp: z.array(z.number()),
          source: z.string(),
        }),
      }),
    enabled: !!date,
  });

function useSalesMutation<TInput, TOutput>(path: string, method: 'POST' | 'PUT') {
  const q = useQueryClient();
  return useMutation({
    mutationFn: (body: TInput) => apiFetch(path, { method, body, schema: as<TOutput>() }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: keys });
    },
  });
}
export const useCreateSalesLead = () =>
  useSalesMutation<SalesLeadInput, SalesLeadView>('/sales/leads', 'POST');
export const useUpdateSalesLead = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: Record<string, unknown>;
    }) =>
      apiFetch(`/sales/leads/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: { ...values, expectedUpdatedAt },
        schema: as<SalesLeadView>(),
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: keys });
    },
  });
};
export const useCreateSalesUnit = () =>
  useSalesMutation<SalesUnitInput, SalesUnitView>('/sales/units', 'POST');
export const useUpdateSalesUnit = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: Record<string, unknown>;
    }) =>
      apiFetch(`/sales/units/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: { ...values, expectedUpdatedAt },
        schema: as<SalesUnitView>(),
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: keys });
    },
  });
};
export const useCreateSalesBooking = () =>
  useSalesMutation<SalesBookingInput, SalesBookingView>('/sales/bookings', 'POST');
export const useSalesBookingAction = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      expectedUpdatedAt,
      note,
    }: {
      id: string;
      action: 'confirm' | 'cancel';
      expectedUpdatedAt: string;
      note?: string;
    }) =>
      apiFetch(`/sales/bookings/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        body: { expectedUpdatedAt, note },
        schema: as<SalesBookingView>(),
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: keys });
    },
  });
};
export const useSalesCollection = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: SalesCollectionInput }) =>
      apiFetch(`/sales/bookings/${encodeURIComponent(id)}/collections`, {
        method: 'POST',
        body: values,
        schema: as<SalesBookingView>(),
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: keys });
    },
  });
};

export const useIssueSalesInvoice = () => {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: SalesInvoiceInput }) =>
      apiFetch(`/sales/bookings/${encodeURIComponent(id)}/invoice`, {
        method: 'POST',
        body: values,
        schema: as<SalesInvoiceView>(),
      }),
    onSuccess: async () => {
      await q.invalidateQueries({ queryKey: keys });
    },
  });
};
