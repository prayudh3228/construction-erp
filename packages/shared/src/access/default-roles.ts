import { type Action, MODULES, type ModuleKey } from './modules.js';
import { type Grants } from './grants.js';

/**
 * The built-in roles and their DEFAULT permissions. The database is seeded from this table and an
 * Admin can change any role afterwards on the Roles screen (within the guard rails in
 * roles-rules.ts). docs/PERMISSIONS.md is generated from this file.
 *
 * Letters: v view, c create, e edit, a approve, d delete, x export.
 * These are a starting point to review with the company, not final (see ASSUMPTIONS.md).
 */

export const SYSTEM_ROLE_KEYS = [
  'admin',
  'director',
  'finance',
  'hr',
  'purchase',
  'stores',
  'planning',
  'senior_planner',
  'project_manager',
  'site',
  'sales',
] as const;
export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

export interface SystemRoleDefinition {
  key: SystemRoleKey;
  name: string;
  description: string;
  /** Sees every project without being assigned (brief: only Admin and Director see everything). */
  allProjects: boolean;
  /** Two-factor sign-in is required (brief: Admin, Director, Finance). */
  requiresMfa: boolean;
  grants: Grants;
}

const LETTERS: Record<string, Action> = {
  v: 'view',
  c: 'create',
  e: 'edit',
  a: 'approve',
  d: 'delete',
  x: 'export',
};

/** 'vcex' -> ['view', 'create', 'edit', 'export'], dropping actions the module does not have. */
function parse(table: Partial<Record<ModuleKey, string>>): Grants {
  const grants: Grants = {};
  for (const [key, letters] of Object.entries(table) as [ModuleKey, string][]) {
    const module = MODULES.find((m) => m.key === key);
    if (!module) throw new Error(`Unknown module ${key}`);
    const actions = [...letters].map((l) => {
      const a = LETTERS[l];
      if (!a) throw new Error(`Unknown action letter ${l}`);
      return a;
    });
    const valid = module.actions.filter((a) => actions.includes(a));
    if (valid.length) grants[key] = valid;
  }
  return grants;
}

/** Every business module (not Admin's), for the Director's "sees all business data". */
const BUSINESS_MODULES = MODULES.filter((m) => m.department !== 'admin').map((m) => m.key);

function everyBusinessModule(letters: string): Partial<Record<ModuleKey, string>> {
  return Object.fromEntries(BUSINESS_MODULES.map((k) => [k, letters]));
}

/** Planning's defaults, which the Senior planner and Project manager roles build on. */
function planningGrants(): Grants {
  return parse({
    projects: 'vcex',
    cost_codes: 'vcedx',
    documents: 'vcedx',
    estimates: 'vcedx',
    tender_pricing: 'vcex',
    schedule: 'vcedx',
    schedule_baseline: 'v',
    indents: 'va',
    site_reports: 'vx',
    quality: 'v',
    safety: 'v',
  });
}

