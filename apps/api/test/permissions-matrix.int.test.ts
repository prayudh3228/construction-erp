import { Controller, Get, type INestApplication, RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import {
  ACTIONS,
  type Action,
  MODULES,
  type ModuleKey,
  SYSTEM_ROLES,
  type SystemRoleKey,
  hasGrant,
  normalizeGrants,
  pairsToGrants,
} from '@erp/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { IS_PUBLIC } from '../src/auth/decorators';
import { hashPassword } from '../src/auth/password-hasher';
import {
  NO_PERMISSION_REQUIRED,
  REQUIRED_PERMISSION,
  RequirePermission,
  type RequiredPermission,
} from '../src/auth/permissions';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp } from './app';

/**
 * THE PERMISSION MATRIX TEST (brief, section 2): every role x every module x every action, as
 * direct API calls, plus every real route called by every role. The expected answers come from
 * the default matrix in packages/shared/src/access/default-roles.ts (= docs/PERMISSIONS.md).
 */

const PREFIX = 'zz.matrix.';
const ZERO_ID = '00000000-0000-0000-0000-000000000000';

/** One GET route per module and action, each guarded by exactly that permission. */
function buildProbeController(): Type {
  class PermissionProbeController {}
  const proto = PermissionProbeController.prototype as unknown as Record<string, unknown>;
  for (const m of MODULES) {
    for (const a of ACTIONS) {
      const name = `${m.key}__${a}`;
      proto[name] = function probe() {
        return { ok: true };
      };
      const descriptor = Object.getOwnPropertyDescriptor(proto, name)!;
      Get(`${m.key}/${a}`)(proto, name, descriptor);
      RequirePermission(m.key, a)(proto, name, descriptor);
    }
  }
  Controller('test-permission-probe')(PermissionProbeController);
  return PermissionProbeController;
}

let app: INestApplication;
let prisma: PrismaService;
const tokens = new Map<SystemRoleKey, string>();
const http = () => request(app.getHttpServer());

async function tokenFor(role: string, seq: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      username: `${PREFIX}${seq}`,
      displayName: `Matrix ${seq}`,
      passwordHash: await hashPassword('river stone lantern 47', 12),
      roleKey: role,
      // Two-factor "on" so roles that require it are fully signed in.
      totpEnabledAt: new Date(),
    },
  });
  const opened = await app.get(AuthService).openSession(user, 'mobile', {});
  return opened.token;
}

beforeAll(async () => {
  app = await createTestApp({}, { controllers: [buildProbeController()] });
  prisma = app.get(PrismaService);
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  for (const r of SYSTEM_ROLES) tokens.set(r.key, await tokenFor(r.key, r.key));
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { username: { startsWith: PREFIX } } });
  await app.close();
});

describe('the database holds the default matrix', () => {
  it('every built-in role exists with exactly the default permissions and flags', async () => {
    const rows = await prisma.role.findMany({
      where: { system: true },
      include: { permissions: true },
    });
    expect(rows.map((r) => r.key).sort()).toEqual(SYSTEM_ROLES.map((r) => r.key).sort());
    for (const def of SYSTEM_ROLES) {
      const row = rows.find((r) => r.key === def.key)!;
      expect(pairsToGrants(row.permissions), def.key).toEqual(normalizeGrants(def.grants));
      expect(row.allProjects, def.key).toBe(def.allProjects);
      expect(row.requiresMfa, def.key).toBe(def.requiresMfa);
    }
  });
});

describe('every role x every module x every action (direct API calls)', () => {
  for (const role of SYSTEM_ROLES) {
    it(`${role.name}: allowed exactly where the matrix says`, async () => {
      const token = tokens.get(role.key)!;
      const mismatches: string[] = [];
      for (const m of MODULES) {
        const results = await Promise.all(
          ACTIONS.map(async (a) => {
            const res = await http()
              .get(`/api/test-permission-probe/${m.key}/${a}`)
              .set('Authorization', `Bearer ${token}`);
            return { a, res };
          }),
        );
        for (const { a, res } of results) {
          const allowed = hasGrant(role.grants, m.key, a);
          const ok = allowed
            ? res.status === 200
            : res.status === 403 && res.body.code === 'FORBIDDEN';
          if (!ok)
            mismatches.push(`${m.key}:${a} expected ${allowed ? 200 : 403}, got ${res.status}`);
        }
      }
      expect(mismatches).toEqual([]);
    });
  }

  it('signed-out callers get 401 on every probe, never data', async () => {
    const res = await Promise.all(
      MODULES.map((m) => http().get(`/api/test-permission-probe/${m.key}/view`)),
    );
    expect(res.map((r) => r.status)).toEqual(MODULES.map(() => 401));
  });
});

