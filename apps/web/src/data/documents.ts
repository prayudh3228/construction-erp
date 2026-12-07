import {
  type BoqDetail,
  type BoqImportRequest,
  type BoqImportResult,
  type BoqItemView,
  type BoqSummary,
  type ConvertIntakeRequest,
  type CreateFolderRequest,
  type CreateIntakeRequest,
  type DocumentDetail,
  type DocumentFolder,
  type DocumentLimits,
  type DocumentSettings,
  type DocumentSettingsView,
  type DocumentSummary,
  type IntakeDecisionRequest,
  type IntakeDetail,
  type IntakeStatus,
  type PartyOption,
  type UpdateBoqItemRequest,
  type UpdateBoqRequest,
  type UpdateDocumentRequest,
  type UpdateFolderRequest,
  type UpdateIntakeRequest,
} from '@erp/shared';
import { type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { downloadCsv } from '@/api/download';

/**
 * Phase 7 calls: project intake, project documents (folders and files) and the BOQ.
 * Tests swap in fakes with the setters below.
 */

const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));
const enc = encodeURIComponent;
const query = (params: Record<string, string | number | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const text = q.toString();
  return text ? `?${text}` : '';
};

// ---------------------------------------------------------------------------------------------
// Intake

export interface IntakesClient {
  list(status?: IntakeStatus): Promise<IntakeDetail[]>;
  get(id: string): Promise<IntakeDetail>;
  create(input: CreateIntakeRequest): Promise<IntakeDetail>;
  update(id: string, input: UpdateIntakeRequest): Promise<IntakeDetail>;
  decide(id: string, input: IntakeDecisionRequest): Promise<IntakeDetail>;
  /** Makes a planned project; the answer carries projectId and projectCode. */
  convert(id: string, input: ConvertIntakeRequest): Promise<IntakeDetail>;
  remove(id: string): Promise<void>;
  exportCsv(status?: IntakeStatus): Promise<void>;
  /** Active debtor parties for the client picker (documents:create). */
  clientOptions(): Promise<PartyOption[]>;
}

const intakePath = (id: string) => `/intakes/${enc(id)}`;

export const httpIntakesClient: IntakesClient = {
  list: (status) => apiFetch(`/intakes${query({ status })}`, { schema: list<IntakeDetail>() }),
  get: (id) => apiFetch(intakePath(id), { schema: as<IntakeDetail>() }),
  create: (input) =>
    apiFetch('/intakes', { method: 'POST', body: input, schema: as<IntakeDetail>() }),
  update: (id, input) =>
    apiFetch(intakePath(id), { method: 'PATCH', body: input, schema: as<IntakeDetail>() }),
  decide: (id, input) =>
    apiFetch(`${intakePath(id)}/decision`, {
      method: 'POST',
      body: input,
      schema: as<IntakeDetail>(),
    }),
  convert: (id, input) =>
    apiFetch(`${intakePath(id)}/convert`, {
      method: 'POST',
      body: input,
      schema: as<IntakeDetail>(),
    }),
  remove: (id) => apiFetch(intakePath(id), { method: 'DELETE' }),
  exportCsv: (status) => downloadCsv(`/intakes/export${query({ status })}`, 'intakes.csv'),
  clientOptions: () => apiFetch('/intakes/client-options', { schema: list<PartyOption>() }),
};

let intakes: IntakesClient = httpIntakesClient;
export const intakesClient = (): IntakesClient => intakes;
export function setIntakesClient(next: IntakesClient): void {
  intakes = next;
}

// ---------------------------------------------------------------------------------------------
// Documents and folders

/** Where a new file goes: a project folder, or an intake. */
export type UploadTarget = { projectId: string; folderId: string } | { intakeId: string };

