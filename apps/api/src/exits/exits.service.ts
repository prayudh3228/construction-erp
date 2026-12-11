import { HttpStatus, Injectable } from '@nestjs/common';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { type EmployeeExitInput, type EmployeeExitValues } from '@erp/shared';
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
type ExitRow = Prisma.EmployeeExitGetPayload<object> & {
  employee?: { id: string; code: string; name: string; status: string };
};
@Injectable()
export class ExitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}
  private view(r: ExitRow) {
    return {
      ...r,
      lastWorkingDate: r.lastWorkingDate.toISOString().slice(0, 10),
      grossSettlementPaise: r.grossSettlementPaise.toString(),
      deductionsPaise: r.deductionsPaise.toString(),
      netSettlementPaise: r.netSettlementPaise.toString(),
    };
  }
  async list() {
    return (
      await this.prisma.employeeExit.findMany({
        include: { employee: { select: { id: true, code: true, name: true, status: true } } },
        orderBy: { lastWorkingDate: 'desc' },
        take: 1000,
      })
    ).map((r) => this.view(r));
  }
  private data(v: EmployeeExitValues) {
    return {
      lastWorkingDate: day(v.lastWorkingDate),
      reason: v.reason,
      clearances: v.clearances as unknown as Prisma.InputJsonValue,
      grossSettlementPaise: BigInt(v.grossSettlementPaise),
      deductionsPaise: BigInt(v.deductionsPaise),
      netSettlementPaise: BigInt(v.grossSettlementPaise) - BigInt(v.deductionsPaise),
      note: v.note ?? null,
    };
  }
  async create(a: Authenticated, v: EmployeeExitInput) {
    const employee = await this.prisma.employee.findUnique({ where: { id: v.employeeId } });
    if (!employee || employee.status !== 'ACTIVE')
      throw apiError(HttpStatus.NOT_FOUND, 'EMPLOYEE_NOT_FOUND', 'Active employee not found');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.employeeExit.create({
        data: {
          employeeId: v.employeeId,
          ...this.data(v),
          createdById: a.user.id,
          createdByName: a.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'employee.exit_created',
          area: 'employees',
          actor: a,
          entityType: 'employee_exit',
          entityId: row.id,
          entityLabel: employee.code,
          summary: `Started exit for ${employee.name}`,
        },
        tx,
      );
      return this.view(row);
    });
  }
  async update(a: Authenticated, id: string, expectedUpdatedAt: string, v: EmployeeExitValues) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employee_exits WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.employeeExit.findUnique({ where: { id } });
      if (!row) throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Exit record not found');
      if (row.status !== 'DRAFT')
        throw apiError(HttpStatus.CONFLICT, 'INVALID_STATE', 'Only a draft exit can be edited');
      if (row.updatedAt.toISOString() !== expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Exit record changed; refresh and try again');
      const next = await tx.employeeExit.update({ where: { id }, data: this.data(v) });
      await this.audit.record(
        {
          event: 'employee.exit_updated',
          area: 'employees',
          actor: a,
          entityType: 'employee_exit',
          entityId: id,
          summary: 'Changed a draft employee exit',
        },
        tx,
      );
      return this.view(next);
    });
  }
  async action(
    a: Authenticated,
    id: string,
    req: { expectedUpdatedAt: string; note?: string },
    action: 'submit' | 'approve' | 'complete',
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employee_exits WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.employeeExit.findUnique({ where: { id } });
      if (!row) throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Exit record not found');
      if (row.updatedAt.toISOString() !== req.expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Exit record changed; refresh and try again');
      if (
        (action === 'submit' && row.status !== 'DRAFT') ||
        (action === 'approve' && (row.status !== 'SUBMITTED' || row.submittedById === a.user.id)) ||
        (action === 'complete' && row.status !== 'APPROVED')
      )
        throw apiError(HttpStatus.CONFLICT, 'INVALID_STATE', 'Exit record cannot take this action');
      if (action === 'submit') {
        const c = row.clearances as Array<{ cleared: boolean }>;
        if (c.some((x) => !x.cleared))
          throw apiError(
            HttpStatus.CONFLICT,
            'CLEARANCE_PENDING',
            'Complete every clearance before submitting',
          );
      }
      const status =
        action === 'submit' ? 'SUBMITTED' : action === 'approve' ? 'APPROVED' : 'COMPLETED';
      const data: Prisma.EmployeeExitUpdateInput = {
        status,
        ...(action === 'submit'
          ? { submittedById: a.user.id, submittedByName: a.user.displayName }
          : action === 'approve'
            ? { approvedById: a.user.id, approvedByName: a.user.displayName }
            : { completedById: a.user.id, completedByName: a.user.displayName }),
      };
      const updated = await tx.employeeExit.update({ where: { id }, data });
      if (action === 'complete') {
        const employee = await tx.employee.findUnique({ where: { id: row.employeeId } });
        if (employee?.userId) {
          const user = await tx.user.findUnique({ where: { id: employee.userId } });
          if (user?.roleKey === 'admin')
            throw apiError(
              HttpStatus.CONFLICT,
              'ADMIN_ACCOUNT',
              'Handle Admin account access through User administration, not an employee exit.',
            );
          if (user?.status === 'ACTIVE') {
            const now = new Date();
            await tx.user.update({
              where: { id: user.id },
              data: { status: 'DEACTIVATED', deactivatedAt: now },
            });
            await tx.session.updateMany({
              where: { userId: user.id, revokedAt: null },
              data: { revokedAt: now, revokedReason: 'user_deactivated' },
            });
          }
        }
        await tx.employee.update({ where: { id: row.employeeId }, data: { status: 'INACTIVE' } });
      }
      const event =
        action === 'submit'
          ? 'employee.exit_submitted'
          : action === 'approve'
            ? 'employee.exit_approved'
            : 'employee.exit_completed';
      await this.audit.record(
        {
          event,
          area: 'employees',
          actor: a,
          entityType: 'employee_exit',
          entityId: id,
          summary: `${action === 'complete' ? 'Completed' : action === 'approve' ? 'Approved' : 'Submitted'} an employee exit`,
          details: {
            from: row.status,
            to: status,
            note: req.note,
            grossSettlementPaise: row.grossSettlementPaise.toString(),
            netSettlementPaise: row.netSettlementPaise.toString(),
          },
        },
        tx,
      );
      return this.view(updated);
    });
  }
}
