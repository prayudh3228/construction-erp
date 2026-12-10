import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { PermissionGuard } from './permissions';
import { RoleLoader } from './role-loader';
import { SessionPolicy } from './session-policy';
import { MfaService } from './mfa.service';
import { DatabaseAttemptLimiter } from './database-attempt-limiter';
import { CLOCK, type Clock } from './clock';
import { ENV } from '../config/config.module';
import { type Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    MfaService,
    RoleLoader,
    SessionPolicy,
    {
      provide: DatabaseAttemptLimiter,
      inject: [PrismaService, CLOCK, ENV],
      useFactory: (db: PrismaService, clock: Clock, env: Env) =>
        new DatabaseAttemptLimiter(
          db,
          clock,
          env.AUTH_IP_MAX_FAILURES,
          env.AUTH_IP_WINDOW_MINUTES * 60_000,
        ),
    },
    // Global: every route in every module is signed-in-only unless marked @Public().
    { provide: APP_GUARD, useClass: AuthGuard },
    // Then (global guards run in this order): the role must hold the route's permission.
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
  exports: [AuthService, RoleLoader, SessionPolicy],
})
export class AuthModule {}
