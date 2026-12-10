import { Injectable } from '@nestjs/common';
import { type Authenticated } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../access/project-access.service';
@Injectable()
export class ReportsService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: ProjectAccessService,
  ) {}
  async overview(a: Authenticated, projectId?: string) {
    if (projectId) await this.access.assertVisible(a, projectId);
    const projects = await this.db.project.findMany({
      where: { ...this.access.projectWhere(a), ...(projectId ? { id: projectId } : {}) },
      select: { id: true, code: true, name: true, status: true },
      orderBy: { code: 'asc' },
      take: 1000,
    });
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const ids = projects.map((p) => p.id);
    const [tasks, compliance, orders, bills, closures] = await Promise.all([
      this.db.scheduleTask.groupBy({
        by: ['projectId'],
        where: {
          projectId: { in: ids },
          actualFinish: null,
          forecastFinish: { lt: today },
          percentComplete: { lt: 100 },
        },
        _count: { _all: true },
      }),
      this.db.complianceRecord.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids }, status: { not: 'CLOSED' } },
        _count: { _all: true },
      }),
      this.db.purchaseOrder.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids }, status: 'SUBMITTED' },
        _count: { _all: true },
      }),
      this.db.vendorBill.groupBy({
        by: ['projectId'],
        where: { projectId: { in: ids }, status: 'SUBMITTED' },
        _count: { _all: true },
      }),
      this.db.projectClosure.findMany({
        where: { projectId: { in: ids }, status: 'SUBMITTED' },
        select: { projectId: true },
      }),
    ]);
    const countMap = (xs: { projectId: string; _count: { _all: number } }[]) =>
      new Map(xs.map((x) => [x.projectId, x._count._all]));
    const taskCounts = countMap(tasks),
      complianceCounts = countMap(compliance),
      orderCounts = countMap(orders),
      billCounts = countMap(bills);
    const closeoutIds = new Set(closures.map((c) => c.projectId));
    const rows = projects.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      status: p.status.toLowerCase(),
      overdueTasks: taskCounts.get(p.id) ?? 0,
      openCompliance: complianceCounts.get(p.id) ?? 0,
      pendingOrders: orderCounts.get(p.id) ?? 0,
      pendingBills: billCounts.get(p.id) ?? 0,
      closeoutReview: closeoutIds.has(p.id),
    }));
    return {
      projectCount: rows.length,
      activeProjects: rows.filter((p) => p.status === 'active').length,
      overdueTasks: rows.reduce((sum, p) => sum + p.overdueTasks, 0),
      openCompliance: rows.reduce((sum, p) => sum + p.openCompliance, 0),
      pendingOrders: rows.reduce((sum, p) => sum + p.pendingOrders, 0),
      pendingBills: rows.reduce((sum, p) => sum + p.pendingBills, 0),
      closeoutsAwaitingReview: rows.filter((p) => p.closeoutReview).length,
      projects: rows,
    };
  }
}