/** Every route of the real app, with the access it declares. */
interface RouteInfo {
  controller: string;
  handler: string;
  method: string;
  path: string;
  isPublic: boolean;
  noPermission: boolean;
  permission?: RequiredPermission;
}

function realRoutes(): RouteInfo[] {
  const routes: RouteInfo[] = [];
  const wrappers = [...app.get(ModulesContainer).values()].flatMap((m) => [
    ...m.controllers.values(),
  ]);
  for (const wrapper of wrappers) {
    const metatype = wrapper.metatype as Type | undefined;
    if (!metatype || metatype.name === 'PermissionProbeController') continue;
    const base = String(Reflect.getMetadata(PATH_METADATA, metatype) ?? '');
    const proto = metatype.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (name === 'constructor' || typeof handler !== 'function') continue;
      const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
      if (path === undefined) continue;
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
      const meta = (key: string) =>
        Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, metatype);
      routes.push({
        controller: metatype.name,
        handler: name,
        method: method ?? 'GET',
        path: `/api/${[base, path].filter((p) => p && p !== '/').join('/')}`,
        isPublic: meta(IS_PUBLIC) === true,
        noPermission: meta(NO_PERMISSION_REQUIRED) === true,
        permission: meta(REQUIRED_PERMISSION) as RequiredPermission | undefined,
      });
    }
  }
  return routes;
}

/**
 * What each guarded route needs, written out by hand: changing a route's permission (or adding a
 * route) fails this test until the table here is updated too, so it gets a second look in review.
 */
