import {
  type ApprovalCheckRequest,
  type ApprovalCheckResponse,
  type ApprovalSubjectView,
  type ApprovalVersionView,
  type BrandingSettings,
  type CompanyProfile,
  type CompanyProfileFields,
  type CreateApprovalVersionRequest,
  type NumberingSeries,
  type SecuritySettings,
  type UpdateApprovalVersionRequest,
  type UpdateBrandingRequest,
  type UpdateNumberingRequest,
  type UpdateSecuritySettingsRequest,
} from '@erp/shared';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

/** The settings calls the web app makes. Tests swap in a fake with setSettingsClient(). */
export interface SettingsClient {
  getCompany(): Promise<{ profile: CompanyProfile | null }>;
  saveCompany(input: CompanyProfileFields): Promise<CompanyProfile>;
  getBranding(): Promise<BrandingSettings>;
  saveBranding(input: UpdateBrandingRequest): Promise<BrandingSettings>;
  getSecurity(): Promise<SecuritySettings>;
  saveSecurity(input: UpdateSecuritySettingsRequest): Promise<SecuritySettings>;
  listNumbering(): Promise<NumberingSeries[]>;
  saveNumbering(key: string, input: UpdateNumberingRequest): Promise<NumberingSeries>;
  listApprovals(): Promise<ApprovalSubjectView[]>;
  checkApproval(input: ApprovalCheckRequest): Promise<ApprovalCheckResponse>;
  createApproval(input: CreateApprovalVersionRequest): Promise<ApprovalVersionView>;
  updateApproval(id: string, input: UpdateApprovalVersionRequest): Promise<ApprovalVersionView>;
  deleteApproval(id: string, password: string): Promise<void>;
}

/** The shared package types the answers; the API already validated them, so only the shape is trusted here. */
const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));

export const httpSettingsClient: SettingsClient = {
  getCompany: () =>
    apiFetch('/admin/settings/company', { schema: as<{ profile: CompanyProfile | null }>() }),
  saveCompany: (input) =>
    apiFetch('/admin/settings/company', {
      method: 'PUT',
      body: input,
      schema: as<CompanyProfile>(),
    }),
  getBranding: () => apiFetch('/admin/settings/branding', { schema: as<BrandingSettings>() }),
  saveBranding: (input) =>
    apiFetch('/admin/settings/branding', {
      method: 'PUT',
      body: input,
      schema: as<BrandingSettings>(),
    }),
  getSecurity: () => apiFetch('/admin/settings/security', { schema: as<SecuritySettings>() }),
  saveSecurity: (input) =>
    apiFetch('/admin/settings/security', {
      method: 'PUT',
      body: input,
      schema: as<SecuritySettings>(),
    }),
  listNumbering: () => apiFetch('/admin/numbering', { schema: list<NumberingSeries>() }),
  saveNumbering: (key, input) =>
    apiFetch(`/admin/numbering/${encodeURIComponent(key)}`, {
      method: 'PATCH',
      body: input,
      schema: as<NumberingSeries>(),
    }),
  listApprovals: () => apiFetch('/admin/approval-rules', { schema: list<ApprovalSubjectView>() }),
  checkApproval: (input) =>
    apiFetch('/admin/approval-rules/check', {
      method: 'POST',
      body: input,
      schema: as<ApprovalCheckResponse>(),
    }),
  createApproval: (input) =>
    apiFetch('/admin/approval-rules', {
      method: 'POST',
      body: input,
      schema: as<ApprovalVersionView>(),
    }),
  updateApproval: (id, input) =>
    apiFetch(`/admin/approval-rules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
      schema: as<ApprovalVersionView>(),
    }),
  deleteApproval: async (id, password) => {
    await apiFetch(`/admin/approval-rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: { password },
    });
  },
};

let client: SettingsClient = httpSettingsClient;
export const settingsClient = (): SettingsClient => client;
export function setSettingsClient(next: SettingsClient): void {
  client = next;
}

export const settingsKeys = {
  company: ['admin', 'settings', 'company'] as const,
  branding: ['admin', 'settings', 'branding'] as const,
  security: ['admin', 'settings', 'security'] as const,
  numbering: ['admin', 'numbering'] as const,
  approvals: ['admin', 'approval-rules'] as const,
};
