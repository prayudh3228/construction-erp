import { z } from 'zod';

const date = z.string().date();
const person = z.string().trim().min(1).max(120);
export const EMPLOYEE_STATUSES = ['active', 'inactive'] as const;
export const ATTENDANCE_STATUSES = ['present', 'absent', 'half_day', 'leave', 'rest_day'] as const;
export const LEAVE_STATUSES = ['draft', 'submitted', 'approved', 'returned', 'rejected'] as const;
export const employeeSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: person,
  department: z.string().trim().min(1).max(100),
  designation: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email().max(254).optional(),
  joinedOn: date,
  userId: z.string().uuid().optional(),
  status: z.enum(EMPLOYEE_STATUSES),
});
export const employeeUpdateSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: employeeSchema,
});
export const attendanceSchema = z
  .object({
    employeeId: z.string().uuid(),
    date,
    status: z.enum(ATTENDANCE_STATUSES),
    checkIn: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    checkOut: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    note: z.string().trim().max(500).optional(),
  })
  .refine((v) => !v.checkIn || !v.checkOut || v.checkOut > v.checkIn, {
    path: ['checkOut'],
    message: 'Check-out must be after check-in.',
  });
export const mobileAttendanceMutationSchema = z.object({
  clientMutationId: z.string().uuid(),
  projectId: z.string().uuid(),
  action: z.enum(['check_in', 'check_out']),
  happenedAt: z.string().datetime({ offset: true }),
});
export const mobileAttendanceResultSchema = z
  .object({
    id: z.string().optional(),
    employeeId: z.string().optional(),
    projectId: z.string().optional(),
    date,
    status: z.string(),
    checkIn: z.string().nullable().optional(),
    checkOut: z.string().nullable().optional(),
    updatedAt: z.string().optional(),
  })
  .nullable();
export const leaveSchema = z
  .object({
    employeeId: z.string().uuid(),
    leaveType: z.string().trim().min(1).max(80),
    fromDate: date,
    toDate: date,
    reason: z.string().trim().min(1).max(500),
  })
  .refine((v) => v.fromDate <= v.toDate, {
    path: ['toDate'],
    message: 'End date must be on or after start date.',
  });
export const leaveActionSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).optional(),
});
export const leaveUpdateSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  values: leaveSchema,
});
export const hrSettingsSchema = z.object({
  leaveTypes: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(40),
        label: z.string().trim().min(1).max(80),
        paid: z.boolean(),
        annualEntitlementDays: z.number().int().min(0).max(365),
        active: z.boolean(),
      }),
    )
    .min(1)
    .max(20),
});
export type EmployeeInput = z.infer<typeof employeeSchema>;
export type AttendanceInput = z.infer<typeof attendanceSchema>;
export type MobileAttendanceMutationInput = z.infer<typeof mobileAttendanceMutationSchema>;
export type LeaveInput = z.infer<typeof leaveSchema>;
export type HrSettingsInput = z.infer<typeof hrSettingsSchema>;
export type EmployeeView = EmployeeInput & { id: string; updatedAt: string };
export type AttendanceView = AttendanceInput & {
  id: string;
  employeeName: string;
  recordedByName: string;
  updatedAt: string;
};
export type LeaveView = LeaveInput & {
  id: string;
  days: number;
  status: (typeof LEAVE_STATUSES)[number];
  employeeName: string;
  submittedByName: string;
  decidedByName: string | null;
  decisionNote: string | null;
  updatedAt: string;
};
