import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type BankAccount,
  CONSTITUTION_LABELS,
  createBankAccountRequestSchema,
  createPartyGroupRequestSchema,
  createPartyRequestSchema,
  GST_REGISTRATION_LABELS,
  mergePartyRequestSchema,
  PARTY_IMPORT_COLUMNS,
  partyCheckRequestSchema,
  type PartyDetail,
  type PartyDuplicate,
  type PartyGroup,
  partyImportRequestSchema,
  type PartyImportResult,
  stateName,
  type TdsCategory,
  toCsv,
  toIsoDateInIndia,
  updateBankAccountRequestSchema,
  updatePartyGroupRequestSchema,
  updatePartyRequestSchema,
} from '@erp/shared';
import { type Response } from 'express';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { BankAccountsService } from './bank-accounts.service';
import { PartiesService } from './parties.service';
import { PartyGroupsService } from './party-groups.service';
import { PartyImportService } from './party-import.service';

const BOM = String.fromCharCode(0xfeff);
const yes = (b: boolean) => (b ? 'Yes' : 'No');

/** Accounts > Party master (the `parties` module). Company-wide master data. */
@ApiTags('parties')
@Controller('parties')
export class PartiesController {
  constructor(
    private readonly parties: PartiesService,
    private readonly imports: PartyImportService,
    private readonly banks: BankAccountsService,
  ) {}

  @Get()
  @RequirePermission('parties', 'view')
  @ApiOperation({ summary: 'Every party, including switched-off and merged ones' })
  list(): Promise<PartyDetail[]> {
    return this.parties.list();
  }

