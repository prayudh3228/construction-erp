import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type BrandingSettings,
  type CompanyProfile,
  type SecuritySettings,
  updateBrandingRequestSchema,
  updateCompanyProfileRequestSchema,
  updateSecuritySettingsRequestSchema,
} from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { CompanySettingsService } from './company-settings.service';

/** Admin > Company settings: profile, branding and session timeouts (the `settings` module). */
@ApiTags('admin: settings')
@Controller('admin/settings')
export class SettingsController {
  constructor(private readonly settings: CompanySettingsService) {}

  @Get('company')
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'The company profile; null until first saved' })
  async company(): Promise<{ profile: CompanyProfile | null }> {
    return { profile: await this.settings.profile() };
  }

  @Put('company')
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Save the company profile (GSTIN, PAN, TAN and CIN format-checked)' })
  updateCompany(
    @CurrentAuth() actor: Authenticated,
    @Body() body: unknown,
  ): Promise<CompanyProfile> {
    return this.settings.updateProfile(actor, parseBody(updateCompanyProfileRequestSchema, body));
  }

  @Get('branding')
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Branding with who changed it last' })
  branding(): Promise<BrandingSettings> {
    return this.settings.brandingSettings();
  }

  @Put('branding')
  @RequirePermission('settings', 'edit')
  @ApiOperation({
    summary: 'Save the company name, product name and logo (data URL, 256 KB at most)',
  })
  updateBranding(
    @CurrentAuth() actor: Authenticated,
    @Body() body: unknown,
  ): Promise<BrandingSettings> {
    return this.settings.updateBranding(actor, parseBody(updateBrandingRequestSchema, body));
  }

  @Get('security')
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Session timeouts: saved values, server defaults and what applies' })
  security(): Promise<SecuritySettings> {
    return this.settings.security();
  }

  @Put('security')
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Save session timeouts (empty = server default); needs your password' })
  updateSecurity(
    @CurrentAuth() actor: Authenticated,
    @Body() body: unknown,
  ): Promise<SecuritySettings> {
    const { password, ...timeouts } = parseBody(updateSecuritySettingsRequestSchema, body);
    return this.settings.updateSecurity(actor, timeouts, password);
  }
}