const EXPECTED_ROUTE_PERMISSIONS: Record<string, string> = {
  'GET /api/journals/accounts': 'journals:view',
  'GET /api/journals/trial-balance': 'journals:view',
  'GET /api/journals': 'journals:view',
  'POST /api/journals': 'journals:create',
  'PATCH /api/journals/:id': 'journals:edit',
  'POST /api/journals/:id/submit': 'journals:create',
  'POST /api/journals/:id/approve': 'journals:approve',
  'POST /api/journals/:id/return': 'journals:approve',
  'GET /api/admin/settings/journals/accounts': 'settings:view',
  'PUT /api/admin/settings/journals/accounts': 'settings:edit',
  'GET /api/invoice-scans': 'bills_payments:view',
  'GET /api/invoice-scans/folders': 'bills_payments:create',
  'GET /api/invoice-scans/language': 'bills_payments:view',
  'POST /api/invoice-scans/file': 'bills_payments:create',
  'POST /api/invoice-scans': 'bills_payments:create',
  'PATCH /api/invoice-scans/:id/review': 'bills_payments:edit',
  'POST /api/invoice-scans/:id/bill': 'bills_payments:create',
  'GET /api/admin/settings/invoice-scan': 'settings:view',
  'PUT /api/admin/settings/invoice-scan': 'settings:edit',
  'GET /api/admin/settings/tds': 'settings:view',
  'PUT /api/admin/settings/tds/categories/:key': 'settings:edit',
  'POST /api/admin/settings/tds/rates': 'settings:edit',
  'DELETE /api/admin/settings/tds/rates/:id': 'settings:edit',
  'GET /api/tds/register': 'tax:view',
  'POST /api/tds/deposits': 'tax:create',
  'GET /api/gst/credit-register': 'tax:view',
  'PATCH /api/gst/credit-register/:billId': 'tax:edit',
  'GET /api/site-funds': 'site_funds:view',
  'POST /api/site-funds': 'site_funds:create',
  'PATCH /api/site-funds/:id': 'site_funds:edit',
  'POST /api/site-funds/:id/submit': 'site_funds:create',
  'POST /api/site-funds/:id/approve': 'site_funds:approve',
  'POST /api/site-funds/:id/return': 'site_funds:approve',
  'POST /api/site-funds/:id/issue': 'site_funds:edit',
  'POST /api/site-funds/:id/settle': 'site_funds:edit',
  'GET /api/tally/mappings': 'tally:view',
  'PUT /api/tally/mappings': 'tally:edit',
  'GET /api/tally/opening-imports': 'tally:view',
  'POST /api/tally/opening-imports': 'tally:create',
  'POST /api/tally/exports': 'tally:export',
  'GET /api/tally/reconciliation': 'tally:view',
  'GET /api/employees': 'employees:view',
  'POST /api/employees': 'employees:create',
  'PATCH /api/employees/:id': 'employees:edit',
  'GET /api/employees/attendance': 'attendance:view',
  'GET /api/employees/attendance-options': 'attendance:view',
  'POST /api/employees/attendance': 'attendance:create',
  'GET /api/employees/leaves': 'employees:view',
  'GET /api/employees/leave-types': 'employees:view',
  'POST /api/employees/leaves': 'employees:create',
  'PATCH /api/employees/leaves/:id': 'employees:edit',
  'POST /api/employees/leaves/:id/approve': 'employees:approve',
  'POST /api/employees/leaves/:id/return': 'employees:approve',
  'POST /api/employees/leaves/:id/reject': 'employees:approve',
  'GET /api/admin/settings/hr': 'settings:view',
  'PUT /api/admin/settings/hr': 'settings:edit',
  'GET /api/sales/settings': 'sales:view',
  'GET /api/sales/gst-rates': 'sales:view',
  'GET /api/sales/leads': 'sales:view',
  'POST /api/sales/leads': 'sales:create',
  'PUT /api/sales/leads/:id': 'sales:edit',
  'GET /api/sales/units': 'sales:view',
  'POST /api/sales/units': 'sales:create',
  'PUT /api/sales/units/:id': 'sales:edit',
  'GET /api/sales/bookings': 'sales:view',
  'POST /api/sales/bookings': 'sales:create',
  'POST /api/sales/bookings/:id/confirm': 'sales:approve',
  'POST /api/sales/bookings/:id/cancel': 'sales:approve',
  'POST /api/sales/bookings/:id/collections': 'sales:create',
  'POST /api/sales/bookings/:id/invoice': 'sales:create',
  'GET /api/admin/settings/sales': 'settings:view',
  'PUT /api/admin/settings/sales': 'settings:edit',
  'GET /api/compliance/quality': 'quality:view',
  'GET /api/compliance/safety': 'safety:view',
  'GET /api/compliance/legal': 'legal:view',
  'POST /api/compliance/quality': 'quality:create',
  'POST /api/compliance/safety': 'safety:create',
  'POST /api/compliance/legal': 'legal:create',
  'PATCH /api/compliance/quality/:id': 'quality:edit',
  'PATCH /api/compliance/safety/:id': 'safety:edit',
  'PATCH /api/compliance/legal/:id': 'legal:edit',
  'GET /api/projects/:projectId/closure': 'projects:view',
  'GET /api/projects/:projectId/closure/template': 'projects:view',
  'PUT /api/projects/:projectId/closure': 'projects:edit',
  'POST /api/projects/:projectId/closure/submit': 'projects:edit',
  'POST /api/projects/:projectId/closure/approve': 'projects:approve',
  'POST /api/projects/:projectId/closure/return': 'projects:approve',
  'GET /api/admin/settings/project-closure': 'settings:view',
  'PUT /api/admin/settings/project-closure': 'settings:edit',
  'GET /api/reports/overview': 'projects:view',
  'GET /api/admin/users/role-options': 'users:view',
  'GET /api/admin/users/:id/projects': 'users:view',
  'PUT /api/admin/users/:id/projects': 'users:edit',
  'GET /api/admin/users': 'users:view',
  'POST /api/admin/users': 'users:create',
  'PATCH /api/admin/users/:id': 'users:edit',
  'POST /api/admin/users/:id/deactivate': 'users:edit',
  'POST /api/admin/users/:id/reactivate': 'users:edit',
  'POST /api/admin/users/:id/reset-password': 'users:edit',
  'POST /api/admin/users/:id/reset-two-factor': 'users:edit',
  'POST /api/admin/users/:id/unlock': 'users:edit',
  'GET /api/admin/roles': 'roles:view',
  'GET /api/admin/roles/:key': 'roles:view',
  'POST /api/admin/roles': 'roles:create',
  'PATCH /api/admin/roles/:key': 'roles:edit',
  'DELETE /api/admin/roles/:key': 'roles:delete',
  'GET /api/admin/audit': 'audit_log:view',
  'GET /api/admin/audit/export': 'audit_log:export',
  'GET /api/admin/audit/:id': 'audit_log:view',
  'GET /api/admin/settings/company': 'settings:view',
  'PUT /api/admin/settings/company': 'settings:edit',
  'GET /api/admin/settings/branding': 'settings:view',
  'PUT /api/admin/settings/branding': 'settings:edit',
  'GET /api/admin/settings/security': 'settings:view',
  'PUT /api/admin/settings/security': 'settings:edit',
  'GET /api/admin/numbering': 'settings:view',
  'PATCH /api/admin/numbering/:key': 'settings:edit',
  'GET /api/admin/approval-rules': 'settings:view',
  'POST /api/admin/approval-rules/check': 'settings:view',
  'POST /api/admin/approval-rules': 'settings:edit',
  'PATCH /api/admin/approval-rules/:id': 'settings:edit',
  'DELETE /api/admin/approval-rules/:id': 'settings:edit',
  'GET /api/projects': 'projects:view',
  'GET /api/projects/export': 'projects:export',
  'GET /api/projects/:id': 'projects:view',
  'POST /api/projects': 'projects:create',
  'PATCH /api/projects/:id': 'projects:edit',
  'POST /api/projects/:id/status': 'projects:approve',
  'DELETE /api/projects/:id': 'projects:delete',
  'GET /api/projects/:id/blocks': 'projects:view',
  'POST /api/projects/:id/blocks': 'projects:edit',
  'PATCH /api/projects/:id/blocks/:blockId': 'projects:edit',
  'DELETE /api/projects/:id/blocks/:blockId': 'projects:edit',
  'GET /api/cost-codes': 'cost_codes:view',
  'GET /api/cost-codes/export': 'cost_codes:export',
  'POST /api/cost-codes': 'cost_codes:create',
  'PATCH /api/cost-codes/:id': 'cost_codes:edit',
  'DELETE /api/cost-codes/:id': 'cost_codes:delete',
  'GET /api/projects/client-options': 'projects:edit',
  'GET /api/document-folders': 'documents:view',
  'POST /api/document-folders': 'documents:create',
  'PATCH /api/document-folders/:id': 'documents:edit',
  'DELETE /api/document-folders/:id': 'documents:delete',
  'GET /api/documents/limits': 'documents:view',
  'GET /api/documents': 'documents:view',
  'POST /api/documents': 'documents:create',
  'GET /api/documents/:id': 'documents:view',
  'GET /api/documents/:id/download': 'documents:view',
  'POST /api/documents/:id/versions': 'documents:edit',
  'PATCH /api/documents/:id': 'documents:edit',
  'DELETE /api/documents/:id': 'documents:delete',
  'POST /api/documents/:id/restore': 'documents:delete',
  'GET /api/admin/settings/documents': 'settings:view',
  'PUT /api/admin/settings/documents': 'settings:edit',
  'GET /api/intakes': 'documents:view',
  'GET /api/intakes/export': 'documents:export',
  'GET /api/intakes/client-options': 'documents:create',
  'GET /api/intakes/:id': 'documents:view',
  'POST /api/intakes': 'documents:create',
  'PATCH /api/intakes/:id': 'documents:edit',
  'POST /api/intakes/:id/decision': 'documents:approve',
  'POST /api/intakes/:id/convert': 'documents:edit',
  'DELETE /api/intakes/:id': 'documents:delete',
  'GET /api/boqs': 'documents:view',
  'POST /api/boqs/import': 'documents:create',
  'GET /api/boqs/:id': 'documents:view',
  'GET /api/boqs/:id/export': 'documents:export',
  'POST /api/boqs/:id/revise': 'documents:create',
  'PATCH /api/boqs/:id': 'documents:edit',
  'PATCH /api/boqs/:id/items/:itemId': 'documents:edit',
  'POST /api/boqs/:id/approve': 'documents:approve',
  'DELETE /api/boqs/:id': 'documents:delete',
  'GET /api/estimates': 'estimates:view',
  'POST /api/estimates': 'estimates:create',
  'GET /api/estimates/:id': 'estimates:view',
  'GET /api/estimates/:id/export': 'estimates:export',
  'PATCH /api/estimates/:id': 'estimates:edit',
  'POST /api/estimates/:id/lines': 'estimates:edit',
  'PATCH /api/estimates/:id/lines/:lineId': 'estimates:edit',
  'DELETE /api/estimates/:id/lines/:lineId': 'estimates:edit',
  'POST /api/estimates/:id/submit': 'estimates:edit',
  'POST /api/estimates/:id/withdraw': 'estimates:edit',
  'POST /api/estimates/:id/approve': 'estimates:approve',
  'POST /api/estimates/:id/return': 'estimates:approve',
  'DELETE /api/estimates/:id': 'estimates:delete',
  'GET /api/budgets': 'estimates:view',
  'GET /api/budgets/summary': 'estimates:view',
  'GET /api/budgets/export': 'estimates:export',
  'GET /api/schedule': 'schedule:view',
  'GET /api/schedule/summary': 'schedule:view',
  'GET /api/schedule/alerts': 'schedule:view',
  'GET /api/schedule/export': 'schedule:export',
  'POST /api/schedule/baseline-proposals': 'schedule_baseline:create',
  'POST /api/schedule/baseline-proposals/:id/approve': 'schedule:approve',
  'POST /api/schedule/baseline-proposals/:id/reject': 'schedule:approve',
  'POST /api/schedule/baseline-proposals/:id/withdraw': 'schedule_baseline:create',
  'POST /api/schedule/tasks': 'schedule:create',
  'PATCH /api/schedule/tasks/:id': 'schedule:edit',
  'POST /api/schedule/tasks/:id/progress': 'schedule:edit',
  'POST /api/schedule/tasks/:id/move': 'schedule:edit',
  'GET /api/schedule/tasks/:id/history': 'schedule:view',
  'DELETE /api/schedule/tasks/:id': 'schedule:delete',
  'GET /api/admin/settings/schedule': 'settings:view',
  'PUT /api/admin/settings/schedule': 'settings:edit',
  'GET /api/indents': 'indents:view',
  'GET /api/indents/export': 'indents:export',
  'POST /api/indents': 'indents:create',
  'GET /api/indents/:id': 'indents:view',
  'PATCH /api/indents/:id': 'indents:create',
  'POST /api/indents/:id/lines': 'indents:create',
  'PATCH /api/indents/:id/lines/:lineId': 'indents:create',
  'DELETE /api/indents/:id/lines/:lineId': 'indents:create',
  'POST /api/indents/:id/submit': 'indents:create',
  'POST /api/indents/:id/withdraw': 'indents:create',
  'POST /api/indents/:id/approve': 'indents:approve',
  'POST /api/indents/:id/return': 'indents:approve',
  'POST /api/indents/:id/reject': 'indents:approve',
  'POST /api/indents/:id/cancel': 'indents:view',
  'DELETE /api/indents/:id': 'indents:create',
  'GET /api/admin/settings/purchase': 'settings:view',
  'PUT /api/admin/settings/purchase': 'settings:edit',
  'GET /api/materials': 'indents:view',
  'GET /api/rfqs': 'rfqs:view',
  'GET /api/rfqs/export': 'rfqs:export',
  'GET /api/rfqs/available-lines': 'rfqs:view',
  'GET /api/rfqs/vendor-options': 'rfqs:view',
  'POST /api/rfqs': 'rfqs:create',
  'GET /api/rfqs/:id': 'rfqs:view',
  'GET /api/rfqs/:id/export': 'rfqs:export',
  'PATCH /api/rfqs/:id': 'rfqs:create',
  'POST /api/rfqs/:id/lines': 'rfqs:create',
  'DELETE /api/rfqs/:id/lines/:lineId': 'rfqs:create',
  'POST /api/rfqs/:id/vendors': 'rfqs:create',
  'DELETE /api/rfqs/:id/vendors/:vendorId': 'rfqs:create',
  'POST /api/rfqs/:id/send': 'rfqs:create',
  'POST /api/rfqs/:id/quotations': 'rfqs:edit',
  'PUT /api/rfqs/:id/quotations/:quotationId': 'rfqs:edit',
  'DELETE /api/rfqs/:id/quotations/:quotationId': 'rfqs:edit',
  'POST /api/rfqs/:id/award': 'rfqs:approve',
  'POST /api/rfqs/:id/revoke-award': 'rfqs:approve',
  'POST /api/rfqs/:id/cancel': 'rfqs:edit',
  'DELETE /api/rfqs/:id': 'rfqs:delete',
  'GET /api/purchase-orders': 'purchase_orders:view',
  'GET /api/purchase-orders/export': 'purchase_orders:export',
  'GET /api/purchase-orders/orderable-indents': 'purchase_orders:create',
  'POST /api/purchase-orders': 'purchase_orders:create',
  'GET /api/purchase-orders/:id': 'purchase_orders:view',
  'PATCH /api/purchase-orders/:id': 'purchase_orders:create',
  'POST /api/purchase-orders/:id/lines': 'purchase_orders:create',
  'POST /api/purchase-orders/:id/lines/from-indent': 'purchase_orders:create',
  'GET /api/purchase-orders/:id/orderable-awards': 'purchase_orders:create',
  'POST /api/purchase-orders/:id/lines/from-awards': 'purchase_orders:create',
  'PATCH /api/purchase-orders/:id/lines/:lineId': 'purchase_orders:create',
  'DELETE /api/purchase-orders/:id/lines/:lineId': 'purchase_orders:create',
  'POST /api/purchase-orders/:id/submit': 'purchase_orders:create',
  'POST /api/purchase-orders/:id/withdraw': 'purchase_orders:create',
  'POST /api/purchase-orders/:id/approve': 'purchase_orders:approve',
  'POST /api/purchase-orders/:id/return': 'purchase_orders:approve',
  'POST /api/purchase-orders/:id/reject': 'purchase_orders:approve',
  'POST /api/purchase-orders/:id/issue': 'purchase_orders:edit',
  'POST /api/purchase-orders/:id/acknowledge': 'purchase_orders:edit',
  'POST /api/purchase-orders/:id/reschedule': 'purchase_orders:edit',
  'POST /api/purchase-orders/:id/revise': 'purchase_orders:edit',
  'POST /api/purchase-orders/:id/close': 'purchase_orders:edit',
  'POST /api/purchase-orders/:id/cancel': 'purchase_orders:view',
  'GET /api/stock/locations': 'stock:view',
  'POST /api/stock/locations': 'stock:create',
  'GET /api/stock/receipts': 'stock:view',
  'GET /api/stock/order-lines': 'stock:create',
  'POST /api/stock/receipts': 'stock:create',
  'POST /api/stock/receipts/:id/post': 'stock:approve',
  'GET /api/stock/balances': 'stock:view',
  'POST /api/stock/issues': 'stock:create',
  'POST /api/stock/issues/:id/post': 'stock:approve',
  'POST /api/stock/transfers': 'stock:create',
  'POST /api/stock/transfers/:id/post': 'stock:approve',
  'GET /api/stock/issues': 'stock:view',
  'GET /api/stock/transfers': 'stock:view',
  'GET /api/admin/settings/materials': 'settings:view',
  'POST /api/admin/settings/materials': 'settings:edit',
  'PATCH /api/admin/settings/materials/:id': 'settings:edit',
  'GET /api/hire-agreements': 'hire:view',
  'GET /api/hire-agreements/vendors': 'hire:create',
  'GET /api/hire-agreements/defaults': 'hire:view',
  'GET /api/hire-agreements/:id': 'hire:view',
  'POST /api/hire-agreements': 'hire:create',
  'POST /api/hire-agreements/:id/submit': 'hire:create',
  'POST /api/hire-agreements/:id/approve': 'hire:approve',
  'POST /api/hire-agreements/:id/return': 'hire:approve',
  'POST /api/hire-agreements/:id/activate': 'hire:edit',
  'POST /api/hire-agreements/:id/return-equipment': 'hire:edit',
  'POST /api/hire-agreements/:id/close': 'hire:edit',
  'POST /api/hire-agreements/:id/logs': 'hire:create',
  'GET /api/admin/settings/hire': 'settings:view',
  'PUT /api/admin/settings/hire': 'settings:edit',
  'GET /api/vendor-bills': 'bills_payments:view',
  'GET /api/vendor-bills/vendors': 'bills_payments:create',
  'GET /api/vendor-bills/match-options': 'bills_payments:create',
  'GET /api/vendor-bills/:id': 'bills_payments:view',
  'POST /api/vendor-bills': 'bills_payments:create',
  'PATCH /api/vendor-bills/:id': 'bills_payments:edit',
  'POST /api/vendor-bills/:id/submit': 'bills_payments:create',
  'POST /api/vendor-bills/:id/approve': 'bills_payments:approve',
  'POST /api/vendor-bills/:id/return': 'bills_payments:approve',
  'GET /api/payments': 'bills_payments:view',
  'GET /api/payments/methods': 'bills_payments:view',
  'POST /api/payments': 'bills_payments:create',
  'PATCH /api/payments/:id': 'bills_payments:edit',
  'POST /api/payments/:id/submit': 'bills_payments:create',
  'POST /api/payments/:id/approve': 'bills_payments:approve',
  'POST /api/payments/:id/return': 'bills_payments:approve',
  'POST /api/payments/:id/paid': 'bills_payments:edit',
  'GET /api/admin/settings/bills-payments': 'settings:view',
  'PUT /api/admin/settings/bills-payments': 'settings:edit',
  'DELETE /api/purchase-orders/:id': 'purchase_orders:create',
  'GET /api/admin/settings/gst-rates': 'settings:view',
  'POST /api/admin/settings/gst-rates': 'settings:edit',
  'DELETE /api/admin/settings/gst-rates/:id': 'settings:edit',
  'GET /api/parties': 'parties:view',
  'GET /api/parties/export': 'parties:export',
  'POST /api/parties/check': 'parties:view',
  'POST /api/parties/import': 'parties:create',
  'GET /api/parties/:id': 'parties:view',
  'POST /api/parties': 'parties:create',
  'PATCH /api/parties/:id': 'parties:edit',
  'DELETE /api/parties/:id': 'parties:delete',
  'POST /api/parties/:id/merge': 'parties:delete',
  'GET /api/parties/:id/bank-accounts': 'vendor_bank_details:view',
  'POST /api/parties/:id/bank-accounts': 'vendor_bank_details:create',
  'PATCH /api/parties/:id/bank-accounts/:accountId': 'vendor_bank_details:edit',
  'POST /api/parties/:id/bank-accounts/:accountId/reveal': 'vendor_bank_details:view',
  'GET /api/party-groups': 'parties:view',
  'POST /api/party-groups': 'parties:create',
  'PATCH /api/party-groups/:id': 'parties:edit',
  'DELETE /api/party-groups/:id': 'parties:delete',
  'GET /api/tds-categories': 'parties:view',
  'POST /api/site-photos': 'site_photos:create',
  'GET /api/employees/attendance/self': 'attendance:view',
  'POST /api/employees/attendance/mobile': 'attendance:create',
  'GET /api/payroll/policies': 'payroll:view',
  'PUT /api/payroll/policies': 'settings:edit',
  'GET /api/payroll/pay-versions': 'payroll:view',
  'GET /api/payroll/employees': 'payroll:view',
  'POST /api/payroll/pay-versions': 'payroll:edit',
  'GET /api/payroll/runs': 'payroll:view',
  'POST /api/payroll/runs': 'payroll:create',
  'POST /api/payroll/runs/:id/submit': 'payroll:edit',
  'POST /api/payroll/runs/:id/approve': 'payroll:approve',
  'POST /api/payroll/runs/:id/paid': 'payroll:edit',
  'GET /api/admin/settings/payroll': 'settings:view',
  'POST /api/admin/settings/payroll': 'settings:edit',
  'GET /api/labour-statements': 'labour_contractors:view',
  'GET /api/labour-statements/options': 'labour_contractors:create',
  'POST /api/labour-statements': 'labour_contractors:create',
  'POST /api/labour-statements/:id/submit': 'labour_contractors:edit',
  'POST /api/labour-statements/:id/approve': 'labour_contractors:approve',
  'POST /api/labour-statements/:id/paid': 'labour_contractors:edit',
  'GET /api/employee-exits': 'employees:view',
  'POST /api/employee-exits': 'employees:create',
  'PATCH /api/employee-exits/:id': 'employees:edit',
  'POST /api/employee-exits/:id/submit': 'employees:edit',
  'POST /api/employee-exits/:id/approve': 'employees:approve',
  'POST /api/employee-exits/:id/complete': 'employees:edit',
  'GET /api/site-reports': 'site_reports:view',
  'POST /api/site-reports': 'site_reports:create',
  'PATCH /api/site-reports/:id': 'site_reports:edit',
  'POST /api/site-reports/:id/submit': 'site_reports:edit',
  'POST /api/site-reports/:id/approve': 'site_reports:approve',
};

