import { HttpStatus, Injectable } from '@nestjs/common';
import {
  createBankAccountRequestSchema,
  createPartyRequestSchema,
  type CreateBankAccountRequest,
  type CreatePartyRequest,
  type Constitution,
  describeDuplicate,
  hasGrant,
  nameKey,
  PARTY_BANK_COLUMNS,
  PARTY_IMPORT_REQUIRED,
  PARTY_IMPORT_COLUMNS,
  type PartyDuplicate,
  type PartyImportRequest,
  type PartyImportResult,
  type PartyImportRow,
  parseConstitution,
  parseGstRegistration,
  parseStateCode,
  parseYesNo,
  withGstinDefaults,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { type Authenticated } from '../auth/auth.service';
import { apiError } from '../common/api-error';
import { isKnown, type Tx } from '../common/db';
import { type Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BankAccountsService } from './bank-accounts.service';
import { partyData, uniqueClash } from './parties.service';
import {
  type DescribedGroup,
  duplicateReasons,
  identityKeys,
  loadGroups,
  matchKeysOf,
  toDuplicate,
} from './party-records';

type Row = PartyImportResult['rows'][number];

interface Prepared {
  line: number;
  result: Row;
  party?: CreatePartyRequest;
  bank?: CreateBankAccountRequest;
  groupPath?: string;
}

const HEADER: Record<string, string> = Object.fromEntries(
  PARTY_IMPORT_COLUMNS.map((c) => [c.key, c.header]),
);

/** The constitution a PAN's fourth letter points at, when the file leaves it out. */
const FROM_PAN: Record<string, Constitution> = {
  P: 'individual',
  H: 'huf',
  F: 'firm',
  C: 'company',
  T: 'trust',
  A: 'aop',
  B: 'aop',
  G: 'government',
  L: 'government',
  J: 'government',
};

/**
 * Bulk import of parties (Phase 6). Every row is checked the same way as the New party form,
 * plus against the other rows of the file. Saving is all or nothing: if any row has an error,
 * nothing is saved; rows that only look like duplicates are skipped unless the user accepted
 * them.
 */
@Injectable()
export class PartyImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly banks: BankAccountsService,
  ) {}

  async run(auth: Authenticated, req: PartyImportRequest): Promise<PartyImportResult> {
    const accepted = new Set(req.acceptDuplicateLines ?? []);
    const lines = req.rows.map((r) => r.line);
    if (new Set(lines).size !== lines.length) {
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Some fields are missing or invalid.',
        ['rows: Each row needs its own line number.'],
      );
    }
    const mayAddBank = hasGrant(auth.role.grants, 'vendor_bank_details', 'create');

    const work = async (tx: Tx) => {
      // Groups cannot be switched off or removed while the import saves (a short table).
      if (!req.dryRun) await tx.$queryRaw`SELECT id FROM party_groups FOR SHARE`;
      const prepared = await this.prepare(tx, req.rows, mayAddBank);
      const result = (rows: Row[], created: number): PartyImportResult => ({
        dryRun: req.dryRun,
        rows,
        ready: rows.filter((r) => r.status === 'ready').length,
        errors: rows.filter((r) => r.status === 'error').length,
        duplicates: rows.filter((r) => r.status === 'duplicate').length,
        created,
        skipped: rows.filter((r) => r.status === 'skipped').length,
      });
      const hasErrors = prepared.some((p) => p.result.status === 'error');
      if (req.dryRun || hasErrors)
        return result(
          prepared.map((p) => p.result),
          0,
        );

      let created = 0;
      const createdNames: string[] = [];
      for (const p of prepared) {
        if (p.result.status === 'duplicate' && !accepted.has(p.line)) {
          p.result.status = 'skipped';
          continue;
        }
        const party = p.party!;
        const { acceptDuplicates: _a, ...fields } = party;
        const row = await tx.party.create({
          data: {
            ...(partyData(fields) as Prisma.PartyUncheckedCreateInput),
            matchKeys: matchKeysOf(party.tallyName, party.legalName),
            createdById: auth.user.id,
          },
        });
        if (p.bank) {
          const account = await tx.partyBankAccount.create({
            data: { ...this.banks.newAccountData(p.bank, row.id, auth.user.id), primary: true },
          });
          const masked = `XXXX${p.bank.accountNumber.slice(-4)}`;
          await this.audit.record(
            {
              event: 'partybank.created',
              area: 'vendor_bank_details',
              summary: `Added bank account ${masked} (${account.ifsc}) to party ${row.tallyName} (import, line ${p.line})`,
              entityType: 'party',
              entityId: row.id,
              entityLabel: row.tallyName,
              details: {
                bankAccountId: account.id,
                account: masked,
                ifsc: account.ifsc,
                bankName: account.bankName,
                accountName: account.accountName,
                primary: true,
                import: true,
              },
            },
            tx,
          );
        }
        await this.audit.record(
          {
            event: 'party.created',
            area: 'parties',
            summary: `Added party ${row.tallyName} under ${p.groupPath ?? ''} (import, line ${p.line})`,
            entityType: 'party',
            entityId: row.id,
            entityLabel: row.tallyName,
            details: {
              import: true,
              line: p.line,
              gstin: row.gstin,
              pan: row.pan,
              bankAccount: p.bank ? `XXXX${p.bank.accountNumber.slice(-4)}` : null,
              acceptedDuplicates: p.result.status === 'duplicate',
            },
          },
          tx,
        );
        p.result.status = 'created';
        p.result.partyId = row.id;
        created += 1;
        createdNames.push(row.tallyName);
      }
      if (created > 0) {
        await this.audit.record(
          {
            event: 'party.imported',
            area: 'parties',
            summary: `Imported ${created} parties from a file of ${req.rows.length} rows`,
            details: {
              rows: req.rows.length,
              created,
              skipped: prepared.filter((p) => p.result.status === 'skipped').length,
              parties: createdNames.slice(0, 50),
            },
          },
          tx,
        );
      }
      return result(
        prepared.map((p) => p.result),
        created,
      );
    };

    if (req.dryRun) return work(this.prisma as unknown as Tx);
    try {
      return await this.prisma.$transaction(work, { timeout: 120_000, maxWait: 10_000 });
    } catch (e) {
      if (isKnown(e, 'P2002')) uniqueClash(e);
      throw e;
    }
  }

  private async prepare(
    tx: Tx,
    rows: PartyImportRequest['rows'],
    mayAddBank: boolean,
  ): Promise<Prepared[]> {
    const [groups, categories, existing] = await Promise.all([
      loadGroups(tx),
      tx.tdsCategory.findMany(),
      tx.party.findMany({
        select: {
          id: true,
          tallyName: true,
          legalName: true,
          matchKeys: true,
          gstin: true,
          pan: true,
          phoneKey: true,
          email: true,
          active: true,
          mergedIntoId: true,
          mergedInto: { select: { tallyName: true } },
        },
      }),
    ]);

    const out: Prepared[] = [];
    const seen: {
      line: number;
      keys: ReturnType<typeof identityKeys>;
      bankHash: string | null;
      name: string;
    }[] = [];
    for (const { line, values } of rows) {
      const errors: string[] = [];
      const duplicates: string[] = [];
      const result: Row = {
        line,
        tallyName: values.tallyName ?? '',
        status: 'ready',
        errors,
        duplicates,
        partyId: null,
      };
      const prepared: Prepared = { line, result };
      out.push(prepared);

      for (const key of PARTY_IMPORT_REQUIRED) {
        if (!values[key]) errors.push(`${HEADER[key]}: this column is empty.`);
      }
      const party = this.toRequest(values, groups, categories, errors);
      const bank = this.toBank(values, party, mayAddBank, errors);
      if (errors.length || !party) {
        result.status = 'error';
        continue;
      }
      const parsed = createPartyRequestSchema.safeParse(party);
      if (!parsed.success) {
        for (const i of parsed.error.issues) {
          const col =
            i.path[0] === 'tdsCategory'
              ? 'TDS category'
              : (HEADER[String(i.path[0])] ?? String(i.path[0]));
          errors.push(`${col}: ${i.message}`);
        }
        result.status = 'error';
        continue;
      }
      const req = withGstinDefaults(parsed.data);
      result.tallyName = req.tallyName;
      const group = groups.find((g) => g.id === req.groupId)!;
      const fits = group.nature === 'creditor' ? req.isCreditor : req.isDebtor;
      if (!fits) {
        errors.push(
          `Group: a party under ${group.path} must be a ${group.nature}. Fix the ${group.nature === 'creditor' ? 'Creditor' : 'Debtor'} column or the group.`,
        );
      }

      // Against the database: hard matches are errors, soft ones need the user's say-so.
      const keys = identityKeys(req);
      const found: PartyDuplicate[] = existing
        .map((r) => toDuplicate(r, duplicateReasons(keys, r)))
        .filter((d) => d.reasons.length > 0);
      for (const d of found) {
        if (d.blocking) errors.push(`Already in the party master: ${describeDuplicate(d)}.`);
        else duplicates.push(`Looks like ${d.tallyName}: ${describeDuplicate(d)}.`);
      }
      const bankHash = bank ? this.banks.numberHash(bank.accountNumber) : null;
      if (bank) {
        for (const name of await this.banks.holders(tx, bank.accountNumber)) {
          duplicates.push(`Same bank account number as ${name}.`);
        }
      }
      // Against earlier rows of the same file.
      for (const s of seen) {
        if (keys.tallyName && s.keys.tallyName === keys.tallyName) {
          errors.push(`The same Tally ledger name is on line ${s.line}.`);
        } else if (keys.gstin && s.keys.gstin === keys.gstin) {
          errors.push(`The same GSTIN is on line ${s.line}.`);
        } else {
          const soft =
            (keys.pan && s.keys.pan === keys.pan) ||
            keys.matchKeys.some((k) => s.keys.matchKeys.includes(k)) ||
            (keys.phone && s.keys.phone === keys.phone) ||
            (keys.email && s.keys.email === keys.email) ||
            (bankHash && s.bankHash === bankHash);
          if (soft) duplicates.push(`Looks like ${s.name} on line ${s.line}.`);
        }
      }
      seen.push({ line, keys, bankHash, name: req.tallyName });

      prepared.party = req;
      prepared.groupPath = group.path;
      if (bank) prepared.bank = bank;
      result.status = errors.length ? 'error' : duplicates.length ? 'duplicate' : 'ready';
    }
    return out;
  }

  /** One file row as a New party request; problems go into `errors`. */
  private toRequest(
    v: PartyImportRow,
    groups: readonly DescribedGroup[],
    categories: { key: string; name: string; active: boolean }[],
    errors: string[],
  ): Record<string, unknown> | null {
    let group: DescribedGroup | undefined;
    if (v.group) {
      const k = nameKey(v.group);
      group = groups.find((g) => nameKey(g.name) === k || nameKey(g.path) === k);
      if (!group) errors.push(`Group: there is no group called "${v.group}". Add it first.`);
      else if (!group.active) errors.push(`Group: ${group.path} is switched off.`);
    }

    const yesNo = (key: 'creditor' | 'debtor') => {
      const parsed = parseYesNo(v[key]);
      if (parsed === 'invalid') {
        errors.push(`${HEADER[key]}: write Yes or No.`);
        return null;
      }
      return parsed;
    };
    let isCreditor = yesNo('creditor');
    let isDebtor = yesNo('debtor');
    // Left empty: the role the group stands for.
    if (isCreditor === null && isDebtor === null && group) {
      isCreditor = group.nature === 'creditor';
      isDebtor = group.nature === 'debtor';
    }

    const gstin = v.gstin?.trim().toUpperCase() || null;
    const pan = v.pan?.trim().toUpperCase() || null;
    let constitution: Constitution | null;
    if (v.constitution) {
      constitution = parseConstitution(v.constitution);
      if (!constitution)
        errors.push(`Constitution: "${v.constitution}" is not one of the choices.`);
    } else {
      const fourth = (pan ?? gstin?.slice(2, 12) ?? '')[3];
      constitution = (fourth && FROM_PAN[fourth]) || 'other';
    }
    let gstRegistration = gstin ? 'regular' : 'unregistered';
    if (v.gstRegistration) {
      const parsed = parseGstRegistration(v.gstRegistration);
      if (!parsed)
        errors.push(`GST registration: "${v.gstRegistration}" is not one of the choices.`);
      else gstRegistration = parsed;
    }
    let stateCode: string | null = null;
    if (v.state) {
      stateCode = parseStateCode(v.state);
      if (!stateCode) errors.push(`State: "${v.state}" is not an Indian state or GST state code.`);
    }
    let creditPeriodDays: number | null = null;
    if (v.creditPeriodDays) {
      creditPeriodDays = /^[0-9]{1,4}$/.test(v.creditPeriodDays.trim())
        ? Number(v.creditPeriodDays.trim())
        : NaN;
      if (Number.isNaN(creditPeriodDays)) {
        errors.push('Credit period (days): write a whole number of days.');
        creditPeriodDays = null;
      }
    }
    let tdsCategory: string | null = null;
    if (v.tdsCategory) {
      const k = nameKey(v.tdsCategory);
      const found = categories.find((c) => c.key === k || nameKey(c.name) === k);
      if (!found || !found.active) {
        errors.push(`TDS category: "${v.tdsCategory}" is not in the TDS categories list.`);
      } else tdsCategory = found.key;
    }
    if (!group) return null;
    return {
      tallyName: v.tallyName ?? '',
      legalName: v.legalName ?? '',
      groupId: group.id,
      isCreditor: isCreditor ?? false,
      isDebtor: isDebtor ?? false,
      constitution,
      gstRegistration,
      gstin,
      pan,
      stateCode,
      address: v.address ?? null,
      city: v.city ?? null,
      pinCode: v.pinCode ?? null,
      contactPerson: v.contactPerson ?? null,
      phone: v.phone ?? null,
      email: v.email ?? null,
      creditPeriodDays,
      tdsCategory,
      notes: v.notes ?? null,
    };
  }

  private toBank(
    v: PartyImportRow,
    party: Record<string, unknown> | null,
    mayAddBank: boolean,
    errors: string[],
  ): CreateBankAccountRequest | undefined {
    if (!PARTY_BANK_COLUMNS.some((k) => v[k])) return undefined;
    if (!mayAddBank) {
      errors.push(
        'Bank details: you may not add bank details. Clear the bank columns, or ask Finance.',
      );
      return undefined;
    }
    const parsed = createBankAccountRequestSchema.safeParse({
      accountName: v.bankAccountName ?? (party?.legalName as string | undefined) ?? '',
      accountNumber: v.bankAccountNumber ?? '',
      ifsc: v.bankIfsc ?? '',
      bankName: v.bankName ?? '',
      branch: v.bankBranch ?? null,
    });
    if (!parsed.success) {
      const names: Record<string, string> = {
        accountName: 'Bank account name',
        accountNumber: 'Bank account number',
        ifsc: 'IFSC',
        bankName: 'Bank name',
        branch: 'Bank branch',
      };
      for (const i of parsed.error.issues) {
        errors.push(`${names[String(i.path[0])] ?? 'Bank details'}: ${i.message}`);
      }
      return undefined;
    }
    return parsed.data;
  }
}
