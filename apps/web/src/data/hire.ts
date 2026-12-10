import {
  type CreateHireAgreement,
  type CreateHireLog,
  type HireAgreementView,
  type HireVendorView,
  type IsoDate,
  type HireSettingsView,
  type UpdateHireSettings,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const query = (projectId?: string) =>
  projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
const path = (id: string) => `/hire-agreements/${encodeURIComponent(id)}`;

export const hireClient = {
  list: (projectId?: string) =>
    apiFetch(`/hire-agreements${query(projectId)}`, { schema: list<HireAgreementView>() }),
  vendors: () => apiFetch('/hire-agreements/vendors', { schema: list<HireVendorView>() }),
  defaults: () => apiFetch('/hire-agreements/defaults', { schema: as<{ defaultTerms: string }>() }),
  getSettings: () => apiFetch('/admin/settings/hire', { schema: as<HireSettingsView>() }),
  saveSettings: (input: UpdateHireSettings) =>
    apiFetch('/admin/settings/hire', {
      method: 'PUT',
      body: input,
      schema: as<HireSettingsView>(),
    }),
  create: (input: CreateHireAgreement) =>
    apiFetch('/hire-agreements', { method: 'POST', body: input, schema: as<HireAgreementView>() }),
  submit: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`${path(id)}/submit`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<HireAgreementView>(),
    }),
  approve: (id: string, expectedUpdatedAt: string, note?: string) =>
    apiFetch(`${path(id)}/approve`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<HireAgreementView>(),
    }),
  returnToDraft: (id: string, expectedUpdatedAt: string, note: string) =>
    apiFetch(`${path(id)}/return`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<HireAgreementView>(),
    }),
  activate: (id: string, expectedUpdatedAt: string) =>
    apiFetch(`${path(id)}/activate`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<HireAgreementView>(),
    }),
  returnEquipment: (id: string, expectedUpdatedAt: string, actualReturn: IsoDate, note: string) =>
    apiFetch(`${path(id)}/return-equipment`, {
      method: 'POST',
      body: { expectedUpdatedAt, actualReturn, note },
      schema: as<HireAgreementView>(),
    }),
  close: (id: string, expectedUpdatedAt: string, note: string) =>
    apiFetch(`${path(id)}/close`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: as<HireAgreementView>(),
    }),
  addLog: (id: string, input: CreateHireLog) =>
    apiFetch(`${path(id)}/logs`, { method: 'POST', body: input, schema: as<HireAgreementView>() }),
};

const keys = {
  all: ['hire'] as const,
  list: (projectId?: string) => ['hire', 'list', projectId ?? 'all'] as const,
  vendors: ['hire', 'vendors'] as const,
  defaults: ['hire', 'defaults'] as const,
  settings: ['settings', 'hire'] as const,
};
export function useHireAgreements(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: keys.list(projectId),
    queryFn: () => hireClient.list(projectId),
    enabled,
  });
}
export function useHireVendors(enabled = true) {
  return useQuery({ queryKey: keys.vendors, queryFn: hireClient.vendors, enabled });
}
export function useHireDefaults(enabled = true) {
  return useQuery({ queryKey: keys.defaults, queryFn: hireClient.defaults, enabled });
}
export function useHireSettings(enabled = true) {
  return useQuery({ queryKey: keys.settings, queryFn: hireClient.getSettings, enabled });
}
export function useSaveHireSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: hireClient.saveSettings,
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: keys.settings }),
        client.invalidateQueries({ queryKey: keys.defaults }),
      ]);
    },
  });
}
function useHireMutation<T>(mutationFn: (input: T) => Promise<HireAgreementView>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.all });
    },
  });
}
export function useCreateHireAgreement() {
  return useHireMutation(hireClient.create);
}
export function useSubmitHireAgreement() {
  return useHireMutation(({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
    hireClient.submit(id, expectedUpdatedAt),
  );
}
export function useApproveHireAgreement() {
  return useHireMutation(
    ({ id, expectedUpdatedAt, note }: { id: string; expectedUpdatedAt: string; note?: string }) =>
      hireClient.approve(id, expectedUpdatedAt, note),
  );
}
export function useReturnHireAgreement() {
  return useHireMutation(
    ({ id, expectedUpdatedAt, note }: { id: string; expectedUpdatedAt: string; note: string }) =>
      hireClient.returnToDraft(id, expectedUpdatedAt, note),
  );
}
export function useActivateHireAgreement() {
  return useHireMutation(({ id, expectedUpdatedAt }: { id: string; expectedUpdatedAt: string }) =>
    hireClient.activate(id, expectedUpdatedAt),
  );
}
export function useReturnHiredEquipment() {
  return useHireMutation(
    ({
      id,
      expectedUpdatedAt,
      actualReturn,
      note,
    }: {
      id: string;
      expectedUpdatedAt: string;
      actualReturn: IsoDate;
      note: string;
    }) => hireClient.returnEquipment(id, expectedUpdatedAt, actualReturn, note),
  );
}
export function useCloseHireAgreement() {
  return useHireMutation(
    ({ id, expectedUpdatedAt, note }: { id: string; expectedUpdatedAt: string; note: string }) =>
      hireClient.close(id, expectedUpdatedAt, note),
  );
}
export function useAddHireLog() {
  return useHireMutation(({ id, input }: { id: string; input: CreateHireLog }) =>
    hireClient.addLog(id, input),
  );
}
