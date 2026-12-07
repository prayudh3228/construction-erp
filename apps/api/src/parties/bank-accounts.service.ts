import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type BankAccount,
  type CreateBankAccountRequest,
  hasGrant,
  maskAccountNumber,
  PARTY_ERROR_CODES,
  type UpdateBankAccountRequest,
} from '@erp/shared';
import { AuditService, diffFields } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { SecretBox } from '../auth/secret-box';
import { apiError } from '../common/api-error';
import { isKnown, stripUndefined, type Tx, UUID } from '../common/db';
import { ENV } from '../config/config.module';
import { type Env } from '../config/env';
import { type PartyBankAccount } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { partyNotFound } from './parties.service';

function toView(a: PartyBankAccount): BankAccount {
  return {
    id: a.id,
    partyId: a.partyId,
    accountName: a.accountName,
    accountNumberMasked: maskAccountNumber(a.numberLast4, a.numberLength),
    ifsc: a.ifsc,
    bankName: a.bankName,
    branch: a.branch,
    primary: a.primary,
    active: a.active,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

function accountNotFound() {
  return apiError(
    HttpStatus.NOT_FOUND,
    PARTY_ERROR_CODES.bankAccountNotFound,
    'There is no such bank account.',
  );
}

/**
 * Parties' bank accounts (Phase 6), the sensitive `vendor_bank_details` module. Numbers are
 * encrypted at rest; answers carry only a masked number, and the full number comes from a
 * separate call that is recorded in the audit log every time (A70). A number never changes once
 * saved: changing bank details means adding the new account and switching the old one off, so
 * the audit log always shows when the bank details of a party changed.
 */
@Injectable()
export class BankAccountsService {
  private readonly box: SecretBox;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(ENV) env: Env,
  ) {
    this.box = new SecretBox(env.AUTH_ENCRYPTION_KEY, 'bank');
  }

  /** Keyed hash of a number, for "same account on another party" checks. */
  numberHash(accountNumber: string): string {
    return this.box.hash(accountNumber);
  }

  private async party(db: Tx | PrismaService, partyId: string) {
    if (!UUID.test(partyId)) throw partyNotFound();
    const party = await db.party.findUnique({ where: { id: partyId } });
    if (!party) throw partyNotFound();
    return party;
  }

  async list(partyId: string): Promise<BankAccount[]> {
    await this.party(this.prisma, partyId);
    const rows = await this.prisma.partyBankAccount.findMany({
      where: { partyId },
      orderBy: [{ active: 'desc' }, { primary: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map(toView);
  }

  /** Other parties that already hold this account number (names only). */
  async holders(tx: Tx | PrismaService, accountNumber: string, exceptPartyId?: string) {
    const rows = await tx.partyBankAccount.findMany({
      where: {
        numberHash: this.numberHash(accountNumber),
        ...(exceptPartyId ? { partyId: { not: exceptPartyId } } : {}),
      },
      select: { party: { select: { id: true, tallyName: true } } },
    });
    return [...new Map(rows.map((r) => [r.party.id, r.party.tallyName])).values()];
  }

  /** Columns for a new account (used by create and by the import). */
  newAccountData(req: CreateBankAccountRequest, partyId: string, userId: string) {
    return {
      partyId,
      accountName: req.accountName,
      numberEncrypted: this.box.encrypt(req.accountNumber),
      numberHash: this.numberHash(req.accountNumber),
      numberLast4: req.accountNumber.slice(-4),
      numberLength: req.accountNumber.length,
      ifsc: req.ifsc,
      bankName: req.bankName,
      branch: req.branch ?? null,
      primary: req.primary ?? false,
      createdById: userId,
    };
  }

  async create(
    auth: Authenticated,
    partyId: string,
    req: CreateBankAccountRequest,
  ): Promise<BankAccount> {
    if (!UUID.test(partyId)) throw partyNotFound();
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM parties WHERE id = ${partyId}::uuid FOR UPDATE`;
        const party = await this.party(tx, partyId);
        if (party.mergedIntoId) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.merged,
            'This party was merged into another one. Add the account to the party that was kept.',
          );
        }
        const others = await this.holders(tx, req.accountNumber, partyId);
        if (others.length && !req.acceptDuplicates) {
          throw apiError(
            HttpStatus.CONFLICT,
            PARTY_ERROR_CODES.possibleDuplicate,
            'Another party already has this bank account number. Check it, then save again if it is right.',
            // Names only for someone who may see the party list.
            hasGrant(auth.role.grants, 'parties', 'view')
              ? others.map((name) => `Same bank account number as ${name}`)
              : [
                  `Same bank account number as ${others.length} other ${others.length === 1 ? 'party' : 'parties'}`,
                ],
          );
        }
        const first = (await tx.partyBankAccount.count({ where: { partyId, active: true } })) === 0;
        const primary = req.primary ?? first;
        if (primary) {
          await tx.partyBankAccount.updateMany({
            where: { partyId, primary: true },
            data: { primary: false },
          });
        }
        const row = await tx.partyBankAccount.create({
          data: { ...this.newAccountData(req, partyId, auth.user.id), primary },
        });
        const view = toView(row);
        await this.audit.record(
          {
            event: 'partybank.created',
            area: 'vendor_bank_details',
            summary: `Added bank account ${view.accountNumberMasked} (${row.ifsc}) to party ${party.tallyName}`,
            entityType: 'party',
            entityId: partyId,
            entityLabel: party.tallyName,
            details: {
              bankAccountId: row.id,
              account: view.accountNumberMasked,
              ifsc: row.ifsc,
              bankName: row.bankName,
              accountName: row.accountName,
              primary,
              sameNumberOnOtherParties: others,
            },
          },
          tx,
        );
        return view;
      });
    } catch (e) {
      if (isKnown(e, 'P2002')) {
        throw apiError(
          HttpStatus.CONFLICT,
          PARTY_ERROR_CODES.possibleDuplicate,
          'This party already has this bank account number (perhaps switched off). Switch that account on instead.',
        );
      }
      throw e;
    }
  }

  async update(
    partyId: string,
    accountId: string,
    req: UpdateBankAccountRequest,
  ): Promise<BankAccount> {
    if (!UUID.test(partyId)) throw partyNotFound();
    if (!UUID.test(accountId)) throw accountNotFound();
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM parties WHERE id = ${partyId}::uuid FOR UPDATE`;
      const party = await this.party(tx, partyId);
      if (party.mergedIntoId) {
        throw apiError(
          HttpStatus.CONFLICT,
          PARTY_ERROR_CODES.merged,
          'This party was merged into another one; its bank accounts stay switched off.',
        );
      }
      const row = await tx.partyBankAccount.findFirst({ where: { id: accountId, partyId } });
      if (!row) throw accountNotFound();
      const before = toView(row);
      const after = { ...before, ...stripUndefined(req) };
      // A switched-off account cannot be the primary one.
      if (after.active === false) after.primary = false;
      const changes = diffFields(before, after, [
        'accountName',
        'ifsc',
        'bankName',
        'branch',
        'primary',
        'active',
      ]);
      if (changes.length === 0) return before;
      if (after.primary && !before.primary) {
        await tx.partyBankAccount.updateMany({
          where: { partyId, primary: true, id: { not: accountId } },
          data: { primary: false },
        });
      }
      const saved = await tx.partyBankAccount.update({
        where: { id: accountId },
        data: {
          accountName: after.accountName,
          ifsc: after.ifsc,
          bankName: after.bankName,
          branch: after.branch,
          primary: after.primary,
          active: after.active,
        },
      });
      await this.audit.record(
        {
          event: 'partybank.updated',
          area: 'vendor_bank_details',
          summary: `Changed bank account ${before.accountNumberMasked} of party ${party.tallyName}`,
          entityType: 'party',
          entityId: partyId,
          entityLabel: party.tallyName,
          changes,
          details: { bankAccountId: accountId, account: before.accountNumberMasked },
        },
        tx,
      );
      return toView(saved);
    });
  }

  /** The full number, recorded in the audit log (viewing sensitive data, A70). */
  async reveal(partyId: string, accountId: string): Promise<{ accountNumber: string }> {
    if (!UUID.test(accountId)) throw accountNotFound();
    const party = await this.party(this.prisma, partyId);
    const row = await this.prisma.partyBankAccount.findFirst({
      where: { id: accountId, partyId },
    });
    if (!row) throw accountNotFound();
    const accountNumber = this.box.decrypt(row.numberEncrypted);
    await this.audit.record({
      event: 'partybank.viewed',
      area: 'vendor_bank_details',
      summary: `Viewed the full number of bank account ${maskAccountNumber(row.numberLast4, row.numberLength)} of party ${party.tallyName}`,
      entityType: 'party',
      entityId: partyId,
      entityLabel: party.tallyName,
      details: { bankAccountId: accountId },
    });
    return { accountNumber };
  }
}
