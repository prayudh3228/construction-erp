import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { type NumberingSeries, updateNumberingRequestSchema } from '@erp/shared';
import { type Authenticated } from '../auth/auth.service';
import { CurrentAuth } from '../auth/decorators';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { NumberingService } from './numbering.service';

/** Admin > Company settings > Numbering. One series per document type; types come from code. */
@ApiTags('admin: settings')
@Controller('admin/numbering')
export class NumberingController {
  constructor(private readonly numbering: NumberingService) {}

  @Get()
  @RequirePermission('settings', 'view')
  @ApiOperation({ summary: 'Every numbering series with a preview of its next number' })
  list(): Promise<NumberingSeries[]> {
    return this.numbering.list();
  }

  @Patch(':key')
  @RequirePermission('settings', 'edit')
  @ApiOperation({ summary: 'Change a series: pattern, yearly reset, per project, first number' })
  update(
    @CurrentAuth() actor: Authenticated,
    @Param('key') key: string,
    @Body() body: unknown,
  ): Promise<NumberingSeries> {
    return this.numbering.update(actor, key, parseBody(updateNumberingRequestSchema, body));
  }
}
