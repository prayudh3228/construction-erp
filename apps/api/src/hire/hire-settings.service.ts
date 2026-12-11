import { Injectable } from '@nestjs/common';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { type HireSettingsView, type UpdateHireSettings } from '@erp/shared';

@Injectable()
export class HireSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<HireSettingsView> {
    const row = await this.prisma.hireSettings.findUnique({ where: { id: 1 } });
    return {
      defaultTerms: row?.defaultTerms ?? '',
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedByName: row?.updatedByName ?? null,
    };
  }

  async update(auth: Authenticated, input: UpdateHireSettings): Promise<HireSettingsView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await tx.hireSettings.findUnique({ where: { id: 1 } });
      const saved = await tx.hireSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          defaultTerms: input.defaultTerms,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
        update: {
          defaultTerms: input.defaultTerms,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'settings.hire_updated',
          area: 'settings',
          actor: auth,
          entityType: 'hire_settings',
          entityId: '1',
          summary: 'Updated hire agreement defaults.',
          changes:
            before?.defaultTerms === input.defaultTerms
              ? []
              : [
                  {
                    field: 'defaultTerms',
                    from: before?.defaultTerms ?? null,
                    to: input.defaultTerms,
                  },
                ],
        },
        tx,
      );
      return saved;
    });
    return {
      defaultTerms: row.defaultTerms,
      updatedAt: row.updatedAt.toISOString(),
      updatedByName: row.updatedByName,
    };
  }
}
