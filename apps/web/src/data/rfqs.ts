import {
  type AddRfqLinesRequest,
  type AddRfqVendorsRequest,
  type AwardRfqRequest,
  type CreateQuotationRequest,
  type CreateRfqRequest,
  type RfqAvailableLine,
  type RfqDetail,
  type RfqReasonRequest,
  type RfqStatus,
  type RfqSummary,
  type RfqVendorOption,
  type UpdateQuotationRequest,
  type UpdateRfqRequest,
} from '@erp/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { downloadCsv } from '@/api/download';
import { invalidateIndents } from './indents';

/** Phase 11 calls: RFQs, quotations, the comparative statement and awards. Tests swap in fakes. */

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const enc = encodeURIComponent;
const query = (params: Record<string, string | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') q.set(k, v);
  const text = q.toString();
  return text ? `?${text}` : '';
};

export interface RfqListFilter {
  projectId?: string | undefined;
  status?: RfqStatus | undefined;
}

/** Quotation input without the RFQ's updatedAt (the hooks add it). */
export type QuotationInput = Omit<UpdateQuotationRequest, 'expectedUpdatedAt'>;

export interface RfqsClient {
  list(filter?: RfqListFilter): Promise<RfqSummary[]>;
  get(id: string): Promise<RfqDetail>;
  availableLines(projectId: string): Promise<RfqAvailableLine[]>;
  vendorOptions(): Promise<RfqVendorOption[]>;
  create(input: CreateRfqRequest): Promise<RfqSummary>;
  update(id: string, input: UpdateRfqRequest): Promise<RfqSummary>;
  addLines(id: string, input: AddRfqLinesRequest): Promise<RfqSummary>;
  removeLine(id: string, lineId: string, expectedUpdatedAt: string): Promise<RfqSummary>;
  addVendors(id: string, input: AddRfqVendorsRequest): Promise<RfqSummary>;
  removeVendor(id: string, vendorId: string, expectedUpdatedAt: string): Promise<RfqSummary>;
  send(id: string, expectedUpdatedAt: string): Promise<RfqSummary>;
  createQuotation(id: string, input: CreateQuotationRequest): Promise<RfqSummary>;
  updateQuotation(
    id: string,
    quotationId: string,
    input: UpdateQuotationRequest,
  ): Promise<RfqSummary>;
  deleteQuotation(id: string, quotationId: string, expectedUpdatedAt: string): Promise<RfqSummary>;
  award(id: string, input: AwardRfqRequest): Promise<RfqSummary>;
  revokeAward(id: string, input: RfqReasonRequest): Promise<RfqSummary>;
  cancel(id: string, input: RfqReasonRequest): Promise<RfqSummary>;
  remove(id: string): Promise<void>;
  exportCsv(filter?: RfqListFilter): Promise<void>;
  exportComparison(id: string, name: string): Promise<void>;
}

const path = (id: string) => `/rfqs/${enc(id)}`;
const send = (method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', p: string, body?: unknown) =>
  apiFetch(p, { method, ...(body === undefined ? {} : { body }), schema: as<RfqSummary>() });

export const httpRfqsClient: RfqsClient = {
  list: (filter) => apiFetch(`/rfqs${query({ ...filter })}`, { schema: list<RfqSummary>() }),
  get: (id) => apiFetch(path(id), { schema: as<RfqDetail>() }),
  availableLines: (projectId) =>
    apiFetch(`/rfqs/available-lines${query({ projectId })}`, {
      schema: list<RfqAvailableLine>(),
    }),
  vendorOptions: () => apiFetch('/rfqs/vendor-options', { schema: list<RfqVendorOption>() }),
  create: (input) => send('POST', '/rfqs', input),
  update: (id, input) => send('PATCH', path(id), input),
  addLines: (id, input) => send('POST', `${path(id)}/lines`, input),
  removeLine: (id, lineId, expectedUpdatedAt) =>
    send('DELETE', `${path(id)}/lines/${enc(lineId)}${query({ expectedUpdatedAt })}`),
  addVendors: (id, input) => send('POST', `${path(id)}/vendors`, input),
  removeVendor: (id, vendorId, expectedUpdatedAt) =>
    send('DELETE', `${path(id)}/vendors/${enc(vendorId)}${query({ expectedUpdatedAt })}`),
  send: (id, expectedUpdatedAt) => send('POST', `${path(id)}/send`, { expectedUpdatedAt }),
  createQuotation: (id, input) => send('POST', `${path(id)}/quotations`, input),
  updateQuotation: (id, quotationId, input) =>
    send('PUT', `${path(id)}/quotations/${enc(quotationId)}`, input),
  deleteQuotation: (id, quotationId, expectedUpdatedAt) =>
    send('DELETE', `${path(id)}/quotations/${enc(quotationId)}${query({ expectedUpdatedAt })}`),
  award: (id, input) => send('POST', `${path(id)}/award`, input),
  revokeAward: (id, input) => send('POST', `${path(id)}/revoke-award`, input),
  cancel: (id, input) => send('POST', `${path(id)}/cancel`, input),
  remove: (id) => apiFetch(path(id), { method: 'DELETE' }),
  exportCsv: (filter) => downloadCsv(`/rfqs/export${query({ ...filter })}`, 'rfqs.csv'),
  exportComparison: (id, name) => downloadCsv(`${path(id)}/export`, name),
};

let rfqs: RfqsClient = httpRfqsClient;
export const rfqsClient = (): RfqsClient => rfqs;
export function setRfqsClient(next: RfqsClient): void {
  rfqs = next;
}

export const rfqKeys = {
  all: ['rfqs'] as const,
  list: (filter: RfqListFilter = {}) =>
    ['rfqs', 'list', filter.projectId ?? 'all', filter.status ?? 'any'] as const,
  one: (id: string) => ['rfqs', 'one', id] as const,
  available: (projectId: string) => ['rfqs', 'available', projectId] as const,
  vendors: ['rfqs', 'vendor-options'] as const,
};

/** RFQ changes move which indent lines are free and the indents' "can cancel", so both refresh. */
export function invalidateRfqs(queryClient: QueryClient): Promise<unknown> {
  void invalidateIndents(queryClient);
  return queryClient.invalidateQueries({ queryKey: rfqKeys.all });
}

export function useRfqs(filter: RfqListFilter = {}, enabled = true) {
  return useQuery({
    queryKey: rfqKeys.list(filter),
    queryFn: () => rfqsClient().list(filter),
    enabled,
  });
}

export function useRfq(id: string, enabled = true) {
  return useQuery({
    queryKey: rfqKeys.one(id),
    queryFn: () => rfqsClient().get(id),
    enabled: enabled && id !== '',
  });
}

export function useAvailableRfqLines(projectId: string, enabled = true) {
  return useQuery({
    queryKey: rfqKeys.available(projectId),
    queryFn: () => rfqsClient().availableLines(projectId),
    enabled: enabled && projectId !== '',
  });
}

export function useRfqVendorOptions(enabled = true) {
  return useQuery({
    queryKey: rfqKeys.vendors,
    queryFn: () => rfqsClient().vendorOptions(),
    enabled,
  });
}

function useRfqMutation<TVars, TResult>(run: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => invalidateRfqs(queryClient) });
}

