import {
  type TallyAccountMapping,
  type TallyExportInput,
  type TallyExportView,
  type TallyMappingInput,
  type TallyOpeningBatchView,
  type TallyOpeningImportInput,
  type TallyReconciliationView,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const key = ['tally'] as const;
const mappings = z.custom<TallyAccountMapping[]>((v) => Array.isArray(v));
const imports = z.custom<TallyOpeningBatchView[]>((v) => Array.isArray(v));
const object = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
type TallyMutationInput =
  | { op: 'mapping'; value: TallyMappingInput }
  | { op: 'opening'; value: TallyOpeningImportInput }
  | { op: 'export'; value: TallyExportInput };
type TallyMutationResult =
  | TallyAccountMapping[]
  | { id: string; sourceReference: string; rowCount: number }
  | TallyExportView;
export const tallyClient = {
  mappings: () => apiFetch('/tally/mappings', { schema: mappings }),
  updateMappings: (value: TallyMappingInput) =>
    apiFetch('/tally/mappings', { method: 'PUT', body: value, schema: mappings }),
  imports: () => apiFetch('/tally/opening-imports', { schema: imports }),
  importOpening: (value: TallyOpeningImportInput) =>
    apiFetch('/tally/opening-imports', {
      method: 'POST',
      body: value,
      schema: object<{ id: string; sourceReference: string; rowCount: number }>(),
    }),
  reconcile: (batchId: string) =>
    apiFetch(`/tally/reconciliation?batchId=${encodeURIComponent(batchId)}`, {
      schema: object<TallyReconciliationView>(),
    }),
  exportJournals: (value: TallyExportInput) =>
    apiFetch('/tally/exports', { method: 'POST', body: value, schema: object<TallyExportView>() }),
};
export function useTallyMappings(enabled = true) {
  return useQuery({ queryKey: [...key, 'mappings'], queryFn: tallyClient.mappings, enabled });
}
export function useTallyImports(enabled = true) {
  return useQuery({ queryKey: [...key, 'imports'], queryFn: tallyClient.imports, enabled });
}
export function useTallyReconciliation(batchId: string, enabled = true) {
  return useQuery({
    queryKey: [...key, 'reconciliation', batchId],
    queryFn: () => tallyClient.reconcile(batchId),
    enabled: enabled && Boolean(batchId),
  });
}
export function useTallyMutation() {
  const client = useQueryClient();
  return useMutation<TallyMutationResult, Error, TallyMutationInput>({
    mutationFn: (input) => {
      if (input.op === 'mapping') return tallyClient.updateMappings(input.value);
      if (input.op === 'opening') return tallyClient.importOpening(input.value);
      return tallyClient.exportJournals(input.value);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });
}
