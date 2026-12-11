import { HttpStatus, Injectable } from '@nestjs/common';
import {
  toIsoDateInIndia,
  type EmployeePayInput,
  type PayrollPolicyInput,
  type PayrollRunView,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { apiError } from '../common/api-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const dt = (v: string) => new Date(`${v}T00:00:00.000Z`);
const money = (v: string) => BigInt(v);
const rate = (amount: bigint, bp: number) => (amount * BigInt(bp)) / 10000n;
/** Money crosses the API as paise strings; JSON cannot carry bigint. */
type Jsonable<T> = T extends bigint
  ? string
  : T extends Date
    ? T
    : T extends object
      ? { [K in keyof T]: Jsonable<T[K]> }
      : T;
function paiseStrings<T>(value: T): Jsonable<T> {
  if (typeof value === 'bigint') return value.toString() as Jsonable<T>;
  if (value === null || typeof value !== 'object' || value instanceof Date) {
    return value as Jsonable<T>;
  }
  if (Array.isArray(value)) return value.map((v) => paiseStrings(v)) as Jsonable<T>;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, paiseStrings(v)]),
  ) as Jsonable<T>;
}
@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}
  async policies() {
    return paiseStrings(
      await this.prisma.payrollPolicyVersion.findMany({ orderBy: { effectiveFrom: 'desc' } }),
    );
  }
  async setPolicy(a: Authenticated, input: PayrollPolicyInput) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.payrollPolicyVersion.create({
        data: {
          ...input,
          effectiveFrom: dt(input.effectiveFrom),
          professionalTaxMonthlyPaise: money(input.professionalTaxMonthlyPaise),
          incomeTaxMonthlyPaise: money(input.incomeTaxMonthlyPaise),
          createdById: a.user.id,
          createdByName: a.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'payroll.policy_created',
          area: 'payroll',
          actor: a,
          entityType: 'payroll_policy_version',
          entityId: row.id,
          summary: 'Added a payroll policy version',
          details: input,
        },
        tx,
      );
      return paiseStrings(row);
    });
  }
  async payVersions() {
    return paiseStrings(
      await this.prisma.employeePayVersion.findMany({
        include: { employee: true },
        orderBy: [{ employee: { name: 'asc' } }, { effectiveFrom: 'desc' }],
        take: 2000,
      }),
    );
  }
  async employeeOptions() {
    return this.prisma.employee.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' },
      take: 1000,
    });
  }
  async setPay(a: Authenticated, input: EmployeePayInput) {
    const employee = await this.prisma.employee.findUnique({ where: { id: input.employeeId } });
    if (!employee || employee.status !== 'ACTIVE')
      throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Employee not found or inactive');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.employeePayVersion.create({
        data: {
          ...input,
          effectiveFrom: dt(input.effectiveFrom),
          monthlyGrossPaise: money(input.monthlyGrossPaise),
          createdById: a.user.id,
          createdByName: a.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'payroll.pay_created',
          area: 'payroll',
          actor: a,
          entityType: 'employee_pay_version',
          entityId: row.id,
          summary: 'Added an employee pay version',
          details: {
            employeeId: input.employeeId,
            effectiveFrom: input.effectiveFrom,
            monthlyGrossPaise: input.monthlyGrossPaise,
          },
        },
        tx,
      );
      return paiseStrings(row);
    });
  }
  private view(row: Prisma.PayrollRunGetPayload<{ include: { slips: true } }>): PayrollRunView {
    return {
      id: row.id,
      period: row.period,
      status: row.status.toLowerCase() as PayrollRunView['status'],
      employeeCount: row.employeeCount,
      grossPaise: row.grossPaise.toString(),
      employeeDeductionsPaise: row.employeeDeductionsPaise.toString(),
      employerContributionsPaise: row.employerContributionsPaise.toString(),
      netPaise: row.netPaise.toString(),
      updatedAt: row.updatedAt.toISOString(),
      slips: row.slips.map((s) => ({
        id: s.id,
        employeeId: s.employeeId,
        employeeCode: s.employeeCode,
        employeeName: s.employeeName,
        calendarDays: s.calendarDays,
        payableDays: s.payableDays,
        grossPaise: s.grossPaise.toString(),
        employeePfPaise: s.employeePfPaise.toString(),
        employeeEsiPaise: s.employeeEsiPaise.toString(),
        professionalTaxPaise: s.professionalTaxPaise.toString(),
        incomeTaxPaise: s.incomeTaxPaise.toString(),
        employerContributionsPaise: s.employerContributionsPaise.toString(),
        netPaise: s.netPaise.toString(),
      })),
    };
  }
  async runs() {
    return (
      await this.prisma.payrollRun.findMany({
        include: { slips: true },
        orderBy: { period: 'desc' },
        take: 60,
      })
    ).map((r) => this.view(r));
  }
  async createRun(a: Authenticated, input: { period: string }) {
    const [year, month] = input.period.split('-').map(Number);
    const days = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
    return this.prisma.$transaction(async (tx) => {
      const policy = await tx.payrollPolicyVersion.findFirst({
        where: { effectiveFrom: { lte: dt(`${input.period}-01`) } },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (!policy)
        throw apiError(
          HttpStatus.CONFLICT,
          'POLICY_REQUIRED',
          'Add an effective payroll policy before calculating this period',
        );
      const employees = await tx.employee.findMany({
        where: {
          status: 'ACTIVE',
          joinedOn: { lte: dt(`${input.period}-${String(days).padStart(2, '0')}`) },
        },
        orderBy: { code: 'asc' },
      });
      if (!employees.length)
        throw apiError(HttpStatus.CONFLICT, 'NO_EMPLOYEES', 'No active employees for this period');
      type SlipCalc = {
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        calendarDays: number;
        payableDays: number;
        grossPaise: bigint;
        employeePfPaise: bigint;
        employeeEsiPaise: bigint;
        professionalTaxPaise: bigint;
        incomeTaxPaise: bigint;
        employerContributionsPaise: bigint;
        netPaise: bigint;
        policySnapshot: Prisma.InputJsonValue;
      };
      const slips: SlipCalc[] = [];
      for (const e of employees) {
        const pay = await tx.employeePayVersion.findFirst({
          where: {
            employeeId: e.id,
            effectiveFrom: { lte: dt(`${input.period}-${String(days).padStart(2, '0')}`) },
          },
          orderBy: { effectiveFrom: 'desc' },
        });
        if (!pay) continue;
        const attendance = await tx.attendance.findMany({
          where: {
            employeeId: e.id,
            date: {
              gte: dt(`${input.period}-01`),
              lte: dt(`${input.period}-${String(days).padStart(2, '0')}`),
            },
          },
        });
        const absences = attendance.filter((x) => x.status === 'ABSENT').length;
        const half = attendance.filter((x) => x.status === 'HALF_DAY').length;
        const payable = Math.max(0, days - absences - half * 0.5);
        const gross = (pay.monthlyGrossPaise * BigInt(Math.round(payable * 2))) / BigInt(days * 2);
        const pf = rate(gross, policy.employeePfRateBp);
        const esi = rate(gross, policy.employeeEsiRateBp);
        const pt = payable ? policy.professionalTaxMonthlyPaise : 0n;
        const tax =
          rate(gross, policy.incomeTaxRateBp) + (payable ? policy.incomeTaxMonthlyPaise : 0n);
        const employer =
          rate(gross, policy.employerPfRateBp) + rate(gross, policy.employerEsiRateBp);
        slips.push({
          employeeId: e.id,
          employeeCode: e.code,
          employeeName: e.name,
          calendarDays: days,
          payableDays: Math.round(payable * 2) / 2,
          grossPaise: gross,
          employeePfPaise: pf,
          employeeEsiPaise: esi,
          professionalTaxPaise: pt,
          incomeTaxPaise: tax,
          employerContributionsPaise: employer,
          netPaise: gross - pf - esi - pt - tax,
          policySnapshot: {
            policyId: policy.id,
            effectiveFrom: toIsoDateInIndia(policy.effectiveFrom),
            employeePfRateBp: policy.employeePfRateBp,
            employeeEsiRateBp: policy.employeeEsiRateBp,
            incomeTaxRateBp: policy.incomeTaxRateBp,
            employerPfRateBp: policy.employerPfRateBp,
            employerEsiRateBp: policy.employerEsiRateBp,
          },
        });
      }
      if (!slips.length)
        throw apiError(
          HttpStatus.CONFLICT,
          'NO_PAY_VERSIONS',
          'No employees have pay effective for this period',
        );
      const sum = (key: keyof (typeof slips)[number]) =>
        slips.reduce((n, s) => n + (s[key] as bigint), 0n);
      const row = await tx.payrollRun.create({
        data: {
          period: input.period,
          employeeCount: slips.length,
          grossPaise: sum('grossPaise'),
          employeeDeductionsPaise:
            sum('employeePfPaise') +
            sum('employeeEsiPaise') +
            sum('professionalTaxPaise') +
            sum('incomeTaxPaise'),
          employerContributionsPaise: sum('employerContributionsPaise'),
          netPaise: sum('netPaise'),
          createdById: a.user.id,
          createdByName: a.user.displayName,
          slips: { create: slips },
        },
        include: { slips: true },
      });
      await this.audit.record(
        {
          event: 'payroll.run_created',
          area: 'payroll',
          actor: a,
          entityType: 'payroll_run',
          entityId: row.id,
          summary: `Calculated payroll for ${input.period}`,
          details: {
            period: input.period,
            employeeCount: slips.length,
            netPaise: row.netPaise.toString(),
          },
        },
        tx,
      );
      return this.view(row);
    });
  }
  async action(
    a: Authenticated,
    id: string,
    req: { expectedUpdatedAt: string; note?: string },
    action: 'submit' | 'approve' | 'paid',
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.payrollRun.findUnique({ where: { id }, include: { slips: true } });
      if (!row) throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Payroll run not found');
      if (row.updatedAt.toISOString() !== req.expectedUpdatedAt)
        throw apiError(HttpStatus.CONFLICT, 'STALE', 'Payroll run changed; refresh and try again');
      if (
        (action === 'submit' && row.status !== 'DRAFT') ||
        (action === 'approve' && (row.status !== 'SUBMITTED' || row.submittedById === a.user.id)) ||
        (action === 'paid' && row.status !== 'APPROVED')
      )
        throw apiError(
          HttpStatus.CONFLICT,
          'INVALID_STATE',
          'Payroll run cannot take this action in its current state',
        );
      const status = action === 'submit' ? 'SUBMITTED' : action === 'approve' ? 'APPROVED' : 'PAID';
      const data: Prisma.PayrollRunUpdateInput = {
        status,
        ...(action === 'submit'
          ? { submittedById: a.user.id, submittedByName: a.user.displayName }
          : action === 'approve'
            ? { approvedById: a.user.id, approvedByName: a.user.displayName }
            : { paidById: a.user.id, paidByName: a.user.displayName }),
      };
      const updated = await tx.payrollRun.update({ where: { id }, data, include: { slips: true } });
      const event =
        action === 'approve'
          ? 'payroll.run_approved'
          : action === 'paid'
            ? 'payroll.run_paid'
            : 'payroll.run_submitted';
      await this.audit.record(
        {
          event,
          area: 'payroll',
          actor: a,
          entityType: 'payroll_run',
          entityId: id,
          summary: `${action === 'paid' ? 'Recorded payment of' : action === 'approve' ? 'Approved' : 'Submitted'} payroll for ${row.period}`,
          details: { from: row.status, to: status, note: req.note },
        },
        tx,
      );
      return this.view(updated);
    });
  }
}
