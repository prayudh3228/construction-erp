import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEPARTMENT_IDS } from '../navigation/departments.js';
import { DEMO_ACCOUNTS, DEMO_PROJECTS, DEMO_PROJECT_ASSIGNMENTS } from '../demo/index.js';
import {
  ACTIONS,
  ADMIN_LOCKED_GRANTS,
  MODULES,
  MODULE_KEYS,
  SYSTEM_ROLES,
  SYSTEM_ROLE_KEYS,
  type Grants,
  addedGrants,
  can,
  departmentsForGrants,
  getSystemRole,
  grantsSchema,
  grantsToPairs,
  hasGrant,
  invalidGrants,
  normalizeGrants,
  pairsToGrants,
  roleKeySchema,
  roleRuleProblems,
  sensitiveGrants,
  userAccessFor,
} from './index.js';
import { renderPermissionsMarkdown } from './permissions-doc.js';

const role = (key: (typeof SYSTEM_ROLE_KEYS)[number]) => getSystemRole(key);
const rolesWith = (module: (typeof MODULE_KEYS)[number], action: (typeof ACTIONS)[number]) =>
  SYSTEM_ROLES.filter((r) => hasGrant(r.grants, module, action)).map((r) => r.key);

describe('module registry', () => {
  it('every module has a known department, at least one action, and a unique key', () => {
    expect(new Set(MODULES.map((m) => m.key)).size).toBe(MODULES.length);
    expect(MODULES.map((m) => m.key)).toEqual([...MODULE_KEYS]);
    for (const m of MODULES) {
      expect(DEPARTMENT_IDS).toContain(m.department);
      expect(m.actions.length).toBeGreaterThan(0);
      for (const a of m.actions) expect(ACTIONS).toContain(a);
    }
  });

  it('every department has at least one module of its own', () => {
    for (const d of DEPARTMENT_IDS) {
      expect(MODULES.some((m) => m.department === d && !m.master)).toBe(true);
    }
  });

  it('the three sensitive areas from the brief are marked sensitive, and nothing else', () => {
    expect(MODULES.filter((m) => m.sensitive).map((m) => m.key)).toEqual([
      'tender_pricing',
      'vendor_bank_details',
      'payroll',
    ]);
  });
});

describe('grants', () => {
  it('normalise to registry order, drop duplicates, empty entries and actions not offered', () => {
    const messy = {
      users: ['edit', 'view', 'view', 'approve'],
      payroll: [],
      dashboard: ['export', 'view'],
    } as unknown as Grants;
    expect(normalizeGrants(messy)).toEqual({
      dashboard: ['view', 'export'],
      users: ['view', 'edit'],
    });
  });

  it('round-trip through database pairs; unknown pairs from elsewhere are ignored', () => {
    const g = role('finance').grants;
    expect(pairsToGrants(grantsToPairs(g))).toEqual(g);
    expect(
      pairsToGrants([
        { module: 'nope', action: 'view' },
        { module: 'users', action: 'fly' },
      ]),
    ).toEqual({});
  });

  it('the request schema rejects unknown modules and actions', () => {
    expect(grantsSchema.safeParse({ users: ['view'] }).success).toBe(true);
    expect(grantsSchema.safeParse({ nope: ['view'] }).success).toBe(false);
    expect(grantsSchema.safeParse({ users: ['fly'] }).success).toBe(false);
  });

  it('invalidGrants names actions a module does not offer', () => {
    expect(invalidGrants({ dashboard: ['view', 'delete'], zzz: ['view'] })).toEqual([
      'dashboard: delete is not offered',
      'zzz: unknown module',
    ]);
  });

  it('addedGrants and sensitiveGrants find what a change adds', () => {
    const before: Grants = { users: ['view'] };
    const after: Grants = { users: ['view', 'edit'], payroll: ['view'] };
    const added = addedGrants(before, after);
    expect(added).toEqual([
      { module: 'payroll', action: 'view' },
      { module: 'users', action: 'edit' },
    ]);
    expect(sensitiveGrants(added)).toEqual([{ module: 'payroll', action: 'view' }]);
  });
});

