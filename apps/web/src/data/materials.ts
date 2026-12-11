import { type SaveMaterial, type MaterialView } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

export interface AdminMaterial extends MaterialView {
  active: boolean;
}
const list = z.custom<AdminMaterial[]>((v) => Array.isArray(v));
const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const path = '/admin/settings/materials';

export interface MaterialsAdminClient {
  list(): Promise<AdminMaterial[]>;
  create(input: SaveMaterial): Promise<MaterialView>;
  update(input: SaveMaterial & { id: string; active: boolean }): Promise<AdminMaterial>;
}
export const httpMaterialsClient: MaterialsAdminClient = {
  list: () => apiFetch(path, { schema: list }),
  create: (input: SaveMaterial) =>
    apiFetch(path, { method: 'POST', body: input, schema: as<MaterialView>() }),
  update: ({ id, ...input }: SaveMaterial & { id: string; active: boolean }) =>
    apiFetch(`${path}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
      schema: as<AdminMaterial>(),
    }),
};
let client: MaterialsAdminClient = httpMaterialsClient;
export const materialsAdminClient = () => client;
export function setMaterialsAdminClient(next: MaterialsAdminClient) {
  client = next;
}
export const materialSettingsKeys = { all: ['admin', 'materials'] as const };
export function useAdminMaterials() {
  return useQuery({
    queryKey: materialSettingsKeys.all,
    queryFn: () => materialsAdminClient().list(),
  });
}
export function useSaveMaterial() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveMaterial & { id?: string; active?: boolean }) =>
      input.id
        ? materialsAdminClient().update({
            id: input.id,
            name: input.name,
            unit: input.unit,
            category: input.category,
            active: input.active ?? true,
          })
        : materialsAdminClient().create({
            name: input.name,
            unit: input.unit,
            category: input.category,
          }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: materialSettingsKeys.all }),
        client.invalidateQueries({ queryKey: ['indents'] }),
      ]);
    },
  });
}
