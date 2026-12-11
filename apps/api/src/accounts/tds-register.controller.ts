import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { createTdsDepositSchema, tdsRegisterQuerySchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { TdsRegisterService } from './tds-register.service';

@Controller('tds')
export class TdsRegisterController {
  constructor(private readonly register: TdsRegisterService) {}

  @Get('register')
  @RequirePermission('tax', 'view')
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    return this.register.list(auth, parseBody(tdsRegisterQuerySchema, query).taxYear);
  }

  @Post('deposits')
  @RequirePermission('tax', 'create')
  deposit(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.register.deposit(auth, parseBody(createTdsDepositSchema, body));
  }
}
