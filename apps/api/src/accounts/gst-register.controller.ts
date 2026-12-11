import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { gstCreditReviewSchema, gstRegisterQuerySchema } from '@erp/shared';
import { CurrentAuth } from '../auth/decorators';
import { type Authenticated } from '../auth/auth.service';
import { RequirePermission } from '../auth/permissions';
import { parseBody } from '../common/api-error';
import { GstRegisterService } from './gst-register.service';

@Controller('gst')
export class GstRegisterController {
  constructor(private readonly register: GstRegisterService) {}

  @Get('credit-register')
  @RequirePermission('tax', 'view')
  list(@CurrentAuth() auth: Authenticated, @Query() query: unknown) {
    return this.register.list(auth, parseBody(gstRegisterQuerySchema, query).period);
  }

  @Patch('credit-register/:billId')
  @RequirePermission('tax', 'edit')
  review(
    @CurrentAuth() auth: Authenticated,
    @Param('billId') billId: string,
    @Body() body: unknown,
  ) {
    return this.register.review(auth, billId, parseBody(gstCreditReviewSchema, body));
  }
}
