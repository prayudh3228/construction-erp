import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type Branding } from '@erp/shared';
import { type Response } from 'express';
import { Public } from '../auth/decorators';
import { apiError } from '../common/api-error';
import { CompanySettingsService } from './company-settings.service';

/**
 * Branding for every screen, including the sign-in page, so these two routes are public. They
 * reveal only the company and product names and the logo, nothing else from settings.
 */
@ApiTags('branding')
@Controller('branding')
export class BrandingController {
  constructor(private readonly settings: CompanySettingsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Company name, product name and logo URL (public)' })
  branding(): Promise<Branding> {
    return this.settings.branding();
  }

  @Public()
  @Get('logo')
  @ApiOperation({ summary: 'The uploaded logo (public); 404 while the placeholder is used' })
  async logo(@Res() res: Response): Promise<void> {
    const logo = await this.settings.logo();
    if (!logo) {
      throw apiError(HttpStatus.NOT_FOUND, 'LOGO_NOT_SET', 'No logo has been uploaded.');
    }
    res.setHeader('Content-Type', logo.type);
    // An SVG opened directly must never run script or load anything: a sandboxed, no-source page.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline; filename="logo"');
    // The URL changes with every upload (?v=...), so the image itself can be cached.
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(logo.bytes));
  }
}
