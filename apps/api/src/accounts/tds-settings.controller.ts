import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { createTdsRateSchema, updateTdsCategorySchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { TdsSettingsService } from './tds-settings.service';

@Controller('admin/settings/tds')
export class TdsSettingsController {
  constructor(private readonly settings: TdsSettingsService) {}

  @Get()
  @RequirePermission('settings', 'view')
  list() {
    return this.settings.list();
  }

  @Put('categories/:key')
  @RequirePermission('settings', 'edit')
  updateCategory(
    @CurrentAuth() auth: Authenticated,
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.settings.updateCategory(auth, key, parseBody(updateTdsCategorySchema, body));
  }

  @Post('rates')
  @RequirePermission('settings', 'edit')
  addRate(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.settings.addRate(auth, parseBody(createTdsRateSchema, body));
  }

  @Delete('rates/:id')
  @RequirePermission('settings', 'edit')
  removeRate(@CurrentAuth() auth: Authenticated, @Param('id') id: string) {
    return this.settings.removeRate(auth, id);
  }
}