describe('every real route', () => {
  it('needs exactly the permission written down for it', () => {
    const actual = Object.fromEntries(
      realRoutes()
        .filter((r) => r.permission)
        .map((r) => [`${r.method} ${r.path}`, `${r.permission!.module}:${r.permission!.action}`]),
    );
    expect(actual).toEqual(EXPECTED_ROUTE_PERMISSIONS);
  });

  it('declares its access: public, about yourself, or a module permission', () => {
    const routes = realRoutes();
    expect(routes.length).toBeGreaterThan(20);
    const undeclared = routes
      .filter((r) => !r.isPublic && !r.noPermission && !r.permission)
      .map((r) => `${r.controller}.${r.handler}`);
    expect(undeclared).toEqual([]);
    // Only sign-in, health checks and the branding the sign-in page shows are public.
    const PUBLIC_CONTROLLERS = ['AuthController', 'HealthController', 'BrandingController'];
    expect(
      routes
        .filter((r) => r.isPublic)
        .map((r) => r.controller)
        .sort(),
    ).toEqual(expect.arrayContaining(PUBLIC_CONTROLLERS));
    for (const r of routes.filter((x) => x.isPublic)) {
      expect(PUBLIC_CONTROLLERS, `${r.controller}.${r.handler}`).toContain(r.controller);
    }
    expect(
      routes
        .filter((r) => r.controller === 'BrandingController')
        .map((r) => `${r.method} ${r.path}`),
    ).toEqual(['GET /api/branding', 'GET /api/branding/logo']);
    // Admin routes always need a permission.
    for (const r of routes.filter((x) => x.path.startsWith('/api/admin/'))) {
      expect(r.permission, `${r.method} ${r.path}`).toBeDefined();
    }
  });

  it('answers 403 FORBIDDEN to every role without the permission, and never 403 to a role with it', async () => {
    const guarded = realRoutes().filter((r) => r.permission);
    const mismatches: string[] = [];
    for (const route of guarded) {
      const path = route.path
        .replace(':id', ZERO_ID)
        .replace(':blockId', ZERO_ID)
        .replace(':accountId', ZERO_ID)
        .replace(':itemId', ZERO_ID)
        .replace(':lineId', ZERO_ID)
        .replace(':vendorId', ZERO_ID)
        .replace(':quotationId', ZERO_ID)
        .replace(':key', 'zz_no_such_role');
      for (const role of SYSTEM_ROLES) {
        const token = tokens.get(role.key)!;
        const req = http()
          [route.method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete'](path)
          .set('Authorization', `Bearer ${token}`)
          .set('x-erp-client', 'mobile');
        // An empty body: allowed roles get a validation error or "not found", never a change.
        const res = route.method === 'GET' ? await req : await req.send({});
        const allowed = hasGrant(
          role.grants,
          route.permission!.module as ModuleKey,
          route.permission!.action as Action,
        );
        const ok = allowed
          ? res.status !== 403
          : res.status === 403 && res.body.code === 'FORBIDDEN';
        if (!ok) mismatches.push(`${role.key} ${route.method} ${path} -> ${res.status}`);
        if (allowed) expect(res.status, `${role.key} ${route.method} ${path}`).toBeLessThan(500);
      }
    }
    expect(mismatches).toEqual([]);
  });
});
