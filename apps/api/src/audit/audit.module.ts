import { Global, Module } from '@nestjs/common';
import { CLOCK, systemClock } from '../auth/clock';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

/**
 * Global, so every module can record events without importing it. Also provides the CLOCK
 * (tests replace it with FakeClock), which the audit log and authentication share.
 */
@Global()
@Module({
  controllers: [AuditController],
  providers: [AuditService, { provide: CLOCK, useValue: systemClock }],
  exports: [AuditService, CLOCK],
})
export class AuditModule {}
