import { Injectable } from '@nestjs/common';
import {
  DEFAULT_PURCHASE_SETTINGS,
  OVER_BUDGET_RULES,
  type OverBudgetRule,
  RFQ_GST_RULES,
  RFQ_MIN_QUOTES_MAX,
  type RfqGstRule,
  type PurchaseSettings,
  type PurchaseSettingsView,
} from '@erp/shared';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { type Tx } from '../common/db';
import { PrismaService } from '../prisma/prisma.service';

type Db = Tx | PrismaService;

/** The purchase settings in force (defaults when the row is missing). */
export async function purchaseSettingsOf(db: Db): Promise<PurchaseSettings> {
  const row = await db.purchaseSettings.findUnique({ where: { id: 1 } });
  if (!row) return { ...DEFAULT_PURCHASE_SETTINGS };
  const rule = (OVER_BUDGET_RULES as readonly string[]).includes(row.indentOverBudget)
    ? (row.indentOverBudget as OverBudgetRule)
    : DEFAULT_PURCHASE_SETTINGS.indentOverBudget;
  const gst = (RFQ_GST_RULES as readonly string[]).includes(row.rfqGstInLandedCost)
    ? (row.rfqGstInLandedCost as RfqGstRule)
    : DEFAULT_PURCHASE_SETTINGS.rfqGstInLandedCost;
  const minQuotes =
    row.rfqMinQuotes >= 1 && row.rfqMinQuotes <= RFQ_MIN_QUOTES_MAX
      ? row.rfqMinQuotes
      : DEFAULT_PURCHASE_SETTINGS.rfqMinQuotes;
  return { indentOverBudget: rule, rfqGstInLandedCost: gst, rfqMinQuotes: minQuotes };
}

/**
 * Admin > Settings > Purchase: what happens to an indent over budget (Phase 10), and how RFQs are
 * compared (Phase 11: GST in landed cost, the minimum number of quotes).
 */
@Injectable()
export class PurchaseSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async view(): Promise<PurchaseSettingsView> {
    const row = await this.prisma.purchaseSettings.findUnique({ where: { id: 1 } });
    return {
      ...(await purchaseSettingsOf(this.prisma)),
      updatedAt: row?.updatedAt.toISOString() ?? null,
      updatedByName: row?.updatedByName ?? null,
    };
  }

  /** Fields left out keep their current value. */
  async update(
    actor: Authenticated,
    patch: Partial<PurchaseSettings>,
  ): Promise<PurchaseSettingsView> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_settings WHERE id = 1 FOR UPDATE`;
      const before = await purchaseSettingsOf(tx);
      const input: PurchaseSettings = { ...before, ...patch };
      const data = { ...input, updatedById: actor.user.id, updatedByName: actor.user.displayName };
      await tx.purchaseSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...data },
        update: data,
      });
      const changes = diffFields<PurchaseSettings>(before, input, [
        'indentOverBudget',
        'rfqGstInLandedCost',
        'rfqMinQuotes',
      ]);
      if (changes.length) {
        await this.audit.record(
          {
            event: 'settings.purchase_updated',
            area: 'settings',
            entityType: 'purchase_settings',
            entityId: '1',
            entityLabel: 'Purchase settings',
            summary: `Changed the purchase settings: ${changes.map((c) => c.field).join(', ')}`,
            changes,
          },
          tx,
        );
      }
    });
    return this.view();
  }
}
