import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  createJournalSchema,
  journalActionSchema,
  journalExpectedUpdatedAtSchema,
  journalListSchema,
  updateJournalAccountsSchema,
  updateJournalSchema,
  type JournalView,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { JournalsService } from './journals.service';

@Controller('journals')
export class JournalsController {
  constructor(private readonly journals: JournalsService) {}

  @Get('accounts')
  @RequirePermission('journals', 'view')
  accounts() {
    return this.journals.accounts();
  }

  @Get('trial-balance')
  @RequirePermission('journals', 'view')
  trialBalance(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    const req = parseBody(
      z.object({ from: z.string().date(), to: z.string().date() }).refine((v) => v.from <= v.to),
      query,
    );
    return this.journals.trialBalance(auth, req.from as never, req.to as never);
  }

  @Get()
  @RequirePermission('journals', 'view')
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown): Promise<JournalView[]> {
    return this.journals.list(auth, parseBody(journalListSchema, query));
  }

  @Post()
  @RequirePermission('journals', 'create')
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.journals.create(auth, parseBody(createJournalSchema, body));
  }

  @Patch(':id')
  @RequirePermission('journals', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(updateJournalSchema, body);
    return this.journals.update(auth, id, req.expectedUpdatedAt, req.values);
  }

  @Post(':id/submit')
  @RequirePermission('journals', 'create')
  submit(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    return this.journals.submit(
      auth,
      id,
      parseBody(journalExpectedUpdatedAtSchema, body).expectedUpdatedAt,
    );
  }

  @Post(':id/approve')
  @RequirePermission('journals', 'approve')
  approve(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(journalActionSchema, body);
    return this.journals.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('journals', 'approve')
  return(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(journalActionSchema, body);
    return this.journals.returnToDraft(auth, id, req.expectedUpdatedAt, req.note);
  }
}

@Controller('admin/settings/journals')
export class JournalSettingsController {
  constructor(private readonly journals: JournalsService) {}

  @Get('accounts')
  @RequirePermission('settings', 'view')
  accounts() {
    return this.journals.accounts(false);
  }

  @Put('accounts')
  @RequirePermission('settings', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.journals.updateAccounts(auth, parseBody(updateJournalAccountsSchema, body));
  }
}
