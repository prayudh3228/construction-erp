import {
  type AcknowledgePoRequest,
  type AddPoLinesFromAwardsRequest,
  type AddPoLinesFromIndentRequest,
  type AddPoLinesRequest,
  type CreateGstRateVersionRequest,
  type CreatePoRequest,
  type GstRateVersionView,
  type IssuePoRequest,
  type OrderableAwardView,
  type OrderableIndentView,
  type PoDetail,
  type PoLineChangeResult,
  type PoStatus,
  type PoSummary,
  type ReschedulePoRequest,
  type UpdatePoLineRequest,
  type UpdatePoRequest,
} from '@erp/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { downloadCsv } from '@/api/download';
import { indentKeys } from './indents';

/** Phase 12 calls: purchase orders and the dated GST rate lists. Tests swap in fakes. */

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const enc = encodeURIComponent;
const query = (params: Record<string, string | boolean | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    q.set(k, String(v));
  }
  const text = q.toString();
  return text ? `?${text}` : '';
};

export interface PoListFilter {
  projectId?: string | undefined;
  vendorId?: string | undefined;
  status?: PoStatus | undefined;
  /** Only approved or sent orders past their expected delivery date. */
  overdue?: boolean | undefined;
}

export interface PurchaseOrdersClient {
  /** Newest first; every visible project when no project is given. */
  list(filter?: PoListFilter): Promise<PoSummary[]>;
  get(id: string): Promise<PoDetail>;
  create(input: CreatePoRequest): Promise<PoSummary>;
  update(id: string, input: UpdatePoRequest): Promise<PoSummary>;
  addLines(id: string, input: AddPoLinesRequest): Promise<PoLineChangeResult>;
  addFromIndent(id: string, input: AddPoLinesFromIndentRequest): Promise<PoLineChangeResult>;
  addFromAwards(id: string, input: AddPoLinesFromAwardsRequest): Promise<PoLineChangeResult>;
  updateLine(id: string, lineId: string, input: UpdatePoLineRequest): Promise<PoLineChangeResult>;
  removeLine(id: string, lineId: string, expectedUpdatedAt: string): Promise<PoLineChangeResult>;
  submit(id: string, expectedUpdatedAt: string, overBudgetReason?: string): Promise<PoSummary>;
  withdraw(id: string, expectedUpdatedAt: string): Promise<PoSummary>;
  approve(id: string, expectedUpdatedAt: string, note?: string): Promise<PoSummary>;
  returnToDraft(id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary>;
  reject(id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary>;
  issue(id: string, input: IssuePoRequest): Promise<PoSummary>;
  acknowledge(id: string, input: AcknowledgePoRequest): Promise<PoSummary>;
  reschedule(id: string, input: ReschedulePoRequest): Promise<PoSummary>;
  revise(id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary>;
  close(id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary>;
  cancel(id: string, expectedUpdatedAt: string, reason: string): Promise<PoSummary>;
  remove(id: string, expectedUpdatedAt: string): Promise<void>;
  exportCsv(filter?: PoListFilter): Promise<void>;
  /** Approved indents of a project with lines still open to order. */
  orderableIndents(projectId: string): Promise<OrderableIndentView[]>;
  orderableAwards(id: string): Promise<OrderableAwardView[]>;
  listGstRates(): Promise<GstRateVersionView[]>;
  addGstRates(input: CreateGstRateVersionRequest): Promise<GstRateVersionView[]>;
  deleteGstRates(id: string): Promise<GstRateVersionView[]>;
}

const path = (id: string) => `/purchase-orders/${enc(id)}`;
const post = (p: string, body: unknown) =>
  apiFetch(p, { method: 'POST', body, schema: as<PoSummary>() });

export const httpPurchaseOrdersClient: PurchaseOrdersClient = {
  list: (filter) =>
    apiFetch(`/purchase-orders${query({ ...filter })}`, { schema: list<PoSummary>() }),
  get: (id) => apiFetch(path(id), { schema: as<PoDetail>() }),
  create: (input) => post('/purchase-orders', input),
  update: (id, input) =>
    apiFetch(path(id), { method: 'PATCH', body: input, schema: as<PoSummary>() }),
  addLines: (id, input) =>
    apiFetch(`${path(id)}/lines`, {
      method: 'POST',
      body: input,
      schema: as<PoLineChangeResult>(),
    }),
  addFromIndent: (id, input) =>
    apiFetch(`${path(id)}/lines/from-indent`, {
      method: 'POST',
      body: input,
      schema: as<PoLineChangeResult>(),
    }),
  addFromAwards: (id, input) =>
    apiFetch(`${path(id)}/lines/from-awards`, {
      method: 'POST',
      body: input,
      schema: as<PoLineChangeResult>(),
    }),
  updateLine: (id, lineId, input) =>
    apiFetch(`${path(id)}/lines/${enc(lineId)}`, {
      method: 'PATCH',
      body: input,
      schema: as<PoLineChangeResult>(),
    }),
  removeLine: (id, lineId, expectedUpdatedAt) =>
    apiFetch(`${path(id)}/lines/${enc(lineId)}${query({ expectedUpdatedAt })}`, {
      method: 'DELETE',
      schema: as<PoLineChangeResult>(),
    }),
  submit: (id, expectedUpdatedAt, overBudgetReason) =>
    post(`${path(id)}/submit`, {
      expectedUpdatedAt,
      ...(overBudgetReason ? { overBudgetReason } : {}),
    }),
  withdraw: (id, expectedUpdatedAt) => post(`${path(id)}/withdraw`, { expectedUpdatedAt }),
  approve: (id, expectedUpdatedAt, note) =>
    post(`${path(id)}/approve`, { expectedUpdatedAt, ...(note ? { note } : {}) }),
  returnToDraft: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/return`, { expectedUpdatedAt, reason }),
  reject: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/reject`, { expectedUpdatedAt, reason }),
  issue: (id, input) => post(`${path(id)}/issue`, input),
  acknowledge: (id, input) => post(`${path(id)}/acknowledge`, input),
  reschedule: (id, input) => post(`${path(id)}/reschedule`, input),
  revise: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/revise`, { expectedUpdatedAt, reason }),
  close: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/close`, { expectedUpdatedAt, reason }),
  cancel: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/cancel`, { expectedUpdatedAt, reason }),
  remove: (id, expectedUpdatedAt) =>
    apiFetch(`${path(id)}${query({ expectedUpdatedAt })}`, { method: 'DELETE' }),
  exportCsv: (filter) =>
    downloadCsv(`/purchase-orders/export${query({ ...filter })}`, 'purchase-orders.csv'),
  orderableIndents: (projectId) =>
    apiFetch(`/purchase-orders/orderable-indents${query({ projectId })}`, {
      schema: list<OrderableIndentView>(),
    }),
  orderableAwards: (id) =>
    apiFetch(`${path(id)}/orderable-awards`, { schema: list<OrderableAwardView>() }),
  listGstRates: () => apiFetch('/admin/settings/gst-rates', { schema: list<GstRateVersionView>() }),
  addGstRates: (input) =>
    apiFetch('/admin/settings/gst-rates', {
      method: 'POST',
      body: input,
      schema: list<GstRateVersionView>(),
    }),
  deleteGstRates: (id) =>
    apiFetch(`/admin/settings/gst-rates/${enc(id)}`, {
      method: 'DELETE',
      schema: list<GstRateVersionView>(),
    }),
};

let orders: PurchaseOrdersClient = httpPurchaseOrdersClient;
export const purchaseOrdersClient = (): PurchaseOrdersClient => orders;
export function setPurchaseOrdersClient(next: PurchaseOrdersClient): void {
  orders = next;
}

export const poKeys = {
  all: ['purchase-orders'] as const,
  list: (filter: PoListFilter = {}) =>
    [
      'purchase-orders',
      'list',
      filter.projectId ?? 'all',
      filter.vendorId ?? 'any',
      filter.status ?? 'any',
      filter.overdue ? 'overdue' : 'all-dates',
    ] as const,
  one: (id: string) => ['purchase-orders', 'one', id] as const,
  orderable: (projectId: string) => ['purchase-orders', 'orderable', projectId] as const,
  awards: (id: string) => ['purchase-orders', 'awards', id] as const,
  gstRates: ['purchase', 'gst-rates'] as const,
};

/**
 * Any order change can move other orders' budget checks, and what indents have open, so the
 * order lists and details and the indents refresh.
 */
export function invalidatePurchaseOrders(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: poKeys.all }),
    queryClient.invalidateQueries({ queryKey: indentKeys.all }),
  ]);
}

export function usePurchaseOrders(filter: PoListFilter = {}, enabled = true) {
  return useQuery({
    queryKey: poKeys.list(filter),
    queryFn: () => purchaseOrdersClient().list(filter),
    enabled,
  });
}

export function usePurchaseOrder(id: string, enabled = true) {
  return useQuery({
    queryKey: poKeys.one(id),
    queryFn: () => purchaseOrdersClient().get(id),
    enabled: enabled && id !== '',
  });
}

export function useOrderableIndents(projectId: string, enabled = true) {
  return useQuery({
    queryKey: poKeys.orderable(projectId),
    queryFn: () => purchaseOrdersClient().orderableIndents(projectId),
    enabled: enabled && projectId !== '',
  });
}

export function useOrderableAwards(id: string) {
  return useQuery({
    queryKey: poKeys.awards(id),
    queryFn: () => purchaseOrdersClient().orderableAwards(id),
  });
}

export function useGstRates(enabled = true) {
  return useQuery({
    queryKey: poKeys.gstRates,
    queryFn: () => purchaseOrdersClient().listGstRates(),
    enabled,
  });
}

/** One mutation that refreshes the order lists and details when it settles. */
function usePoMutation<TVars, TResult>(run: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => invalidatePurchaseOrders(queryClient),
  });
}

type Stamped = { id: string; expectedUpdatedAt: string };
type Reasoned = Stamped & { reason: string };

export const useCreatePo = () =>
  usePoMutation((input: CreatePoRequest) => purchaseOrdersClient().create(input));
export const useUpdatePo = () =>
  usePoMutation((v: { id: string; input: UpdatePoRequest }) =>
    purchaseOrdersClient().update(v.id, v.input),
  );
export const useAddPoLines = () =>
  usePoMutation((v: { id: string; input: AddPoLinesRequest }) =>
    purchaseOrdersClient().addLines(v.id, v.input),
  );
export const useAddPoLinesFromIndent = () =>
  usePoMutation((v: { id: string; input: AddPoLinesFromIndentRequest }) =>
    purchaseOrdersClient().addFromIndent(v.id, v.input),
  );
export const useUpdatePoLine = () =>
  usePoMutation((v: { id: string; lineId: string; input: UpdatePoLineRequest }) =>
    purchaseOrdersClient().updateLine(v.id, v.lineId, v.input),
  );
export const useRemovePoLine = () =>
  usePoMutation((v: Stamped & { lineId: string }) =>
    purchaseOrdersClient().removeLine(v.id, v.lineId, v.expectedUpdatedAt),
  );
export const useSubmitPo = () =>
  usePoMutation((v: Stamped & { overBudgetReason?: string }) =>
    purchaseOrdersClient().submit(v.id, v.expectedUpdatedAt, v.overBudgetReason),
  );
export const useWithdrawPo = () =>
  usePoMutation((v: Stamped) => purchaseOrdersClient().withdraw(v.id, v.expectedUpdatedAt));
export const useApprovePo = () =>
  usePoMutation((v: Stamped & { note?: string }) =>
    purchaseOrdersClient().approve(v.id, v.expectedUpdatedAt, v.note),
  );
export const useReturnPo = () =>
  usePoMutation((v: Reasoned) =>
    purchaseOrdersClient().returnToDraft(v.id, v.expectedUpdatedAt, v.reason),
  );
export const useRejectPo = () =>
  usePoMutation((v: Reasoned) =>
    purchaseOrdersClient().reject(v.id, v.expectedUpdatedAt, v.reason),
  );
export const useIssuePo = () =>
  usePoMutation((v: { id: string; input: IssuePoRequest }) =>
    purchaseOrdersClient().issue(v.id, v.input),
  );
export const useAcknowledgePo = () =>
  usePoMutation((v: { id: string; input: AcknowledgePoRequest }) =>
    purchaseOrdersClient().acknowledge(v.id, v.input),
  );
export const useReschedulePo = () =>
  usePoMutation((v: { id: string; input: ReschedulePoRequest }) =>
    purchaseOrdersClient().reschedule(v.id, v.input),
  );
export const useRevisePo = () =>
  usePoMutation((v: Reasoned) =>
    purchaseOrdersClient().revise(v.id, v.expectedUpdatedAt, v.reason),
  );
export const useClosePo = () =>
  usePoMutation((v: Reasoned) => purchaseOrdersClient().close(v.id, v.expectedUpdatedAt, v.reason));
export const useCancelPo = () =>
  usePoMutation((v: Reasoned) =>
    purchaseOrdersClient().cancel(v.id, v.expectedUpdatedAt, v.reason),
  );
export const useDeletePo = () =>
  usePoMutation((v: { id: string; expectedUpdatedAt: string }) =>
    purchaseOrdersClient().remove(v.id, v.expectedUpdatedAt),
  );

/** The GST rate lists change from Admin > Settings; open orders read the list in force. */
export function useSaveGstRates() {
  const queryClient = useQueryClient();
  const saved = (rows: GstRateVersionView[]) => {
    queryClient.setQueryData(poKeys.gstRates, rows);
    return queryClient.invalidateQueries({ queryKey: poKeys.all });
  };
  return {
    add: useMutation({
      mutationFn: (input: CreateGstRateVersionRequest) => purchaseOrdersClient().addGstRates(input),
      onSuccess: saved,
    }),
    remove: useMutation({
      mutationFn: (id: string) => purchaseOrdersClient().deleteGstRates(id),
      onSuccess: saved,
    }),
  };
}
