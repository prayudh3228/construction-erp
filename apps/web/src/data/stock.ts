import {
  type CreateGoodsReceiptRequest,
  type GoodsReceiptView,
  type OrderableStockLineView,
  type StockBalanceView,
  type StockLocationView,
  type CreateStockIssue,
  type CreateStockTransfer,
  type StockIssueView,
  type StockTransferView,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const q = (projectId?: string) => (projectId ? `?projectId=${encodeURIComponent(projectId)}` : '');

export const stockClient = {
  locations: (projectId?: string) =>
    apiFetch(`/stock/locations${q(projectId)}`, { schema: list<StockLocationView>() }),
  receipts: (projectId?: string) =>
    apiFetch(`/stock/receipts${q(projectId)}`, { schema: list<GoodsReceiptView>() }),
  issues: (projectId?: string) =>
    apiFetch(`/stock/issues${q(projectId)}`, { schema: list<StockIssueView>() }),
  transfers: (projectId?: string) =>
    apiFetch(`/stock/transfers${q(projectId)}`, { schema: list<StockTransferView>() }),
  orderLines: (projectId?: string) =>
    apiFetch(`/stock/order-lines${q(projectId)}`, { schema: list<OrderableStockLineView>() }),
  balances: (projectId?: string) =>
    apiFetch(`/stock/balances${q(projectId)}`, { schema: list<StockBalanceView>() }),
  createReceipt: (input: CreateGoodsReceiptRequest) =>
    apiFetch('/stock/receipts', { method: 'POST', body: input, schema: as<GoodsReceiptView>() }),
  createLocation: (input: { projectId: string; code: string; name: string }) =>
    apiFetch('/stock/locations', { method: 'POST', body: input, schema: as<StockLocationView>() }),
  postReceipt: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`/stock/receipts/${encodeURIComponent(id)}/post`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<GoodsReceiptView>(),
    }),
  createIssue: (input: CreateStockIssue) =>
    apiFetch('/stock/issues', { method: 'POST', body: input, schema: as<StockIssueView>() }),
  postIssue: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`/stock/issues/${encodeURIComponent(id)}/post`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<StockIssueView>(),
    }),
  createTransfer: (input: CreateStockTransfer) =>
    apiFetch('/stock/transfers', { method: 'POST', body: input, schema: as<StockTransferView>() }),
  postTransfer: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`/stock/transfers/${encodeURIComponent(id)}/post`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<StockTransferView>(),
    }),
};

export const stockKeys = {
  all: ['stock'] as const,
  locations: (projectId?: string) => ['stock', 'locations', projectId ?? 'all'] as const,
  receipts: (projectId?: string) => ['stock', 'receipts', projectId ?? 'all'] as const,
  issues: (projectId?: string) => ['stock', 'issues', projectId ?? 'all'] as const,
  transfers: (projectId?: string) => ['stock', 'transfers', projectId ?? 'all'] as const,
  orderLines: (projectId?: string) => ['stock', 'order-lines', projectId ?? 'all'] as const,
  balances: (projectId?: string) => ['stock', 'balances', projectId ?? 'all'] as const,
};

export function useStockReceipts(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: stockKeys.receipts(projectId),
    queryFn: () => stockClient.receipts(projectId),
    enabled,
  });
}
export function useStockIssues(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: stockKeys.issues(projectId),
    queryFn: () => stockClient.issues(projectId),
    enabled,
  });
}
export function useStockTransfers(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: stockKeys.transfers(projectId),
    queryFn: () => stockClient.transfers(projectId),
    enabled,
  });
}
export function useStockLocations(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: stockKeys.locations(projectId),
    queryFn: () => stockClient.locations(projectId),
    enabled,
  });
}
export function useStockBalances(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: stockKeys.balances(projectId),
    queryFn: () => stockClient.balances(projectId),
    enabled,
  });
}
export function useOrderableStockLines(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: stockKeys.orderLines(projectId),
    queryFn: () => stockClient.orderLines(projectId),
    enabled,
  });
}
export function useCreateGoodsReceipt() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: stockClient.createReceipt,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: stockKeys.all });
    },
  });
}
export function useCreateStockLocation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: stockClient.createLocation,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: stockKeys.all });
    },
  });
}
export function usePostGoodsReceipt() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      stockClient.postReceipt(id, expectedUpdatedAt),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: stockKeys.all });
    },
  });
}
export function useCreateStockIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: stockClient.createIssue,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: stockKeys.all });
    },
  });
}
export function usePostStockIssue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      stockClient.postIssue(id, expectedUpdatedAt),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: stockKeys.all });
    },
  });
}
export function useCreateStockTransfer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: stockClient.createTransfer,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: stockKeys.all });
    },
  });
}
export function usePostStockTransfer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
      stockClient.postTransfer(id, expectedUpdatedAt),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: stockKeys.all });
    },
  });
}
