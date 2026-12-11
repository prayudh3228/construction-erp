import {
  type CreateInvoiceScan,
  type InvoiceScanSettingsView,
  type InvoiceScanView,
  type OcrLanguage,
  type UpdateInvoiceScanSettings,
  type InvoiceScanReview,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { type DocumentSummary } from '@erp/shared';

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const qs = (values: Record<string, string | undefined>) => {
  const q = new URLSearchParams();
  Object.entries(values).forEach(([k, v]) => {
    if (v) q.set(k, v);
  });
  return q.toString() ? `?${q}` : '';
};
const scanPath = (id: string) => `/invoice-scans/${encodeURIComponent(id)}`;
export const invoiceScansClient = {
  language: () => apiFetch('/invoice-scans/language', { schema: as<{ language: OcrLanguage }>() }),
  folders: (projectId: string) =>
    apiFetch(`/invoice-scans/folders${qs({ projectId })}`, {
      schema: list<{ id: string; name: string }>(),
    }),
  list: (projectId?: string) =>
    apiFetch(`/invoice-scans${qs({ projectId })}`, { schema: list<InvoiceScanView>() }),
  uploadFile: (projectId: string, folderId: string, file: File) =>
    apiFetch(
      `/invoice-scans/file${qs({ projectId, folderId, fileName: file.name, title: file.name, note: 'Uploaded from invoice scan capture' })}`,
      { method: 'POST', file, schema: as<DocumentSummary>() },
    ),
  create: (input: CreateInvoiceScan) =>
    apiFetch('/invoice-scans', { method: 'POST', body: input, schema: as<InvoiceScanView>() }),
  review: (id: string, expectedUpdatedAt: string, values: InvoiceScanReview) =>
    apiFetch(`${scanPath(id)}/review`, {
      method: 'PATCH',
      body: { expectedUpdatedAt, values },
      schema: as<InvoiceScanView>(),
    }),
  makeBillDraft: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`${scanPath(id)}/bill`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<InvoiceScanView>(),
    }),
  settings: () =>
    apiFetch('/admin/settings/invoice-scan', { schema: as<InvoiceScanSettingsView>() }),
  saveSettings: (input: UpdateInvoiceScanSettings) =>
    apiFetch('/admin/settings/invoice-scan', {
      method: 'PUT',
      body: input,
      schema: as<InvoiceScanSettingsView>(),
    }),
};
const listKey = ['invoice-scans'];
export function useInvoiceScans(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: [...listKey, projectId ?? 'all'],
    queryFn: () => invoiceScansClient.list(projectId),
    enabled,
  });
}
export function useInvoiceScanSettings(enabled = true) {
  return useQuery({
    queryKey: ['invoice-scan-settings'],
    queryFn: invoiceScansClient.settings,
    enabled,
  });
}
export function useInvoiceScanLanguage(enabled = true) {
  return useQuery({
    queryKey: ['invoice-scan-language'],
    queryFn: invoiceScansClient.language,
    enabled,
  });
}
function useMutateAndRefresh<TInput, TOutput>(mutationFn: (input: TInput) => Promise<TOutput>) {
  const q = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => q.invalidateQueries({ queryKey: listKey }) });
}
export const useUploadInvoiceFile = () =>
  useMutateAndRefresh(
    ({ projectId, folderId, file }: { projectId: string; folderId: string; file: File }) =>
      invoiceScansClient.uploadFile(projectId, folderId, file),
  );
export const useCreateInvoiceScan = () => useMutateAndRefresh(invoiceScansClient.create);
export const useReviewInvoiceScan = () =>
  useMutateAndRefresh(
    ({
      id,
      expectedUpdatedAt,
      values,
    }: {
      id: string;
      expectedUpdatedAt: string;
      values: InvoiceScanReview;
    }) => invoiceScansClient.review(id, expectedUpdatedAt, values),
  );
export const useMakeScanBillDraft = () =>
  useMutateAndRefresh(({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
    invoiceScansClient.makeBillDraft(id, expectedUpdatedAt),
  );
export function useSaveInvoiceScanSettings() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: invoiceScansClient.saveSettings,
    onSuccess: () => q.invalidateQueries({ queryKey: ['invoice-scan-settings'] }),
  });
}
export type InvoiceScanLanguage = OcrLanguage;