describe('departments shown in the sidebar', () => {
  it('come from viewable modules; master data alone does not open a tab', () => {
    expect(departmentsForGrants({ projects: ['view'], parties: ['view'] })).toEqual([]);
    expect(departmentsForGrants({ indents: ['create'] })).toEqual([]); // create without view
    expect(departmentsForGrants({ payroll: ['view'], stock: ['view'] })).toEqual(['stores', 'hr']);
  });

  it('for the built-in roles', () => {
    const depts = (k: (typeof SYSTEM_ROLE_KEYS)[number]) =>
      userAccessFor(role(k).grants, false).departments;
    expect(depts('admin')).toEqual(['admin']);
    expect(depts('director')).toEqual([...DEPARTMENT_IDS]);
    expect(depts('hr')).toEqual(['hr']);
    expect(depts('sales')).toEqual(['planning', 'sales']); // documents
    expect(depts('purchase')).toEqual(['purchase', 'stores']);
    expect(depts('finance')).toEqual(['purchase', 'stores', 'equipment', 'finance', 'hr']);
  });

  it('can() answers from the access object', () => {
    const access = userAccessFor(role('stores').grants, false);
    expect(can(access, 'stock', 'delete')).toBe(true);
    expect(can(access, 'stock', 'approve')).toBe(false);
    expect(can(access, 'payroll', 'view')).toBe(false);
  });
});

describe('default roles (the brief’s access rules)', () => {
  it('pass their own guard rails', () => {
    for (const r of SYSTEM_ROLES) expect(roleRuleProblems(r.key, r), r.key).toEqual([]);
    expect(SYSTEM_ROLES.map((r) => r.key)).toEqual([...SYSTEM_ROLE_KEYS]);
  });

  it('only Admin and Director see every project', () => {
    expect(SYSTEM_ROLES.filter((r) => r.allProjects).map((r) => r.key)).toEqual([
      'admin',
      'director',
    ]);
  });

  it('two-factor is required for Admin, Director and Finance only', () => {
    expect(SYSTEM_ROLES.filter((r) => r.requiresMfa).map((r) => r.key)).toEqual([
      'admin',
      'director',
      'finance',
    ]);
  });

  it('the Director can view, approve and export every business module, sensitive ones included', () => {
    for (const m of MODULES.filter((x) => x.department !== 'admin')) {
      for (const a of ['view', 'export', 'approve'] as const) {
        if (m.actions.includes(a))
          expect(hasGrant(role('director').grants, m.key, a), `${m.key}:${a}`).toBe(true);
      }
    }
    // ...but does not manage users, roles or settings.
    expect(hasGrant(role('director').grants, 'users', 'edit')).toBe(false);
    expect(hasGrant(role('director').grants, 'roles', 'edit')).toBe(false);
    expect(hasGrant(role('director').grants, 'settings', 'edit')).toBe(false);
  });

  it('Admin manages users, roles and settings, sees no business data and no payroll', () => {
    const admin = role('admin').grants;
    for (const m of MODULES) {
      const allowed = m.department === 'admin' || m.key === 'projects';
      if (!allowed) expect(admin[m.key], m.key).toBeUndefined();
    }
    expect(admin.projects).toEqual(['view']); // the project list, for assignments
    expect(hasGrant(admin, 'payroll', 'view')).toBe(false);
    for (const [m, actions] of Object.entries(ADMIN_LOCKED_GRANTS)) {
      for (const a of actions ?? []) expect(hasGrant(admin, m as 'users', a)).toBe(true);
    }
  });

  it('sensitive data is limited to the Director and the owning department', () => {
    expect(rolesWith('payroll', 'view')).toEqual(['director', 'hr']);
    expect(rolesWith('vendor_bank_details', 'view')).toEqual(['director', 'finance']);
    expect(rolesWith('tender_pricing', 'view')).toEqual([
      'director',
      'planning',
      'senior_planner',
      'project_manager',
    ]);
  });

  it('a senior planner or project manager proposes schedule baselines; the Director approves', () => {
    expect(rolesWith('schedule_baseline', 'create')).toEqual(['senior_planner', 'project_manager']);
    expect(rolesWith('schedule', 'approve')).toEqual(['director']);
  });

  it('a department user cannot see another department’s own data', () => {
    expect(rolesWith('bills_payments', 'view')).toEqual(['director', 'finance']);
    expect(rolesWith('employees', 'view')).toEqual(['director', 'hr']);
    expect(rolesWith('sales', 'view')).toEqual(['director', 'sales']);
    expect(rolesWith('journals', 'view')).toEqual(['director', 'finance']);
  });

  it('nobody manages users or roles except Admin; nobody deletes approved money records by default', () => {
    expect(rolesWith('users', 'edit')).toEqual(['admin']);
    expect(rolesWith('roles', 'edit')).toEqual(['admin']);
    expect(rolesWith('payroll', 'delete')).toEqual([]);
    expect(rolesWith('vendor_bank_details', 'delete')).toEqual([]);
  });
});

