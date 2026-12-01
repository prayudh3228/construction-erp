import { DEMO_PARTIES, DEMO_PARTY_GROUPS, demoGstin } from '@erp/shared/demo';
import { phoneKey } from '@erp/shared';
import { SecretBox } from '../../src/auth/secret-box';
import { matchKeysOf } from '../../src/parties/party-records';
import { type Seed } from './seeds';

/**
 * FAKE party master (Phase 6): demo groups under Sundry Creditors and Sundry Debtors, a dozen
 * invented parties (one switched off), two with demo bank accounts, and the demo contract
 * projects linked to their client parties.
 */
export function demoPartiesSeed(): Seed {
  return {
    name: '0007-demo-parties',
    description: 'Demo party groups, parties and bank accounts (all fake).',
    async run(tx) {
      const key = process.env.AUTH_ENCRYPTION_KEY;
      if (!key) throw new Error('Set AUTH_ENCRYPTION_KEY (see .env.example)');
      const box = new SecretBox(key, 'bank');

      const groupIds = new Map<string, string>();
      for (const g of await tx.partyGroup.findMany()) groupIds.set(g.name, g.id);
      for (const g of DEMO_PARTY_GROUPS) {
        const row = await tx.partyGroup.create({
          data: { name: g.name, parentId: groupIds.get(g.under)! },
        });
        groupIds.set(g.name, row.id);
      }

      for (const p of DEMO_PARTIES) {
        const gstin =
          p.gstRegistration === 'regular' || p.gstRegistration === 'composition'
            ? demoGstin(p.stateCode ?? '27', p.pan!)
            : null;
        const party = await tx.party.create({
          data: {
            tallyName: p.tallyName,
            legalName: p.legalName,
            matchKeys: matchKeysOf(p.tallyName, p.legalName),
            groupId: groupIds.get(p.group)!,
            isCreditor: p.isCreditor,
            isDebtor: p.isDebtor,
            constitution: p.constitution,
            gstRegistration: p.gstRegistration,
            gstin,
            pan: p.pan,
            stateCode: p.stateCode,
            city: p.city,
            phone: p.phone,
            phoneKey: phoneKey(p.phone),
            email: p.email,
            creditPeriodDays: p.creditPeriodDays,
            tdsCategoryKey: p.tdsCategory,
            active: p.active ?? true,
            inactiveReason: p.inactiveReason ?? null,
          },
        });
        if (p.bank) {
          await tx.partyBankAccount.create({
            data: {
              partyId: party.id,
              accountName: p.legalName,
              numberEncrypted: box.encrypt(p.bank.accountNumber),
              numberHash: box.hash(p.bank.accountNumber),
              numberLast4: p.bank.accountNumber.slice(-4),
              numberLength: p.bank.accountNumber.length,
              ifsc: p.bank.ifsc,
              bankName: p.bank.bankName,
              branch: p.bank.branch,
              primary: true,
            },
          });
        }
        for (const code of p.clientOf ?? []) {
          await tx.project.updateMany({ where: { code }, data: { clientPartyId: party.id } });
        }
      }
    },
  };
}
