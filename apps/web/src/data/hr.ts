import {
  type AttendanceInput,
  type AttendanceView,
  type EmployeeInput,
  type EmployeeView,
  type HrSettingsInput,
  type LeaveInput,
  type LeaveView,
} from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const object = <T>() => z.custom<T>((value) => typeof value === 'object' && value !== null);
const list = <T>() => z.custom<T[]>((value) => Array.isArray(value));
const key = ['hr'] as const;
export const hrClient = {
  employees: () => apiFetch('/employees', { schema: list<EmployeeView>() }),
  attendanceEmployees: () =>
    apiFetch('/employees/attendance-options', {
      schema: list<{ id: string; code: string; name: string }>(),
    }),
  createEmployee: (value: EmployeeInput) =>
    apiFetch('/employees', { method: 'POST', body: value, schema: object<EmployeeView>() }),
  updateEmployee: (id: string, expectedUpdatedAt: string, value: EmployeeInput) =>
    apiFetch(`/employees/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { expectedUpdatedAt, values: value },
      schema: object<EmployeeView>(),
    }),
  attendance: (date: string) =>
    apiFetch(`/employees/attendance?date=${encodeURIComponent(date)}`, {
      schema: list<AttendanceView>(),
    }),
  recordAttendance: (value: AttendanceInput) =>
    apiFetch('/employees/attendance', {
      method: 'POST',
      body: value,
      schema: object<AttendanceView>(),
    }),
  leaves: () => apiFetch('/employees/leaves', { schema: list<LeaveView>() }),
  createLeave: (value: LeaveInput) =>
    apiFetch('/employees/leaves', { method: 'POST', body: value, schema: object<LeaveView>() }),
  leaveAction: (
    id: string,
    action: 'approve' | 'return' | 'reject',
    expectedUpdatedAt: string,
    note?: string,
  ) =>
    apiFetch(`/employees/leaves/${id}/${action}`, {
      method: 'POST',
      body: { expectedUpdatedAt, note },
      schema: object<LeaveView>(),
    }),
  settings: () => apiFetch('/employees/leave-types', { schema: object<HrSettingsInput>() }),
  updateSettings: (value: HrSettingsInput) =>
    apiFetch('/admin/settings/hr', {
      method: 'PUT',
      body: value,
      schema: object<HrSettingsInput>(),
    }),
};
export function useEmployees(enabled = true) {
  return useQuery({ queryKey: [...key, 'employees'], queryFn: hrClient.employees, enabled });
}
export function useAttendanceEmployees(enabled = true) {
  return useQuery({
    queryKey: [...key, 'attendance-employees'],
    queryFn: hrClient.attendanceEmployees,
    enabled,
  });
}
export function useAttendance(date: string, enabled = true) {
  return useQuery({
    queryKey: [...key, 'attendance', date],
    queryFn: () => hrClient.attendance(date),
    enabled,
  });
}
export function useLeaves(enabled = true) {
  return useQuery({ queryKey: [...key, 'leaves'], queryFn: hrClient.leaves, enabled });
}
export function useHrSettings(enabled = true) {
  return useQuery({ queryKey: [...key, 'settings'], queryFn: hrClient.settings, enabled });
}
function useHrMutation<TInput, TOutput>(mutationFn: (input: TInput) => Promise<TOutput>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => client.invalidateQueries({ queryKey: key }) });
}
export const useCreateEmployee = () => useHrMutation(hrClient.createEmployee);
export const useUpdateEmployee = () =>
  useHrMutation((input: { id: string; expectedUpdatedAt: string; value: EmployeeInput }) =>
    hrClient.updateEmployee(input.id, input.expectedUpdatedAt, input.value),
  );
export const useRecordAttendance = () => useHrMutation(hrClient.recordAttendance);
export const useCreateLeave = () => useHrMutation(hrClient.createLeave);
export const useLeaveAction = () =>
  useHrMutation(
    (input: {
      id: string;
      action: 'approve' | 'return' | 'reject';
      expectedUpdatedAt: string;
      note?: string;
    }) => hrClient.leaveAction(input.id, input.action, input.expectedUpdatedAt, input.note),
  );
export const useUpdateHrSettings = () => useHrMutation(hrClient.updateSettings);
