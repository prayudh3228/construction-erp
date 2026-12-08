import {
  type AddEstimateLinesRequest,
  type BudgetSummaryRow,
  type BudgetView,
  type CreateEstimateRequest,
  type EstimateDetail,
  type EstimateLineChangeResult,
  type EstimateSummary,
  type UpdateEstimateLineRequest,
  type UpdateEstimateRequest,
} from '@erp/shared';
import { type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { downloadCsv } from '@/api/download';

/** Phase 8 calls: estimate versions and the budget baseline. Tests swap in fakes. */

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

export interface EstimatesClient {
  /** A project's versions, newest first. */
  list(projectId: string): Promise<EstimateSummary[]>;
  get(id: string): Promise<EstimateDetail>;
  create(input: CreateEstimateRequest): Promise<EstimateSummary>;
  update(id: string, input: UpdateEstimateRequest): Promise<EstimateSummary>;
  addLines(id: string, input: AddEstimateLinesRequest): Promise<EstimateLineChangeResult>;
  updateLine(
    id: string,
    lineId: string,
    input: UpdateEstimateLineRequest,
  ): Promise<EstimateLineChangeResult>;
  removeLine(
    id: string,
    lineId: string,
    expectedUpdatedAt: string,
  ): Promise<EstimateLineChangeResult>;
  submit(id: string, expectedUpdatedAt: string): Promise<EstimateSummary>;
  withdraw(id: string, expectedUpdatedAt: string): Promise<EstimateSummary>;
  approve(id: string, expectedUpdatedAt: string, note?: string): Promise<EstimateSummary>;
  returnToDraft(id: string, expectedUpdatedAt: string, reason: string): Promise<EstimateSummary>;
  remove(id: string): Promise<void>;
  exportCsv(id: string): Promise<void>;
}

const path = (id: string) => `/estimates/${enc(id)}`;
const post = (p: string, body: unknown) =>
  apiFetch(p, { method: 'POST', body, schema: as<EstimateSummary>() });

export const httpEstimatesClient: EstimatesClient = {
  list: (projectId) =>
    apiFetch(`/estimates${query({ projectId })}`, { schema: list<EstimateSummary>() }),
  get: (id) => apiFetch(path(id), { schema: as<EstimateDetail>() }),
  create: (input) => post('/estimates', input),
  update: (id, input) =>
    apiFetch(path(id), { method: 'PATCH', body: input, schema: as<EstimateSummary>() }),
  addLines: (id, input) =>
    apiFetch(`${path(id)}/lines`, {
      method: 'POST',
      body: input,
      schema: as<EstimateLineChangeResult>(),
    }),
  updateLine: (id, lineId, input) =>
    apiFetch(`${path(id)}/lines/${enc(lineId)}`, {
      method: 'PATCH',
      body: input,
      schema: as<EstimateLineChangeResult>(),
    }),
  removeLine: (id, lineId, expectedUpdatedAt) =>
    apiFetch(`${path(id)}/lines/${enc(lineId)}${query({ expectedUpdatedAt })}`, {
      method: 'DELETE',
      schema: as<EstimateLineChangeResult>(),
    }),
  submit: (id, expectedUpdatedAt) => post(`${path(id)}/submit`, { expectedUpdatedAt }),
  withdraw: (id, expectedUpdatedAt) => post(`${path(id)}/withdraw`, { expectedUpdatedAt }),
  approve: (id, expectedUpdatedAt, note) =>
    post(`${path(id)}/approve`, { expectedUpdatedAt, ...(note ? { note } : {}) }),
  returnToDraft: (id, expectedUpdatedAt, reason) =>
    post(`${path(id)}/return`, { expectedUpdatedAt, reason }),
  remove: (id) => apiFetch(path(id), { method: 'DELETE' }),
  exportCsv: (id) => downloadCsv(`${path(id)}/export`, 'estimate.csv'),
};

let estimates: EstimatesClient = httpEstimatesClient;
export const estimatesClient = (): EstimatesClient => estimates;
export function setEstimatesClient(next: EstimatesClient): void {
  estimates = next;
}

export interface BudgetsClient {
  view(projectId: string, compareTo?: string): Promise<BudgetView>;
  summary(): Promise<BudgetSummaryRow[]>;
  exportCsv(projectId: string): Promise<void>;
}

export const httpBudgetsClient: BudgetsClient = {
  view: (projectId, compareTo) =>
    apiFetch(`/budgets${query({ projectId, compareTo })}`, { schema: as<BudgetView>() }),
  summary: () => apiFetch('/budgets/summary', { schema: list<BudgetSummaryRow>() }),
  exportCsv: (projectId) => downloadCsv(`/budgets/export${query({ projectId })}`, 'budget.csv'),
};

let budgets: BudgetsClient = httpBudgetsClient;
export const budgetsClient = (): BudgetsClient => budgets;
export function setBudgetsClient(next: BudgetsClient): void {
  budgets = next;
}

export const estimateKeys = {
  list: (projectId: string) => ['estimates', 'list', projectId] as const,
  one: (id: string) => ['estimates', 'one', id] as const,
  budget: (projectId: string, compareTo: string) =>
    ['budgets', 'view', projectId, compareTo] as const,
  budgetSummary: ['budgets', 'summary'] as const,
};

/** Any estimate change can change the budget too (an approval does), so both are refreshed. */
export function invalidateEstimates(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['estimates'] }),
    queryClient.invalidateQueries({ queryKey: ['budgets'] }),
  ]);
}