export interface DocumentsClient {
  limits(): Promise<DocumentLimits>;
  listFolders(projectId: string): Promise<DocumentFolder[]>;
  createFolder(input: CreateFolderRequest): Promise<DocumentFolder>;
  updateFolder(id: string, input: UpdateFolderRequest): Promise<DocumentFolder>;
  removeFolder(id: string): Promise<void>;
  /** A project's files (one folder, or words across the project) or an intake's papers. */
  list(params: {
    projectId?: string;
    folderId?: string;
    intakeId?: string;
    q?: string;
    deleted?: boolean;
  }): Promise<DocumentSummary[]>;
  get(id: string): Promise<DocumentDetail>;
  upload(
    target: UploadTarget,
    file: File,
    options?: { title?: string; note?: string },
  ): Promise<DocumentSummary>;
  addVersion(
    id: string,
    file: File,
    expectedUpdatedAt: string,
    note?: string,
  ): Promise<DocumentSummary>;
  update(id: string, input: UpdateDocumentRequest): Promise<DocumentSummary>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<DocumentSummary>;
  /** Hands the file to the browser as a download (newest version by default). */
  download(id: string, fileName: string, version?: number): Promise<void>;
  getSettings(): Promise<DocumentSettingsView>;
  saveSettings(input: DocumentSettings): Promise<DocumentSettingsView>;
}

const docPath = (id: string) => `/documents/${enc(id)}`;
const folderPath = (id: string) => `/document-folders/${enc(id)}`;

export const httpDocumentsClient: DocumentsClient = {
  limits: () => apiFetch('/documents/limits', { schema: as<DocumentLimits>() }),
  listFolders: (projectId) =>
    apiFetch(`/document-folders${query({ projectId })}`, { schema: list<DocumentFolder>() }),
  createFolder: (input) =>
    apiFetch('/document-folders', { method: 'POST', body: input, schema: as<DocumentFolder>() }),
  updateFolder: (id, input) =>
    apiFetch(folderPath(id), { method: 'PATCH', body: input, schema: as<DocumentFolder>() }),
  removeFolder: (id) => apiFetch(folderPath(id), { method: 'DELETE' }),
  list: ({ deleted, ...rest }) =>
    apiFetch(`/documents${query({ ...rest, deleted: deleted ? 'true' : undefined })}`, {
      schema: list<DocumentSummary>(),
    }),
  get: (id) => apiFetch(docPath(id), { schema: as<DocumentDetail>() }),
  upload: (target, file, options = {}) =>
    apiFetch(`/documents${query({ ...target, fileName: file.name, ...options })}`, {
      method: 'POST',
      file,
      schema: as<DocumentSummary>(),
    }),
  addVersion: (id, file, expectedUpdatedAt, note) =>
    apiFetch(`${docPath(id)}/versions${query({ fileName: file.name, note, expectedUpdatedAt })}`, {
      method: 'POST',
      file,
      schema: as<DocumentSummary>(),
    }),
  update: (id, input) =>
    apiFetch(docPath(id), { method: 'PATCH', body: input, schema: as<DocumentSummary>() }),
  remove: (id) => apiFetch(docPath(id), { method: 'DELETE' }),
  restore: (id) =>
    apiFetch(`${docPath(id)}/restore`, { method: 'POST', schema: as<DocumentSummary>() }),
  download: (id, fileName, version) =>
    downloadCsv(`${docPath(id)}/download${query({ version })}`, fileName),
  getSettings: () => apiFetch('/admin/settings/documents', { schema: as<DocumentSettingsView>() }),
  saveSettings: (input) =>
    apiFetch('/admin/settings/documents', {
      method: 'PUT',
      body: input,
      schema: as<DocumentSettingsView>(),
    }),
};

let documents: DocumentsClient = httpDocumentsClient;
export const documentsClient = (): DocumentsClient => documents;
export function setDocumentsClient(next: DocumentsClient): void {
  documents = next;
}

// ---------------------------------------------------------------------------------------------
// BOQ

