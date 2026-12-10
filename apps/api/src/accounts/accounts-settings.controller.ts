import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type AccountsSettingsView, updateAccountsSettingsSchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { AccountsSettingsService } from './accounts-settings.service';

@ApiTags('settings')
@Controller('admin/settings/bills-payments')
export class AccountsSettingsController {
  constructor(private readonly settings: AccountsSettingsService) {}

  @Get()
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Editable Accounts payment method defaults' })
  get(): Promise<AccountsSettingsView> {
    return this.settings.get();
  }

  @Put()
  @RequirePermission('settings', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<AccountsSettingsView> {
    return this.settings.update(auth, parseBody(updateAccountsSettingsSchema, body));
  }
}
