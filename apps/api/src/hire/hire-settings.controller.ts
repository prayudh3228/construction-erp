import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type HireSettingsView, updateHireSettingsSchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { HireSettingsService } from './hire-settings.service';

@ApiTags('settings')
@Controller('admin/settings/hire')
export class HireSettingsController {
  constructor(private readonly settings: HireSettingsService) {}

  @Get()
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Editable default terms for hire agreements' })
  get(): Promise<HireSettingsView> {
    return this.settings.get();
  }

  @Put()
  @RequirePermission('settings', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Body() body: unknown): Promise<HireSettingsView> {
    return this.settings.update(auth, parseBody(updateHireSettingsSchema, body));
  }
}