export const useCreateRfq = () =>
  useRfqMutation((input: CreateRfqRequest) => rfqsClient().create(input));
export const useUpdateRfq = () =>
  useRfqMutation((v: { id: string; input: UpdateRfqRequest }) =>
    rfqsClient().update(v.id, v.input),
  );
export const useAddRfqLines = () =>
  useRfqMutation((v: { id: string; input: AddRfqLinesRequest }) =>
    rfqsClient().addLines(v.id, v.input),
  );
export const useRemoveRfqLine = () =>
  useRfqMutation((v: { id: string; lineId: string; expectedUpdatedAt: string }) =>
    rfqsClient().removeLine(v.id, v.lineId, v.expectedUpdatedAt),
  );
export const useAddRfqVendors = () =>
  useRfqMutation((v: { id: string; input: AddRfqVendorsRequest }) =>
    rfqsClient().addVendors(v.id, v.input),
  );
export const useRemoveRfqVendor = () =>
  useRfqMutation((v: { id: string; vendorId: string; expectedUpdatedAt: string }) =>
    rfqsClient().removeVendor(v.id, v.vendorId, v.expectedUpdatedAt),
  );
export const useSendRfq = () =>
  useRfqMutation((v: { id: string; expectedUpdatedAt: string }) =>
    rfqsClient().send(v.id, v.expectedUpdatedAt),
  );
export const useSaveQuotation = () =>
  useRfqMutation(
    (v: {
      id: string;
      expectedUpdatedAt: string;
      quotationId: string | null;
      rfqVendorId: string;
      input: QuotationInput;
    }) =>
      v.quotationId
        ? rfqsClient().updateQuotation(v.id, v.quotationId, {
            ...v.input,
            expectedUpdatedAt: v.expectedUpdatedAt,
          })
        : rfqsClient().createQuotation(v.id, {
            ...v.input,
            rfqVendorId: v.rfqVendorId,
            expectedUpdatedAt: v.expectedUpdatedAt,
          }),
  );
export const useDeleteQuotation = () =>
  useRfqMutation((v: { id: string; quotationId: string; expectedUpdatedAt: string }) =>
    rfqsClient().deleteQuotation(v.id, v.quotationId, v.expectedUpdatedAt),
  );
export const useAwardRfq = () =>
  useRfqMutation((v: { id: string; input: AwardRfqRequest }) => rfqsClient().award(v.id, v.input));
export const useRevokeRfqAward = () =>
  useRfqMutation((v: { id: string; input: RfqReasonRequest }) =>
    rfqsClient().revokeAward(v.id, v.input),
  );
export const useCancelRfq = () =>
  useRfqMutation((v: { id: string; input: RfqReasonRequest }) =>
    rfqsClient().cancel(v.id, v.input),
  );
export const useDeleteRfq = () => useRfqMutation((id: string) => rfqsClient().remove(id));
