import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import {
  createSiteFundSchema,
  settleSiteFundSchema,
  siteFundActionSchema,
  updateSiteFundSchema,
} from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { SiteFundsService } from './site-funds.service';

@Controller('site-funds')
export class SiteFundsController {
  constructor(private readonly funds: SiteFundsService) {}

  @Get()
  @RequirePermission('site_funds', 'view')
  list(@CurrentAuth() auth: Authenticated) {
    return this.funds.list(auth);
  }

  @Post()
  @RequirePermission('site_funds', 'create')
  create(@CurrentAuth() auth: Authenticated, @Body() body: unknown) {
    return this.funds.create(auth, parseBody(createSiteFundSchema, body));
  }

  @Patch(':id')
  @RequirePermission('site_funds', 'edit')
  update(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(updateSiteFundSchema, body);
    return this.funds.update(auth, id, req.expectedUpdatedAt, req.values);
  }

  @Post(':id/submit')
  @RequirePermission('site_funds', 'create')
  submit(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    return this.funds.submit(auth, id, parseBody(siteFundActionSchema, body).expectedUpdatedAt);
  }

  @Post(':id/approve')
  @RequirePermission('site_funds', 'approve')
  approve(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(siteFundActionSchema, body);
    return this.funds.approve(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/return')
  @RequirePermission('site_funds', 'approve')
  return(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(siteFundActionSchema, body);
    return this.funds.returnToDraft(
      auth,
      id,
      req.expectedUpdatedAt,
      req.note ?? 'Returned for changes',
    );
  }

  @Post(':id/issue')
  @RequirePermission('site_funds', 'edit')
  issue(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    const req = parseBody(siteFundActionSchema, body);
    return this.funds.issue(auth, id, req.expectedUpdatedAt, req.note);
  }

  @Post(':id/settle')
  @RequirePermission('site_funds', 'edit')
  settle(@CurrentAuth() auth: Authenticated, @Param('id') id: string, @Body() body: unknown) {
    return this.funds.settle(auth, id, parseBody(settleSiteFundSchema, body));
  }
}
