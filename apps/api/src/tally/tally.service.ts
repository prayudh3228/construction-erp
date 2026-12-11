import { HttpStatus, Injectable } from '@nestjs/common';
import {
  toIsoDateInIndia,
  toRupeeString,
  type TallyExportInput,
  type TallyMappingInput,
  type TallyOpeningImportInput,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { ProjectAccessService } from '../access/project-access.service';
import { apiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';

const dateOf = (value: string) => new Date(`${value}T00:00:00.000Z`);
const escapeCsv = (value: string) => `"${value.replaceAll('"', '""')}"`;
const escapeXml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

@Injectable()
export class TallyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  async mappings() {
    const [accounts, mappings] = await Promise.all([
      this.prisma.journalAccount.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.tallyLedgerMapping.findMany(),
    ]);
    return accounts.map((account) => ({
      accountId: account.id,
      code: account.code,
      name: account.name,
      active: account.active,
      ledgerName: mappings.find((mapping) => mapping.accountId === account.id)?.ledgerName ?? null,
    }));
  }

  async updateMappings(auth: Authenticated, input: TallyMappingInput) {
    const names = input.mappings.map((mapping) =>
      mapping.ledgerName.trim().toLocaleLowerCase('en-IN'),
    );
    if (
      new Set(names).size !== names.length ||
      new Set(input.mappings.map((mapping) => mapping.accountId)).size !== input.mappings.length
    )
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'TALLY_MAPPING_DUPLICATE',
        'Tally ledger names and ERP accounts must be unique.',
      );
    const accountIds = input.mappings.map((mapping) => mapping.accountId);
    const accounts = await this.prisma.journalAccount.findMany({
      where: { id: { in: accountIds } },
    });
    if (accounts.length !== accountIds.length)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'TALLY_ACCOUNT_MISSING',
        'Reload the account list before saving mappings.',
      );
    await this.prisma.$transaction(async (tx) => {
      for (const mapping of input.mappings)
        await tx.tallyLedgerMapping.upsert({
          where: { accountId: mapping.accountId },
          create: {
            accountId: mapping.accountId,
            ledgerName: mapping.ledgerName.trim(),
            updatedById: auth.user.id,
            updatedByName: auth.user.displayName,
          },
          update: {
            ledgerName: mapping.ledgerName.trim(),
            active: true,
            updatedById: auth.user.id,
            updatedByName: auth.user.displayName,
            updatedAt: new Date(),
          },
        });
      await tx.tallyLedgerMapping.updateMany({
        where: {
          accountId: {
            notIn: accountIds.length ? accountIds : ['00000000-0000-0000-0000-000000000000'],
          },
        },
        data: {
          active: false,
          updatedAt: new Date(),
          updatedById: auth.user.id,
          updatedByName: auth.user.displayName,
        },
      });
      await this.audit.record(
        {
          event: 'tally.mapping_updated',
          area: 'tally',
          actor: auth,
          entityType: 'tally_ledger_mapping',
          summary: 'Updated Tally ledger mappings.',
          details: { count: input.mappings.length },
        },
        tx,
      );
    });
    return this.mappings();
  }

  async openingImports() {
    const rows = await this.prisma.tallyOpeningImport.findMany({
      include: { rows: true },
      orderBy: { asOfDate: 'desc' },
      take: 100,
    });
    return rows.map((batch) => ({
      id: batch.id,
      sourceName: batch.sourceName,
      sourceReference: batch.sourceReference,
      asOfDate: toIsoDateInIndia(batch.asOfDate),
      rowCount: batch.rowCount,
      debitPaise: batch.rows.reduce((sum, row) => sum + row.debitPaise, 0n).toString(),
      creditPaise: batch.rows.reduce((sum, row) => sum + row.creditPaise, 0n).toString(),
      createdAt: batch.createdAt.toISOString(),
    }));
  }

  async importOpening(auth: Authenticated, input: TallyOpeningImportInput) {
    const duplicate = await this.prisma.tallyOpeningImport.findUnique({
      where: { sourceReference: input.sourceReference },
      select: { id: true },
    });
    if (duplicate)
      throw apiError(
        HttpStatus.CONFLICT,
        'TALLY_OPENING_DUPLICATE_SOURCE',
        'This source reference has already been imported.',
      );
    const accountIds = [...new Set(input.rows.map((row) => row.accountId))];
    if (accountIds.length !== input.rows.length)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'TALLY_OPENING_DUPLICATE_ACCOUNT',
        'An opening import can contain each account only once.',
      );
    const [accounts, mappings] = await Promise.all([
      this.prisma.journalAccount.findMany({ where: { id: { in: accountIds }, active: true } }),
      this.prisma.tallyLedgerMapping.findMany({
        where: { accountId: { in: accountIds }, active: true },
      }),
    ]);
    if (accounts.length !== accountIds.length || mappings.length !== accountIds.length)
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'TALLY_OPENING_UNMAPPED',
        'Every opening balance row must refer to an active account with an active Tally ledger mapping.',
      );
    const batch = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.tallyOpeningImport.create({
        data: {
          sourceName: input.sourceName,
          sourceReference: input.sourceReference,
          asOfDate: dateOf(input.asOfDate),
          rowCount: input.rows.length,
          importedById: auth.user.id,
          importedByName: auth.user.displayName,
        },
      });
      await tx.tallyOpeningBalanceRow.createMany({
        data: input.rows.map((row) => ({
          importId: saved.id,
          accountId: row.accountId,
          debitPaise: BigInt(row.debitPaise),
          creditPaise: BigInt(row.creditPaise),
        })),
      });
      await this.audit.record(
        {
          event: 'tally.opening_imported',
          area: 'tally',
          actor: auth,
          entityType: 'tally_opening_import',
          entityId: saved.id,
          entityLabel: input.sourceReference,
          summary: `Imported ${input.rows.length} Tally opening balances.`,
          details: { asOfDate: input.asOfDate, sourceName: input.sourceName },
        },
        tx,
      );
      return saved;
    });
    return { id: batch.id, sourceReference: batch.sourceReference, rowCount: batch.rowCount };
  }

  async exportJournals(auth: Authenticated, input: TallyExportInput) {
    const rows = await this.prisma.manualJournal.findMany({
      where: {
        status: 'APPROVED',
        date: { gte: dateOf(input.from), lte: dateOf(input.to) },
        tallyExport: null,
      },
      include: {
        lines: {
          include: {
            account: { include: { tallyMapping: true } },
            project: { select: { assignments: { select: { userId: true } } } },
          },
          orderBy: { position: 'asc' },
        },
      },
      orderBy: [{ date: 'asc' }, { number: 'asc' }],
      take: 1000,
    });
    const visible = rows.filter((journal) =>
      journal.lines.every(
        (line) =>
          !line.projectId ||
          auth.role.allProjects ||
          line.project?.assignments.some((assignment) => assignment.userId === auth.user.id),
      ),
    );
    if (visible.length === 0)
      throw apiError(
        HttpStatus.CONFLICT,
        'TALLY_EXPORT_EMPTY',
        'There are no unexported approved journals in this date range.',
      );
    const missing = visible.flatMap((journal) =>
      journal.lines
        .filter((line) => !line.account.tallyMapping?.active)
        .map((line) => line.account.code),
    );
    if (missing.length)
      throw apiError(
        HttpStatus.CONFLICT,
        'TALLY_EXPORT_UNMAPPED',
        `Add active Tally mappings for accounts: ${[...new Set(missing)].join(', ')}.`,
      );
    const messages = visible
      .map((journal) => {
        const date = toIsoDateInIndia(journal.date).replaceAll('-', '');
        const entries = journal.lines
          .map((line) => {
            const positive = line.debitPaise > 0n;
            const amount = positive ? line.debitPaise : line.creditPaise;
            const signed = positive ? amount : -amount;
            return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${escapeXml(line.account.tallyMapping!.ledgerName)}</LEDGERNAME><ISDEEMEDPOSITIVE>${positive ? 'No' : 'Yes'}</ISDEEMEDPOSITIVE><AMOUNT>${toRupeeString(signed as never)}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
          })
          .join('');
        return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${escapeXml(input.voucherType)}" ACTION="Create"><DATE>${date}</DATE><VOUCHERTYPENAME>${escapeXml(input.voucherType)}</VOUCHERTYPENAME><VOUCHERNUMBER>${escapeXml(journal.number ?? journal.id)}</VOUCHERNUMBER><NARRATION>${escapeXml(journal.narration)}</NARRATION>${entries}</VOUCHER></TALLYMESSAGE>`;
      })
      .join('');
    const xml = `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(input.companyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>${messages}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
    const csvRows = ['date,voucher_number,voucher_type,ledger_name,narration,debit,credit'];
    for (const journal of visible)
      for (const line of journal.lines) {
        csvRows.push(
          [
            toIsoDateInIndia(journal.date),
            journal.number ?? journal.id,
            input.voucherType,
            line.account.tallyMapping!.ledgerName,
            journal.narration,
            toRupeeString((line.debitPaise > 0n ? line.debitPaise : 0n) as never),
            toRupeeString((line.creditPaise > 0n ? line.creditPaise : 0n) as never),
          ]
            .map(escapeCsv)
            .join(','),
        );
      }
    const csv = csvRows.join('\r\n');
    const batch = await this.prisma.$transaction(async (tx) => {
      for (const id of visible.map((journal) => journal.id).sort())
        await tx.$queryRaw`SELECT id FROM manual_journals WHERE id = ${id}::uuid FOR UPDATE`;
      const alreadyExported = await tx.tallyExportedJournal.findMany({
        where: { journalId: { in: visible.map((journal) => journal.id) } },
        select: { journalId: true },
      });
      if (alreadyExported.length)
        throw apiError(
          HttpStatus.CONFLICT,
          'TALLY_ALREADY_EXPORTED',
          'One or more journals were exported in another batch. Reload and try again.',
        );
      const saved = await tx.tallyExportBatch.create({
        data: {
          fromDate: dateOf(input.from),
          toDate: dateOf(input.to),
          journalCount: visible.length,
          xml,
          csv,
          createdById: auth.user.id,
          createdByName: auth.user.displayName,
        },
      });
      await tx.tallyExportedJournal.createMany({
        data: visible.map((journal) => ({ batchId: saved.id, journalId: journal.id })),
      });
      await this.audit.record(
        {
          event: 'tally.export_created',
          area: 'tally',
          actor: auth,
          entityType: 'tally_export_batch',
          entityId: saved.id,
          entityLabel: `${input.from} to ${input.to}`,
          summary: `Created a Tally XML and CSV batch with ${visible.length} approved journals.`,
        },
        tx,
      );
      return saved;
    });
    return {
      id: batch.id,
      from: input.from,
      to: input.to,
      createdAt: batch.createdAt.toISOString(),
      journalCount: batch.journalCount,
      xml,
      csv,
    };
  }

  async reconcile(batchId: string) {
    const current = await this.prisma.tallyOpeningImport.findUnique({
      where: { id: batchId },
      include: { rows: { include: { account: { include: { tallyMapping: true } } } } },
    });
    if (!current)
      throw apiError(
        HttpStatus.NOT_FOUND,
        'TALLY_IMPORT_NOT_FOUND',
        'There is no such Tally balance import.',
      );
    const prior = await this.prisma.tallyOpeningImport.findFirst({
      where: { asOfDate: { lt: current.asOfDate } },
      include: { rows: true },
      orderBy: { asOfDate: 'desc' },
    });
    const erp = new Map<string, bigint>();
    const tally = new Map<string, bigint>();
    for (const row of prior?.rows ?? current.rows)
      erp.set(row.accountId, row.debitPaise - row.creditPaise);
    for (const row of current.rows) tally.set(row.accountId, row.debitPaise - row.creditPaise);
    if (prior) {
      const journals = await this.prisma.journalLine.findMany({
        where: {
          journal: { status: 'APPROVED', date: { gt: prior.asOfDate, lte: current.asOfDate } },
        },
        select: { accountId: true, debitPaise: true, creditPaise: true },
      });
      for (const line of journals)
        erp.set(
          line.accountId,
          (erp.get(line.accountId) ?? 0n) + line.debitPaise - line.creditPaise,
        );
    }
    const rows = current.rows
      .map((row) => {
        const erpBalance = erp.get(row.accountId) ?? 0n;
        const tallyBalance = tally.get(row.accountId) ?? 0n;
        return {
          accountId: row.accountId,
          code: row.account.code,
          erpName: row.account.name,
          tallyName: row.account.tallyMapping?.ledgerName ?? 'Unmapped',
          erpBalancePaise: erpBalance.toString(),
          tallyBalancePaise: tallyBalance.toString(),
          variancePaise: (erpBalance - tallyBalance).toString(),
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code));
    return {
      batchId: current.id,
      asOfDate: toIsoDateInIndia(current.asOfDate),
      rows,
      balanced: rows.every((row) => row.variancePaise === '0'),
    };
  }
}
