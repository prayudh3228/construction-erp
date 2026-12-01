import {
  type ChangeProjectStatusRequest,
  type CostCodeView,
  type CreateBlockRequest,
  type CreateCostCodeRequest,
  type CreateProjectRequest,
  type ProjectBlock,
  type ProjectDetail,
  type UpdateBlockRequest,
  type UpdateCostCodeRequest,
  type UpdateProjectRequest,
  CLIENT_HEADER,
} from '@erp/shared';
import { type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiRequestError, apiFetch, markApiActivity } from '@/api/client';

/** The project master and cost code calls the web app makes. Tests swap in a fake. */
export interface ProjectMasterClient {
  list(): Promise<ProjectDetail[]>;
  get(id: string): Promise<ProjectDetail>;
  create(input: CreateProjectRequest): Promise<ProjectDetail>;
  update(id: string, input: UpdateProjectRequest): Promise<ProjectDetail>;
  changeStatus(id: string, input: ChangeProjectStatusRequest): Promise<ProjectDetail>;
  remove(id: string): Promise<void>;
  exportProjectsCsv(): Promise<void>;

  listBlocks(projectId: string): Promise<ProjectBlock[]>;
  createBlock(projectId: string, input: CreateBlockRequest): Promise<ProjectBlock>;
  updateBlock(projectId: string, blockId: string, input: UpdateBlockRequest): Promise<ProjectBlock>;
  removeBlock(projectId: string, blockId: string): Promise<void>;

  /** The standard list, plus the project's own codes when a project id is given. */
  listCostCodes(projectId?: string): Promise<CostCodeView[]>;
  createCostCode(input: CreateCostCodeRequest): Promise<CostCodeView>;
  updateCostCode(id: string, input: UpdateCostCodeRequest): Promise<CostCodeView>;
  removeCostCode(id: string): Promise<void>;
  exportCostCodesCsv(projectId?: string): Promise<void>;
}

/** The shared package types the answers; the API already validated them. */
const as = <T>() => z.custom<T>((v) => typeof v === 'object' && v !== null);
const list = <T>() => z.custom<T[]>((v) => Array.isArray(v));

/** Fetch a CSV and hand it to the browser as a file download (same approach as the audit log). */
async function downloadCsv(path: string, fallbackName: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      credentials: 'same-origin',
      headers: { [CLIENT_HEADER]: 'web' },
    });
  } catch {
    throw new ApiRequestError(
      0,
      'NETWORK_ERROR',
      'Could not reach the server. Check your connection and try again.',
    );
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      code?: string;
      message?: string;
      details?: string[];
    } | null;
    throw new ApiRequestError(
      res.status,
      body?.code ?? 'HTTP_ERROR',
      body?.message ?? `The server answered ${res.status}.`,
      body?.details ?? [],
    );
  }
  markApiActivity();
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  const named = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1];
  link.download = named ?? fallbackName;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const projectPath = (id: string) => `/projects/${encodeURIComponent(id)}`;

export const httpProjectMasterClient: ProjectMasterClient = {
  list: () => apiFetch('/projects', { schema: list<ProjectDetail>() }),
  get: (id) => apiFetch(projectPath(id), { schema: as<ProjectDetail>() }),
  create: (input) =>
    apiFetch('/projects', { method: 'POST', body: input, schema: as<ProjectDetail>() }),
  update: (id, input) =>
    apiFetch(projectPath(id), { method: 'PATCH', body: input, schema: as<ProjectDetail>() }),
  changeStatus: (id, input) =>
    apiFetch(`${projectPath(id)}/status`, {
      method: 'POST',
      body: input,
      schema: as<ProjectDetail>(),
    }),
  remove: (id) => apiFetch(projectPath(id), { method: 'DELETE' }),
  exportProjectsCsv: () => downloadCsv('/projects/export', 'projects.csv'),

  listBlocks: (projectId) =>
    apiFetch(`${projectPath(projectId)}/blocks`, { schema: list<ProjectBlock>() }),
  createBlock: (projectId, input) =>
    apiFetch(`${projectPath(projectId)}/blocks`, {
      method: 'POST',
      body: input,
      schema: as<ProjectBlock>(),
    }),
  updateBlock: (projectId, blockId, input) =>
    apiFetch(`${projectPath(projectId)}/blocks/${encodeURIComponent(blockId)}`, {
      method: 'PATCH',
      body: input,
      schema: as<ProjectBlock>(),
    }),
  removeBlock: (projectId, blockId) =>
    apiFetch(`${projectPath(projectId)}/blocks/${encodeURIComponent(blockId)}`, {
      method: 'DELETE',
    }),

  listCostCodes: (projectId) =>
    apiFetch(`/cost-codes${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`, {
      schema: list<CostCodeView>(),
    }),
  createCostCode: (input) =>
    apiFetch('/cost-codes', { method: 'POST', body: input, schema: as<CostCodeView>() }),
  updateCostCode: (id, input) =>
    apiFetch(`/cost-codes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
      schema: as<CostCodeView>(),
    }),
  removeCostCode: (id) => apiFetch(`/cost-codes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  exportCostCodesCsv: (projectId) =>
    downloadCsv(
      `/cost-codes/export${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`,
      'cost-codes.csv',
    ),
};

let client: ProjectMasterClient = httpProjectMasterClient;
export const projectMasterClient = (): ProjectMasterClient => client;
export function setProjectMasterClient(next: ProjectMasterClient): void {
  client = next;
}

export const projectMasterKeys = {
  all: ['project-master'] as const,
  list: ['project-master', 'list'] as const,
  project: (id: string) => ['project-master', 'project', id] as const,
  blocks: (id: string) => ['project-master', 'blocks', id] as const,
  /** No id: the company standard list. */
  costCodes: (projectId?: string) => ['cost-codes', projectId ?? 'standard'] as const,
};

/** After any change: refresh the master screens and the shells' project lists (switcher etc.). */
export function invalidateProjectData(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: projectMasterKeys.all }),
    queryClient.invalidateQueries({ queryKey: ['cost-codes'] }),
    queryClient.invalidateQueries({ queryKey: ['projects'] }),
  ]);
}
