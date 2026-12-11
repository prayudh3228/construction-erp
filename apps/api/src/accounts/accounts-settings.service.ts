import { Injectable } from '@nestjs/common';
import {
  DEFAULT_PAYMENT_METHODS,
  type AccountsSettingsView,
  type UpdateAccountsSettings,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AccountsSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(
    row: { paymentMethods: Prisma.JsonValue; updatedAt: Date; updatedByName: string | null } | null,
  ): AccountsSettingsView {
    const paymentMethods = Array.isArray(row?.paymentMethods)
      ? (row.paymentMethods as AccountsSettingsView['paymentMethods'])
      : [...DEFAULT_PAYMENT_METHODS];
    return {
      paymentMethods,
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedByName: row?.updatedByName ?? null,
    };
  }

  async get(): Promise<AccountsSettingsView> {
    return this.view(await this.prisma.accountsSettings.findUnique({ where: { id: 1 } }));
  }

  async update(auth: Authenticated, input: UpdateAccountsSettings): Promise<AccountsSettingsView> {
    const before = await this.prisma.accountsSettings.findUnique({ where: { id: 1 } });
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.accountsSettings.upsert({
        where: { id: 1 },
        create: {
          id: 1,
          paymentMethods: input.paymentMethods as Prisma.InputJsonValue,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
        update: {
          paymentMethods: input.paymentMethods as Prisma.InputJsonValue,
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'accounts_settings.updated',
          area: 'settings',
          actor: auth,
          entityType: 'accounts_settings',
          entityId: '1',
          entityLabel: 'Accounts',
          summary: 'Updated the payment method list.',
          changes: [
            {
              field: 'paymentMethods',
              from: this.view(before).paymentMethods,
              to: input.paymentMethods,
            },
          ],
        },
        tx,
      );
      return saved;
    });
    return this.view(row);
  }
}