describe('role guard rails', () => {
  it('Admin must keep user and role management', () => {
    const admin = role('admin');
    const grants = { ...admin.grants, users: ['view' as const] };
    expect(roleRuleProblems('admin', { ...admin, grants })).toEqual([
      'Admin must keep Users: Create, so access can always be managed.',
      'Admin must keep Users: Edit, so access can always be managed.',
    ]);
  });

  it('Admin, Director and Finance cannot switch two-factor off', () => {
    for (const k of ['admin', 'director', 'finance'] as const) {
      expect(roleRuleProblems(k, { ...role(k), requiresMfa: false })).toContain(
        'Two-factor sign-in is always required for Admin, Director and Finance.',
      );
    }
    expect(roleRuleProblems('hr', { ...role('hr'), requiresMfa: false })).toEqual([]);
  });

  it('a custom role that can manage users must require two-factor', () => {
    const r = {
      grants: { users: ['view', 'edit'] } as Grants,
      requiresMfa: false,
      allProjects: false,
    };
    expect(roleRuleProblems('hr_admin', r)).toEqual([
      'A role that can manage users or roles must require two-factor sign-in.',
    ]);
    expect(roleRuleProblems('hr_admin', { ...r, requiresMfa: true })).toEqual([]);
    // Viewing the user list alone does not.
    expect(roleRuleProblems('auditor', { ...r, grants: { users: ['view'] } })).toEqual([]);
  });

  it('role keys are lower-case words', () => {
    expect(roleKeySchema.parse(' Site_Lead ')).toBe('site_lead');
    expect(roleKeySchema.safeParse('9lives').success).toBe(false);
    expect(roleKeySchema.safeParse('a').success).toBe(false);
    expect(roleKeySchema.safeParse('site-lead').success).toBe(false);
  });
});

describe('demo data', () => {
  it('assignments name real demo users and demo projects; sales only gets development projects', () => {
    const codes = new Set(DEMO_PROJECTS.map((p) => p.code));
    const users = new Set([...DEMO_ACCOUNTS.map((a) => a.username), 'demo.newstarter']);
    for (const [u, list] of Object.entries(DEMO_PROJECT_ASSIGNMENTS)) {
      expect(users.has(u), u).toBe(true);
      for (const c of list) expect(codes.has(c), c).toBe(true);
    }
    for (const c of DEMO_PROJECT_ASSIGNMENTS['demo.sales'] ?? []) {
      expect(DEMO_PROJECTS.find((p) => p.code === c)?.type).toBe('development');
    }
  });
});

describe('docs/PERMISSIONS.md', () => {
  // Prettier re-aligns tables, so compare with runs of spaces and dashes collapsed.
  const squash = (text: string) =>
    text
      .split('\n')
      .map((l) => (l.startsWith('|') ? l.replace(/ +/g, '').replace(/-+/g, '-') : l.trimEnd()))
      .filter((l) => l !== '')
      .join('\n');

  it('matches the code (regenerate with `pnpm --filter @erp/shared permissions:doc`)', () => {
    const file = fileURLToPath(new URL('../../../../docs/PERMISSIONS.md', import.meta.url));
    expect(squash(readFileSync(file, 'utf8'))).toBe(squash(renderPermissionsMarkdown()));
  });
});