export const SYSTEM_ROLES: readonly SystemRoleDefinition[] = [
  {
    key: 'admin',
    name: 'Admin',
    description:
      'Manages users, roles and company settings. Sees the project list for assignments, but no business data and no payroll.',
    allProjects: true,
    requiresMfa: true,
    grants: parse({
      users: 'vcex',
      roles: 'vcedx',
      settings: 've',
      audit_log: 'vx',
      projects: 'v',
    }),
  },
  {
    key: 'director',
    name: 'Director',
    description:
      'Director/CEO. Sees and approves all business data on every project, including payroll, bank details and tender pricing.',
    allProjects: true,
    requiresMfa: true,
    grants: parse({
      ...everyBusinessModule('vax'),
      projects: 'vceax',
      settings: 'v',
      audit_log: 'vx',
      users: 'v',
      roles: 'v',
    }),
  },
  {
    key: 'finance',
    name: 'Finance',
    description:
      'Accounts: bills, payments, journals, TDS, GST, site funds and Tally. Reads purchase orders, stock and hire for matching.',
    allProjects: false,
    requiresMfa: true,
    grants: parse({
      parties: 'vcedx',
      vendor_bank_details: 'vcex',
      bills_payments: 'vceadx',
      journals: 'vceadx',
      tax: 'vceadx',
      site_funds: 'vceadx',
      tally: 'vceax',
      projects: 'v',
      cost_codes: 'v',
      purchase_orders: 'vx',
      stock: 'vx',
      hire: 'vx',
      labour_contractors: 'vx',
    }),
  },
  {
    key: 'hr',
    name: 'HR',
    description: 'Employees, attendance, leave, payroll and labour contractors.',
    allProjects: false,
    requiresMfa: false,
    grants: parse({
      employees: 'vceadx',
      attendance: 'vceadx',
      payroll: 'vceax',
      labour_contractors: 'vcedx',
      projects: 'v',
      cost_codes: 'v',
    }),
  },
  {
    key: 'purchase',
    name: 'Purchase',
    description:
      'Indents, RFQs, quotes and purchase orders. Maintains vendors in the party master, without bank details.',
    allProjects: false,
    requiresMfa: false,
    grants: parse({
      indents: 'vcedx',
      rfqs: 'vceadx',
      purchase_orders: 'vceadx',
      parties: 'vcex',
      projects: 'v',
      cost_codes: 'v',
      stock: 'v',
    }),
  },
  {
    key: 'stores',
    name: 'Stores',
    description: 'Receipts, issues, transfers, stock counts and hired items. Raises indents.',
    allProjects: false,
    requiresMfa: false,
    grants: parse({
      stock: 'vcedx',
      hire: 'vceadx',
      indents: 'vc',
      purchase_orders: 'v',
      projects: 'v',
      cost_codes: 'v',
    }),
  },
  {
    key: 'planning',
    name: 'Planning',
    description:
      'Project setup, documents, estimates, budgets, tender pricing and schedules. Approves indents against budget.',
    allProjects: false,
    requiresMfa: false,
    grants: planningGrants(),
  },
  {
    key: 'senior_planner',
    name: 'Senior planner',
    description: 'Planning, plus proposing schedule baselines for the Director to approve.',
    allProjects: false,
    requiresMfa: false,
    grants: { ...planningGrants(), ...parse({ schedule_baseline: 'vc' }) },
  },
  {
    key: 'project_manager',
    name: 'Project manager',
    description:
      'Runs assigned projects: Planning, plus proposing schedule baselines and reading site stock, hire and attendance.',
    allProjects: false,
    requiresMfa: false,
    grants: {
      ...planningGrants(),
      ...parse({ schedule_baseline: 'vc', stock: 'v', hire: 'v', attendance: 'v' }),
    },
  },
  {
    key: 'site',
    name: 'Site',
    description:
      'Site engineers: progress, indents, site stock, hire logs, site vouchers, attendance, quality and safety records.',
    allProjects: false,
    requiresMfa: false,
    grants: parse({
      site_reports: 'vcedx',
      indents: 'vc',
      stock: 'vce',
      hire: 'vc',
      site_funds: 'vc',
      attendance: 'vc',
      quality: 'vce',
      safety: 'vce',
      schedule: 'v',
      documents: 'v',
      site_photos: 'vc',
      projects: 'v',
      cost_codes: 'v',
    }),
  },
  {
    key: 'sales',
    name: 'Sales',
    description: 'Units, leads, bookings and collections on development projects.',
    allProjects: false,
    requiresMfa: false,
    grants: parse({
      sales: 'vcedx',
      documents: 'v',
      projects: 'v',
    }),
  },
];

export function getSystemRole(key: SystemRoleKey): SystemRoleDefinition {
  const role = SYSTEM_ROLES.find((r) => r.key === key);
  if (!role) throw new Error(`Unknown system role ${key}`);
  return role;
}

export function isSystemRoleKey(value: string): value is SystemRoleKey {
  return (SYSTEM_ROLE_KEYS as readonly string[]).includes(value);
}

/**
 * Grants the built-in Admin role can never lose, so the company can always manage access.
 * (The last active Admin user is protected separately.)
 */
export const ADMIN_LOCKED_GRANTS: Grants = {
  users: ['view', 'create', 'edit'],
  roles: ['view', 'create', 'edit'],
};
