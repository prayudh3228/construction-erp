import {
  type ApproveBaselineRequest,
  type CreateScheduleTaskRequest,
  type ProposeBaselineRequest,
  type RejectBaselineRequest,
  type RecordProgressRequest,
  type ScheduleAlertRow,
  type ScheduleSettings,
  type ScheduleSettingsView,
  type ScheduleSummaryRow,
  type ScheduleTaskView,
  type ScheduleUpdateView,
  type ScheduleView,
  type UpdateScheduleTaskRequest,
} from '@erp/shared';
import { type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
import { downloadCsv } from '@/api/download';

/** Phase 9 calls: project schedules, progress, baselines and the schedule settings. */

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

/** Progress as the API takes it: the update plus the task copy it was based on. */
export type RecordProgressInput = RecordProgressRequest & { expectedUpdatedAt: string };

export interface ScheduleClient {
  view(projectId: string): Promise<ScheduleView>;
  summary(): Promise<ScheduleSummaryRow[]>;
  alerts(projectId?: string): Promise<ScheduleAlertRow[]>;
  exportCsv(projectId: string): Promise<void>;
  proposeBaseline(input: ProposeBaselineRequest): Promise<ScheduleView>;
  approveBaseline(id: string, input: ApproveBaselineRequest): Promise<ScheduleView>;
  rejectBaseline(id: string, input: RejectBaselineRequest): Promise<ScheduleView>;
  withdrawBaseline(id: string): Promise<ScheduleView>;
  createTask(input: CreateScheduleTaskRequest): Promise<ScheduleTaskView>;
  updateTask(id: string, input: UpdateScheduleTaskRequest): Promise<ScheduleTaskView>;
  recordProgress(id: string, input: RecordProgressInput): Promise<ScheduleTaskView>;
  moveTask(id: string, direction: 'up' | 'down'): Promise<ScheduleTaskView[]>;
  history(id: string): Promise<ScheduleUpdateView[]>;
  removeTask(id: string): Promise<void>;
  getSettings(): Promise<ScheduleSettingsView>;
  saveSettings(input: ScheduleSettings): Promise<ScheduleSettingsView>;
}

const proposalPath = (id: string) => `/schedule/baseline-proposals/${enc(id)}`;
const taskPath = (id: string) => `/schedule/tasks/${enc(id)}`;

export const httpScheduleClient: ScheduleClient = {
  view: (projectId) => apiFetch(`/schedule${query({ projectId })}`, { schema: as<ScheduleView>() }),
  summary: () => apiFetch('/schedule/summary', { schema: list<ScheduleSummaryRow>() }),
  alerts: (projectId) =>
    apiFetch(`/schedule/alerts${query({ projectId })}`, { schema: list<ScheduleAlertRow>() }),
  exportCsv: (projectId) => downloadCsv(`/schedule/export${query({ projectId })}`, 'schedule.csv'),
  proposeBaseline: (input) =>
    apiFetch('/schedule/baseline-proposals', {
      method: 'POST',
      body: input,
      schema: as<ScheduleView>(),
    }),
  approveBaseline: (id, input) =>
    apiFetch(`${proposalPath(id)}/approve`, {
      method: 'POST',
      body: input,
      schema: as<ScheduleView>(),
    }),
  rejectBaseline: (id, input) =>
    apiFetch(`${proposalPath(id)}/reject`, {
      method: 'POST',
      body: input,
      schema: as<ScheduleView>(),
    }),
  withdrawBaseline: (id) =>
    apiFetch(`${proposalPath(id)}/withdraw`, {
      method: 'POST',
      body: {},
      schema: as<ScheduleView>(),
    }),
  createTask: (input) =>
    apiFetch('/schedule/tasks', {
      method: 'POST',
      body: input,
      schema: as<ScheduleTaskView>(),
    }),
  updateTask: (id, input) =>
    apiFetch(taskPath(id), { method: 'PATCH', body: input, schema: as<ScheduleTaskView>() }),
  recordProgress: (id, input) =>
    apiFetch(`${taskPath(id)}/progress`, {
      method: 'POST',
      body: input,
      schema: as<ScheduleTaskView>(),
    }),
  moveTask: (id, direction) =>
    apiFetch(`${taskPath(id)}/move`, {
      method: 'POST',
      body: { direction },
      schema: list<ScheduleTaskView>(),
    }),
  history: (id) => apiFetch(`${taskPath(id)}/history`, { schema: list<ScheduleUpdateView>() }),
  removeTask: async (id) => {
    await apiFetch(taskPath(id), { method: 'DELETE' });
  },
  getSettings: () => apiFetch('/admin/settings/schedule', { schema: as<ScheduleSettingsView>() }),
  saveSettings: (input) =>
    apiFetch('/admin/settings/schedule', {
      method: 'PUT',
      body: input,
      schema: as<ScheduleSettingsView>(),
    }),
};

let client: ScheduleClient = httpScheduleClient;
export const scheduleClient = (): ScheduleClient => client;
export function setScheduleClient(next: ScheduleClient): void {
  client = next;
}

export const scheduleKeys = {
  view: (projectId: string) => ['schedule', 'view', projectId] as const,
  history: (taskId: string) => ['schedule', 'history', taskId] as const,
  summary: ['schedule', 'summary'] as const,
  alerts: ['schedule', 'alerts'] as const,
  settings: ['schedule', 'settings'] as const,
};

/** Any change to a schedule can change the summary, the alerts and the task histories too. */
export function invalidateSchedule(queryClient: QueryClient): Promise<unknown> {
  return queryClient.invalidateQueries({ queryKey: ['schedule'] });
}
