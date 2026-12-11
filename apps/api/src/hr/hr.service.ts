import { HttpStatus, Injectable } from '@nestjs/common';
import {
  toIsoDateInIndia,
  type AttendanceInput,
  type EmployeeInput,
  type HrSettingsInput,
  type LeaveInput,
  type MobileAttendanceMutationInput,
  type LeaveView,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../access/project-access.service';

const dateOf = (value: string) => new Date(`${value}T00:00:00.000Z`);
const timeOf = (value?: string) => (value ? new Date(`1970-01-01T${value}:00.000Z`) : null);
const timeText = (value?: Date | null) => value?.toISOString().slice(11, 16) ?? undefined;
const dayCount = (from: string, to: string) =>
  Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000) + 1;
const defaults: HrSettingsInput = {
  leaveTypes: [
    { key: 'annual', label: 'Annual leave', paid: true, annualEntitlementDays: 18, active: true },
    { key: 'sick', label: 'Sick leave', paid: true, annualEntitlementDays: 10, active: true },
    { key: 'unpaid', label: 'Unpaid leave', paid: false, annualEntitlementDays: 0, active: true },
  ],
};

@Injectable()
export class HrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly projects: ProjectAccessService,
  ) {}

  private employeeView(row: Prisma.EmployeeGetPayload<object>) {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      department: row.department,
      designation: row.designation,
      ...(row.phone ? { phone: row.phone } : {}),
      ...(row.email ? { email: row.email } : {}),
      joinedOn: toIsoDateInIndia(row.joinedOn),
      ...(row.userId ? { userId: row.userId } : {}),
      status: row.status.toLowerCase() as EmployeeInput['status'],
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async employees() {
    const rows = await this.prisma.employee.findMany({
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      take: 1000,
    });
    return rows.map((row) => this.employeeView(row));
  }

  async mobileAttendance(auth: Authenticated, input: MobileAttendanceMutationInput) {
    await this.projects.assertVisible(auth, input.projectId);
    const happenedAt = new Date(input.happenedAt);
    const date = toIsoDateInIndia(happenedAt);
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(happenedAt);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${auth.user.id + input.clientMutationId}, 0))`;
      const prior = await tx.mobileSyncMutation.findUnique({
        where: {
          userId_clientMutationId: {
            userId: auth.user.id,
            clientMutationId: input.clientMutationId,
          },
        },
      });
      if (prior) return prior.result;
      const employee = await tx.employee.findFirst({
        where: { userId: auth.user.id, status: 'ACTIVE' },
      });
      if (!employee)
        throw apiError(
          HttpStatus.CONFLICT,
          'EMPLOYEE_LINK_REQUIRED',
          'Link an active employee record to this sign-in before recording mobile attendance.',
        );
      const key = { employeeId_date: { employeeId: employee.id, date: dateOf(date) } };
      let saved;
      if (input.action === 'check_in') {
        if (await tx.attendance.findUnique({ where: key }))
          throw apiError(
            HttpStatus.CONFLICT,
            'ATTENDANCE_EXISTS',
            'Attendance already exists for this employee and date.',
          );
        saved = await tx.attendance.create({
          data: {
            employeeId: employee.id,
            projectId: input.projectId,
            date: dateOf(date),
            status: 'PRESENT',
            checkIn: timeOf(time),
            recordedById: auth.user.id,
            recordedByName: auth.user.displayName,
          },
        });
      } else {
        const current = await tx.attendance.findUnique({ where: key });
        if (!current?.checkIn || current.checkOut || current.projectId !== input.projectId)
          throw apiError(
            HttpStatus.CONFLICT,
            'CHECK_IN_REQUIRED',
            'Check in at this site first, and record only one check-out per day.',
          );
        if (time <= timeText(current.checkIn)!)
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'INVALID_CHECK_OUT',
            'Check-out must be after check-in.',
          );
        saved = await tx.attendance.update({
          where: { id: current.id },
          data: {
            checkOut: timeOf(time),
            recordedById: auth.user.id,
            recordedByName: auth.user.displayName,
          },
        });
      }
      const result = {
        id: saved.id,
        employeeId: saved.employeeId,
        projectId: input.projectId,
        date,
        status: saved.status.toLowerCase(),
        checkIn: timeText(saved.checkIn) ?? null,
        checkOut: timeText(saved.checkOut) ?? null,
        updatedAt: saved.updatedAt.toISOString(),
      };
      await tx.mobileSyncMutation.create({
        data: {
          userId: auth.user.id,
          clientMutationId: input.clientMutationId,
          kind: input.action,
          result,
        },
      });
      await this.audit.record(
        {
          event: 'attendance.recorded',
          area: 'attendance',
          actor: auth,
          entityType: 'attendance',
          entityId: saved.id,
          entityLabel: employee.code,
          summary: `Mobile ${input.action === 'check_in' ? 'check-in' : 'check-out'} recorded for ${employee.name}`,
          details: { date, clientMutationId: input.clientMutationId },
        },
        tx,
      );
      return result;
    });
  }

  async myAttendance(auth: Authenticated, date: string, projectId: string) {
    await this.projects.assertVisible(auth, projectId);
    const employee = await this.prisma.employee.findFirst({
      where: { userId: auth.user.id, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!employee)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'EMPLOYEE_LINK_REQUIRED',
        'No active employee record is linked to this sign-in.',
      );
    const row = await this.prisma.attendance.findFirst({
      where: { employeeId: employee.id, projectId, date: dateOf(date) },
    });
    return row
      ? {
          date,
          status: row.status.toLowerCase(),
          checkIn: timeText(row.checkIn),
          checkOut: timeText(row.checkOut),
          updatedAt: row.updatedAt.toISOString(),
        }
      : null;
  }

  async attendanceEmployees() {
    return this.prisma.employee.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' },
      take: 1000,
    });
  }

  async createEmployee(auth: Authenticated, input: EmployeeInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.employee.create({
        data: {
          code: input.code,
          name: input.name,
          department: input.department,
          designation: input.designation,
          phone: input.phone || null,
          email: input.email || null,
          joinedOn: dateOf(input.joinedOn),
          userId: input.userId || null,
          status: input.status.toUpperCase() as never,
        },
      });
      await this.audit.record(
        {
          event: 'employee.created',
          area: 'employees',
          actor: auth,
          entityType: 'employee',
          entityId: saved.id,
          entityLabel: saved.code,
          summary: `Added employee ${saved.name}.`,
        },
        tx,
      );
      return saved;
    });
    return this.employeeView(row);
  }

  async updateEmployee(auth: Authenticated, id: string, expected: string, input: EmployeeInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.employee.findUnique({ where: { id } });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'EMPLOYEE_NOT_FOUND', 'There is no such employee.');
      if (old.status === 'ACTIVE' && input.status === 'inactive')
        throw apiError(
          HttpStatus.CONFLICT,
          'EXIT_REQUIRED',
          'Use the employee exit workflow to deactivate an active employee.',
        );
      if (old.updatedAt.toISOString() !== new Date(expected).toISOString())
        throw apiError(
          HttpStatus.CONFLICT,
          'EMPLOYEE_STALE',
          'Reload the employee record before saving.',
        );
      const saved = await tx.employee.update({
        where: { id },
        data: {
          code: input.code,
          name: input.name,
          department: input.department,
          designation: input.designation,
          phone: input.phone || null,
          email: input.email || null,
          joinedOn: dateOf(input.joinedOn),
          userId: input.userId === undefined ? old.userId : input.userId || null,
          status: input.status.toUpperCase() as never,
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'employee.updated',
          area: 'employees',
          actor: auth,
          entityType: 'employee',
          entityId: id,
          entityLabel: saved.code,
          summary: `Changed employee ${saved.name}.`,
        },
        tx,
      );
      return saved;
    });
    return this.employeeView(row);
  }

  async attendance(date: string) {
    const rows = await this.prisma.attendance.findMany({
      where: { date: dateOf(date) },
      include: { employee: true },
      orderBy: { employee: { name: 'asc' } },
    });
    return rows.map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      employeeName: row.employee.name,
      date: toIsoDateInIndia(row.date),
      status: row.status.toLowerCase() as AttendanceInput['status'],
      ...(timeText(row.checkIn) ? { checkIn: timeText(row.checkIn) } : {}),
      ...(timeText(row.checkOut) ? { checkOut: timeText(row.checkOut) } : {}),
      ...(row.note ? { note: row.note } : {}),
      recordedByName: row.recordedByName,
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async recordAttendance(auth: Authenticated, input: AttendanceInput) {
    const employee = await this.prisma.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || employee.status !== 'ACTIVE')
      throw apiError(
        HttpStatus.NOT_FOUND,
        'EMPLOYEE_NOT_ACTIVE',
        'There is no active employee for this attendance record.',
      );
    if (input.status === 'leave') {
      const approved = await this.prisma.leaveRequest.findFirst({
        where: {
          employeeId: employee.id,
          status: 'APPROVED',
          fromDate: { lte: dateOf(input.date) },
          toDate: { gte: dateOf(input.date) },
        },
      });
      if (!approved)
        throw apiError(
          HttpStatus.CONFLICT,
          'LEAVE_NOT_APPROVED',
          'Record leave attendance only when an approved leave request covers this date.',
        );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.attendance.upsert({
        where: { employeeId_date: { employeeId: employee.id, date: dateOf(input.date) } },
        create: {
          employeeId: employee.id,
          date: dateOf(input.date),
          status: input.status.toUpperCase() as never,
          checkIn: input.status === 'present' ? timeOf(input.checkIn) : null,
          checkOut: input.status === 'present' ? timeOf(input.checkOut) : null,
          note: input.note || null,
          recordedById: auth.user.id,
          recordedByName: auth.user.displayName,
        },
        update: {
          status: input.status.toUpperCase() as never,
          checkIn: input.status === 'present' ? timeOf(input.checkIn) : null,
          checkOut: input.status === 'present' ? timeOf(input.checkOut) : null,
          note: input.note || null,
          recordedById: auth.user.id,
          recordedByName: auth.user.displayName,
          updatedAt: new Date(),
        },
        include: { employee: true },
      });
      await this.audit.record(
        {
          event: 'attendance.recorded',
          area: 'attendance',
          actor: auth,
          entityType: 'attendance',
          entityId: saved.id,
          entityLabel: `${saved.employee.code} ${input.date}`,
          summary: `Recorded ${input.status} attendance for ${saved.employee.name}.`,
        },
        tx,
      );
      return saved;
    });
    return (await this.attendance(input.date)).find((item) => item.id === row.id);
  }

  private async getHrSettings(tx: Pick<Prisma.TransactionClient, 'hrSettings'> = this.prisma) {
    const row = await tx.hrSettings.findUnique({ where: { id: 1 } });
    return (row?.leaveTypes as HrSettingsInput['leaveTypes']) ?? defaults.leaveTypes;
  }

  async settings() {
    return { leaveTypes: await this.getHrSettings() };
  }

  async updateSettings(auth: Authenticated, input: HrSettingsInput) {
    if (
      new Set(input.leaveTypes.map((item) => item.key.toLowerCase())).size !==
      input.leaveTypes.length
    )
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'HR_LEAVE_TYPE_DUPLICATE',
        'Leave type keys must be unique.',
      );
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.hrSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          leaveTypes: input.leaveTypes as Prisma.InputJsonValue,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
        update: {
          leaveTypes: input.leaveTypes as Prisma.InputJsonValue,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
          updatedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          event: 'hr.settings_updated',
          area: 'employees',
          actor: auth,
          entityType: 'hr_settings',
          entityId: '1',
          summary: 'Updated leave type and entitlement defaults.',
        },
        tx,
      );
      return saved;
    });
    return { leaveTypes: row.leaveTypes as HrSettingsInput['leaveTypes'] };
  }

  private leaveView(row: Prisma.LeaveRequestGetPayload<{ include: { employee: true } }>) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      employeeName: row.employee.name,
      leaveType: row.leaveType,
      fromDate: toIsoDateInIndia(row.fromDate),
      toDate: toIsoDateInIndia(row.toDate),
      days: row.days,
      reason: row.reason,
      status: row.status.toLowerCase() as LeaveView['status'],
      submittedByName: row.submittedByName,
      decidedByName: row.decidedByName,
      decisionNote: row.decisionNote,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async leaves() {
    const rows = await this.prisma.leaveRequest.findMany({
      include: { employee: true },
      orderBy: [{ fromDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    return rows.map((row) => this.leaveView(row));
  }

  async createLeave(auth: Authenticated, input: LeaveInput) {
    const [employee, settings] = await Promise.all([
      this.prisma.employee.findUnique({ where: { id: input.employeeId } }),
      this.settings(),
    ]);
    if (!employee || employee.status !== 'ACTIVE')
      throw apiError(
        HttpStatus.NOT_FOUND,
        'EMPLOYEE_NOT_ACTIVE',
        'There is no active employee for this leave request.',
      );
    if (!settings.leaveTypes.some((type) => type.key === input.leaveType && type.active))
      throw apiError(HttpStatus.BAD_REQUEST, 'LEAVE_TYPE_INVALID', 'Choose an active leave type.');
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${employee.id}::uuid FOR UPDATE`;
      const overlap = await tx.leaveRequest.findFirst({
        where: {
          employeeId: employee.id,
          status: { in: ['SUBMITTED', 'APPROVED'] },
          fromDate: { lte: dateOf(input.toDate) },
          toDate: { gte: dateOf(input.fromDate) },
        },
      });
      if (overlap)
        throw apiError(
          HttpStatus.CONFLICT,
          'LEAVE_OVERLAP',
          'This employee already has a submitted or approved leave request over those dates.',
        );
      const saved = await tx.leaveRequest.create({
        data: {
          employeeId: employee.id,
          leaveType: input.leaveType,
          fromDate: dateOf(input.fromDate),
          toDate: dateOf(input.toDate),
          days: dayCount(input.fromDate, input.toDate),
          reason: input.reason,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
        },
        include: { employee: true },
      });
      await this.audit.record(
        {
          event: 'leave.requested',
          area: 'employees',
          actor: auth,
          entityType: 'leave_request',
          entityId: saved.id,
          entityLabel: employee.code,
          summary: `Submitted ${saved.days} day(s) of ${saved.leaveType} leave for ${employee.name}.`,
        },
        tx,
      );
      return saved;
    });
    return this.leaveView(row);
  }

  async updateLeave(auth: Authenticated, id: string, expected: string, input: LeaveInput) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leave_requests WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.leaveRequest.findUnique({ where: { id }, include: { employee: true } });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'LEAVE_NOT_FOUND', 'There is no such leave request.');
      if (
        !['DRAFT', 'RETURNED'].includes(old.status) ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'LEAVE_STALE',
          'Only a current draft or returned leave request can be changed.',
        );
      const employee = await tx.employee.findUnique({ where: { id: input.employeeId } });
      if (!employee || employee.status !== 'ACTIVE')
        throw apiError(
          HttpStatus.NOT_FOUND,
          'EMPLOYEE_NOT_ACTIVE',
          'There is no active employee for this leave request.',
        );
      const leaveTypes = await this.getHrSettings(tx);
      if (!leaveTypes.some((type) => type.key === input.leaveType && type.active))
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'LEAVE_TYPE_INVALID',
          'Choose an active leave type.',
        );
      const overlap = await tx.leaveRequest.findFirst({
        where: {
          id: { not: id },
          employeeId: employee.id,
          status: { in: ['SUBMITTED', 'APPROVED'] },
          fromDate: { lte: dateOf(input.toDate) },
          toDate: { gte: dateOf(input.fromDate) },
        },
      });
      if (overlap)
        throw apiError(
          HttpStatus.CONFLICT,
          'LEAVE_OVERLAP',
          'This employee already has a submitted or approved leave request over those dates.',
        );
      const saved = await tx.leaveRequest.update({
        where: { id },
        data: {
          employeeId: input.employeeId,
          leaveType: input.leaveType,
          fromDate: dateOf(input.fromDate),
          toDate: dateOf(input.toDate),
          days: dayCount(input.fromDate, input.toDate),
          reason: input.reason,
          status: 'SUBMITTED',
          decidedById: null,
          decidedByName: null,
          decisionNote: null,
          submittedById: auth.user.id,
          submittedByName: auth.user.displayName,
          updatedAt: new Date(),
        },
        include: { employee: true },
      });
      await this.audit.record(
        {
          event: 'leave.updated',
          area: 'employees',
          actor: auth,
          entityType: 'leave_request',
          entityId: id,
          entityLabel: saved.employee.code,
          summary: 'Updated and resubmitted a leave request.',
        },
        tx,
      );
      return saved;
    });
    return this.leaveView(row);
  }

  async leaveAction(
    auth: Authenticated,
    id: string,
    expected: string,
    action: 'approve' | 'return' | 'reject',
    note?: string,
  ) {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM leave_requests WHERE id = ${id}::uuid FOR UPDATE`;
      const old = await tx.leaveRequest.findUnique({ where: { id }, include: { employee: true } });
      if (!old)
        throw apiError(HttpStatus.NOT_FOUND, 'LEAVE_NOT_FOUND', 'There is no such leave request.');
      if (
        old.status !== 'SUBMITTED' ||
        old.updatedAt.toISOString() !== new Date(expected).toISOString()
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'LEAVE_STALE',
          'Only a current submitted leave request can be decided.',
        );
      if (action !== 'approve' && !note?.trim())
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'LEAVE_NOTE_REQUIRED',
          'Enter a reason for returning or rejecting leave.',
        );
      const status =
        action === 'approve' ? 'APPROVED' : action === 'return' ? 'RETURNED' : 'REJECTED';
      const saved = await tx.leaveRequest.update({
        where: { id },
        data: {
          status,
          decidedById: auth.user.id,
          decidedByName: auth.user.displayName,
          decisionNote: note?.trim() || null,
          updatedAt: new Date(),
        },
        include: { employee: true },
      });
      await this.audit.record(
        {
          event: `leave.${action === 'return' ? 'returned' : action === 'reject' ? 'rejected' : 'approved'}`,
          area: 'employees',
          actor: auth,
          entityType: 'leave_request',
          entityId: id,
          entityLabel: saved.employee.code,
          summary: `${action === 'approve' ? 'Approved' : action === 'return' ? 'Returned' : 'Rejected'} leave request for ${saved.employee.name}.`,
        },
        tx,
      );
      return saved;
    });
    return this.leaveView(row);
  }
}
