import { type PrismaClient } from '../../src/generated/prisma/client';
import { demoBaselineRolesSeed } from './demo-baseline-roles';
import { demoCompanySeed } from './demo-company';
import { demoDocumentsSeed } from './demo-documents';
import { demoEstimatesSeed } from './demo-estimates';
import { demoScheduleSeed } from './demo-schedule';
import { demoIndentsSeed } from './demo-indents';
import { demoMaterialsSeed } from './demo-materials';
import { demoRfqsSeed } from './demo-rfqs';
import { demoRfqDirectorSeed } from './demo-rfq-director';
import { demoPurchaseOrdersSeed } from './demo-purchase-orders';
import { demoTwoFactorRekeySeed, demoTwoFactorSeed } from './demo-two-factor';
import { demoPartiesSeed } from './demo-parties';
import { demoProjectMasterSeed } from './demo-project-master';
import { demoProjectsSeed } from './demo-projects';
import { demoUsersSeed } from './demo-users';
import { demoStockSeed } from './demo-stock';
import { demoStockReceiptSeed } from './demo-stock-receipt';
import { demoStockMovementsSeed } from './demo-stock-movements';
import { demoBillsPaymentsSeed } from './demo-bills-payments';
import { demoHrSeed } from './demo-hr';
import { demoSalesSeed } from './demo-sales';
import { demoPurchaseManagerSeed } from './demo-purchase-manager';

/**
 * A seed adds FAKE demo data only. Never put real names, PANs, GSTINs or bank details here.
 * Seeds run in name order, once each; the name is recorded in seed_runs.
 * To change demo data later, add a new seed rather than editing an applied one.
 */
export interface Seed {
  name: string;
  description: string;
  run(
    tx: Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>,
  ): Promise<void>;
}

export const seeds: Seed[] = [
  {
    name: '0000-baseline',
    description: 'Marks the empty baseline. Later phases add demo data in new seeds.',
    async run() {
      // Nothing to insert yet: Phase 0 has no business tables.
    },
  },
  demoUsersSeed(),
  demoTwoFactorSeed(),
  demoTwoFactorRekeySeed(),
  demoProjectsSeed(),
  demoCompanySeed(),
  demoProjectMasterSeed(),
  demoPartiesSeed(),
  demoDocumentsSeed(),
  demoEstimatesSeed(),
  demoScheduleSeed(),
  demoBaselineRolesSeed(),
  demoIndentsSeed(),
  demoMaterialsSeed(),
  demoRfqsSeed(),
  demoRfqDirectorSeed(),
  demoPurchaseOrdersSeed(),
  demoStockSeed(),
  demoStockReceiptSeed(),
  demoStockMovementsSeed(),
  demoBillsPaymentsSeed(),
  demoHrSeed(),
  demoSalesSeed(),
  demoPurchaseManagerSeed(),
];