  @Get('export')
  @RequirePermission('parties', 'export')
  @ApiOperation({
    summary: 'The party list as CSV in the import layout (no bank details); recorded',
  })
  async export(@Res() res: Response): Promise<void> {
    const rows = await this.parties.list();
    await this.parties.recordExport(rows.length);
    const columns = PARTY_IMPORT_COLUMNS.filter((c) => !c.key.startsWith('bank'));
    const csv = toCsv(
      [...columns.map((c) => c.header), 'Active', 'Merged into'],
      rows.map((p) => [
        p.tallyName,
        p.legalName,
        p.groupPath.split(' / ').at(-1),
        yes(p.isCreditor),
        yes(p.isDebtor),
        CONSTITUTION_LABELS[p.constitution],
        GST_REGISTRATION_LABELS[p.gstRegistration],
        p.gstin,
        p.pan,
        p.address,
        p.city,
        p.stateCode ? (stateName(p.stateCode) ?? p.stateCode) : '',
        p.pinCode,
        p.contactPerson,
        p.phone,
        p.email,
        p.creditPeriodDays,
        p.tdsCategory,
        p.notes,
        yes(p.active),
        p.mergedIntoName,
      ]),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="parties-${toIsoDateInIndia(new Date())}.csv"`,
    );
    res.send(`${BOM}${csv}`);
  }

  @Post('check')
  @HttpCode(200)
  @RequirePermission('parties', 'view')
  @ApiOperation({ summary: 'Parties that look like the one being typed (duplicate check)' })
  check(@Body() body: unknown): Promise<PartyDuplicate[]> {
    return this.parties.check(parseBody(partyCheckRequestSchema, body));
  }

  @Post('import')
  @HttpCode(200)
  @RequirePermission('parties', 'create')
  @ApiOperation({ summary: 'Check (dryRun) or import rows read from an Excel or CSV file' })
  import(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<PartyImportResult> {
    return this.imports.run(auth, parseBody(partyImportRequestSchema, body));
  }

  @Get(':id')
  @RequirePermission('parties', 'view')
  @ApiOperation({ summary: 'One party' })
  get(@Param('id') id: string): Promise<PartyDetail> {
    return this.parties.get(id);
  }

  @Post()
  @RequirePermission('parties', 'create')
  @ApiOperation({ summary: 'Add a party (409 on duplicates unless accepted)' })
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<PartyDetail> {
    return this.parties.create(auth, parseBody(createPartyRequestSchema, body));
  }

  @Patch(':id')
  @RequirePermission('parties', 'edit')
  @ApiOperation({
    summary: 'Change a party, or switch it off/on (409 if someone saved in between)',
  })
  update(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PartyDetail> {
    return this.parties.update(auth, id, parseBody(updatePartyRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('parties', 'delete')
  @ApiOperation({ summary: 'Delete a party nothing points at' })
  remove(@Param('id') id: string): Promise<void> {
    return this.parties.remove(id);
  }

  @Post(':id/merge')
  @RequirePermission('parties', 'delete')
  @ApiOperation({ summary: 'Merge this party (a duplicate) into another one' })
  merge(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<PartyDetail> {
    return this.parties.merge(auth, id, parseBody(mergePartyRequestSchema, body));
  }

  @Get(':id/bank-accounts')
  @RequirePermission('vendor_bank_details', 'view')
  @ApiOperation({ summary: "A party's bank accounts, numbers masked" })
  bankAccounts(@Param('id') id: string): Promise<BankAccount[]> {
    return this.banks.list(id);
  }

  @Post(':id/bank-accounts')
  @RequirePermission('vendor_bank_details', 'create')
  @ApiOperation({ summary: 'Add a bank account to a party' })
  createBankAccount(
    @CurrentAuth() auth: Authenticated,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<BankAccount> {
    return this.banks.create(auth, id, parseBody(createBankAccountRequestSchema, body));
  }

  @Patch(':id/bank-accounts/:accountId')
  @RequirePermission('vendor_bank_details', 'edit')
  @ApiOperation({
    summary: 'Change a bank account (not its number), make it primary, switch it off',
  })
  updateBankAccount(
    @Param('id') id: string,
    @Param('accountId') accountId: string,
    @Body() body: unknown,
  ): Promise<BankAccount> {
    return this.banks.update(id, accountId, parseBody(updateBankAccountRequestSchema, body));
  }

  @Post(':id/bank-accounts/:accountId/reveal')
  @HttpCode(200)
  @RequirePermission('vendor_bank_details', 'view')
  @ApiOperation({ summary: 'The full account number; recorded in the audit log' })
  reveal(
    @Param('id') id: string,
    @Param('accountId') accountId: string,
  ): Promise<{ accountNumber: string }> {
    return this.banks.reveal(id, accountId);
  }
}

/** Tally-style groups the parties sit in. */
@ApiTags('parties')
@Controller('party-groups')
export class PartyGroupsController {
  constructor(private readonly groups: PartyGroupsService) {}

  @Get()
  @RequirePermission('parties', 'view')
  @ApiOperation({ summary: 'Every party group, with its path and nature' })
  list(): Promise<PartyGroup[]> {
    return this.groups.list();
  }

  @Post()
  @RequirePermission('parties', 'create')
  @ApiOperation({ summary: 'Add a group under another group' })
  create(@Body() body: unknown): Promise<PartyGroup> {
    return this.groups.create(parseBody(createPartyGroupRequestSchema, body));
  }

  @Patch(':id')
  @RequirePermission('parties', 'edit')
  @ApiOperation({ summary: 'Rename a group or switch it off/on' })
  update(@Param('id') id: string, @Body() body: unknown): Promise<PartyGroup> {
    return this.groups.update(id, parseBody(updatePartyGroupRequestSchema, body));
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('parties', 'delete')
  @ApiOperation({ summary: 'Delete an empty group' })
  remove(@Param('id') id: string): Promise<void> {
    return this.groups.remove(id);
  }
}

/** The TDS categories parties can be tagged with (read here; edited in Phase 19). */
@ApiTags('parties')
@Controller('tds-categories')
export class TdsCategoriesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission('parties', 'view')
  @ApiOperation({ summary: 'TDS categories (a starting list to verify with the CA)' })
  async list(): Promise<TdsCategory[]> {
    const rows = await this.prisma.tdsCategory.findMany({ orderBy: { sortOrder: 'asc' } });
    return rows.map((r) => ({
      key: r.key,
      name: r.name,
      description: r.description,
      active: r.active,
    }));
  }
}