export interface BoqClient {
  list(projectId: string): Promise<BoqSummary[]>;
  /** With rates: needs tender_pricing view; the server records each look. */
  get(id: string, rates?: boolean): Promise<BoqDetail>;
  importRows(input: BoqImportRequest): Promise<BoqImportResult>;
  revise(id: string, title?: string): Promise<BoqSummary>;
  update(id: string, input: UpdateBoqRequest): Promise<BoqSummary>;
  updateItem(
    id: string,
    itemId: string,
    input: UpdateBoqItemRequest,
  ): Promise<{ item: BoqItemView; boqUpdatedAt: string }>;
  approve(id: string, expectedUpdatedAt: string): Promise<BoqSummary>;
  remove(id: string): Promise<void>;
  exportCsv(id: string, rates?: boolean): Promise<void>;
}

const boqPath = (id: string) => `/boqs/${enc(id)}`;

export const httpBoqClient: BoqClient = {
  list: (projectId) => apiFetch(`/boqs${query({ projectId })}`, { schema: list<BoqSummary>() }),
  get: (id, rates) =>
    apiFetch(`${boqPath(id)}${query({ rates: rates ? 'true' : undefined })}`, {
      schema: as<BoqDetail>(),
    }),
  importRows: (input) =>
    apiFetch('/boqs/import', { method: 'POST', body: input, schema: as<BoqImportResult>() }),
  revise: (id, title) =>
    apiFetch(`${boqPath(id)}/revise`, {
      method: 'POST',
      body: title ? { title } : {},
      schema: as<BoqSummary>(),
    }),
  update: (id, input) =>
    apiFetch(boqPath(id), { method: 'PATCH', body: input, schema: as<BoqSummary>() }),
  updateItem: (id, itemId, input) =>
    apiFetch(`${boqPath(id)}/items/${enc(itemId)}`, {
      method: 'PATCH',
      body: input,
      schema: as<{ item: BoqItemView; boqUpdatedAt: string }>(),
    }),
  approve: (id, expectedUpdatedAt) =>
    apiFetch(`${boqPath(id)}/approve`, {
      method: 'POST',
      body: { expectedUpdatedAt },
      schema: as<BoqSummary>(),
    }),
  remove: (id) => apiFetch(boqPath(id), { method: 'DELETE' }),
  exportCsv: (id, rates) =>
    downloadCsv(`${boqPath(id)}/export${query({ rates: rates ? 'true' : undefined })}`, 'boq.csv'),
};

let boq: BoqClient = httpBoqClient;
export const boqClient = (): BoqClient => boq;
export function setBoqClient(next: BoqClient): void {
  boq = next;
}

// ---------------------------------------------------------------------------------------------
// Query keys

export const documentKeys = {
  intakes: ['intakes'] as const,
  intakeList: (status?: IntakeStatus) => ['intakes', 'list', status ?? 'all'] as const,
  intake: (id: string) => ['intakes', 'one', id] as const,
  intakeClients: ['intakes', 'client-options'] as const,
  limits: ['documents', 'limits'] as const,
  folders: (projectId: string) => ['documents', 'folders', projectId] as const,
  files: (params: Record<string, unknown>) => ['documents', 'files', params] as const,
  file: (id: string) => ['documents', 'file', id] as const,
  settings: ['documents', 'settings'] as const,
  boqs: (projectId: string) => ['boqs', 'list', projectId] as const,
  boq: (id: string, rates: boolean) => ['boqs', 'one', id, rates] as const,
};

export function invalidateIntakes(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['intakes'] }),
    queryClient.invalidateQueries({ queryKey: ['documents'] }),
  ]);
}

export function invalidateDocuments(queryClient: QueryClient): Promise<unknown> {
  return queryClient.invalidateQueries({ queryKey: ['documents'] });
}

export function invalidateBoqs(queryClient: QueryClient): Promise<unknown> {
  return queryClient.invalidateQueries({ queryKey: ['boqs'] });
}
