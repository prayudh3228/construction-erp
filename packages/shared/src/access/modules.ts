import { z } from 'zod';
import { type DepartmentId } from '../navigation/departments.js';

/**
 * Permission model (Phase 3): a role holds a set of (module, action) grants. Every API route names
 * the grant it needs, and the API checks it on every request. See docs/PERMISSIONS.md.
 */

/** The six permission levels from the brief. */
export const ACTIONS = ['view', 'create', 'edit', 'approve', 'delete', 'export'] as const;
export const actionSchema = z.enum(ACTIONS);
export type Action = z.infer<typeof actionSchema>;

export const ACTION_LABELS: Record<Action, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  approve: 'Approve',
  delete: 'Delete',
  export: 'Export',
};

/**
 * Modules: the unit permissions are granted on. Most screens of later phases belong to one module.
 * Order is the order the Roles screen shows them (grouped by department).
 */
export const MODULE_KEYS = [
  'dashboard',
  // Planning
  'projects',
  'cost_codes',
  'documents',
  'estimates',
  'tender_pricing',
  'schedule',
  'schedule_baseline',
  // Execution (site)
  'site_reports',
  'site_photos',
  // Purchase
  'indents',
  'rfqs',
  'rfq_award_exceptions',
  'purchase_orders',
  // Stores and hire
  'stock',
  'hire',
  // Accounts and finance
  'parties',
  'vendor_bank_details',
  'bills_payments',
  'journals',
  'tax',
  'site_funds',
  'tally',
  // Sales
  'sales',
  // HR and labour
  'employees',
  'attendance',
  'payroll',
  'labour_contractors',
  // Compliance
  'quality',
  'safety',
  'legal',
  // Admin
  'users',
  'roles',
  'settings',
  'audit_log',
] as const;

export const moduleKeySchema = z.enum(MODULE_KEYS);
export type ModuleKey = z.infer<typeof moduleKeySchema>;

export interface ModuleInfo {
  key: ModuleKey;
  label: string;
  description: string;
  /** The department tab the module lives under. */
  department: DepartmentId;
  /**
   * Company-wide master data other departments read (projects, cost codes, parties). Viewing a
   * master does not by itself put its department in the sidebar.
   */
  master?: boolean;
  /**
   * Sensitive data with extra restrictions (brief: payroll, vendor bank details, tender pricing).
   * Granting it needs the granter's password and is highlighted on the Roles screen.
   */
  sensitive?: boolean;
  /** Which actions mean anything for this module. The others can never be granted. */
  actions: readonly Action[];
  /** The phase that builds the module's screens and routes. */
  phase: number;
}

const ALL: readonly Action[] = ACTIONS;

export const MODULES: readonly ModuleInfo[] = [
  {
    key: 'dashboard',
    label: 'Management dashboard',
    description: 'Company and project health, management reports.',
    department: 'dashboard',
    actions: ['view', 'export'],
    phase: 33,
  },
  {
    key: 'projects',
    label: 'Project master',
    description: 'Projects, type (contract or development), dates, status, closure.',
    department: 'planning',
    master: true,
    actions: ALL,
    phase: 5,
  },
  {
    key: 'cost_codes',
    label: 'Cost codes',
    description: 'Company-wide and project cost codes.',
    department: 'planning',
    master: true,
    actions: ALL,
    phase: 5,
  },
  {
    key: 'documents',
    label: 'Project documents',
    description: 'Intake, document folders and BOQ import.',
    department: 'planning',
    actions: ALL,
    phase: 7,
  },
  {
    key: 'estimates',
    label: 'Estimates and budget',
    description: 'Estimate versions, approval and the budget baseline.',
    department: 'planning',
    actions: ALL,
    phase: 8,
  },
  {
    key: 'tender_pricing',
    label: 'Tender pricing',
    description: 'Bid rates, margins and quoted prices.',
    department: 'planning',
    sensitive: true,
    actions: ALL,
    phase: 8,
  },
  {
    key: 'schedule',
    label: 'Schedule',
    description:
      'Tasks, milestones, completion forecasts and delay reasons. Approve: approve schedule baselines.',
    department: 'planning',
    actions: ALL,
    phase: 9,
  },
  {
    key: 'schedule_baseline',
    label: 'Schedule baseline proposals',
    description:
      'Propose a new schedule baseline (create); the Director approves it with Schedule approve.',
    department: 'planning',
    actions: ['view', 'create'],
    phase: 9,
  },
  {
    key: 'site_reports',
    label: 'Site progress',
    description: 'Daily progress reports, measurements and snag lists.',
    department: 'execution',
    actions: ALL,
    phase: 27,
  },
  {
    key: 'site_photos',
    label: 'Site photo uploads',
    description:
      'Send progress photos, delivery challans and site vouchers from the phone into the project files (create). Does not open intakes, folders or BOQ import.',
    department: 'execution',
    actions: ['view', 'create'],
    phase: 29,
  },
  {
    key: 'indents',
    label: 'Indents',
    description: 'Material requests and their approval.',
    department: 'purchase',
    actions: ALL,
    phase: 10,
  },
  {
    key: 'rfqs',
    label: 'RFQs and quotes',
    description: 'Requests for quotation, quotes and comparative statements.',
    department: 'purchase',
    actions: ALL,
    phase: 11,
  },
  {
    key: 'rfq_award_exceptions',
    label: 'RFQ awards not to the lowest',
    description:
      'Award an RFQ line to a vendor whose landed cost is not the lowest (approve). Without it only the lowest can be awarded.',
    department: 'purchase',
    actions: ['view', 'approve'],
    phase: 11,
  },
  {
    key: 'purchase_orders',
    label: 'Purchase orders',
    description: 'Purchase orders, approval and status.',
    department: 'purchase',
    actions: ALL,
    phase: 12,
  },
  {
    key: 'stock',
    label: 'Stock',
    description: 'Goods receipts, issues, transfers, counts and the stock ledger.',
    department: 'stores',
    actions: ALL,
    phase: 13,
  },
  {
    key: 'hire',
    label: 'Hired items',
    description: 'Returnables, hire agreements, usage logs and hire bills.',
    department: 'equipment',
    actions: ALL,
    phase: 15,
  },
  {
    key: 'parties',
    label: 'Party master',
    description: 'Vendors, contractors and customers (without bank details).',
    department: 'finance',
    master: true,
    actions: ALL,
    phase: 6,
  },
  {
    key: 'vendor_bank_details',
    label: 'Vendor bank details',
    description: 'Bank account numbers and IFSC codes of parties.',
    department: 'finance',
    sensitive: true,
    actions: ['view', 'create', 'edit', 'delete', 'export'],
    phase: 6,
  },
  {
    key: 'bills_payments',
    label: 'Bills and payments',
    description: 'Bills, payments, advances, notes, ageing and party ledgers.',
    department: 'finance',
    actions: ALL,
    phase: 16,
  },
  {
    key: 'journals',
    label: 'Journals',
    description: 'Journals, day book and trial balance.',
    department: 'finance',
    actions: ALL,
    phase: 17,
  },
  {
    key: 'tax',
    label: 'TDS and GST',
    description: 'TDS, GST, challans and returns data.',
    department: 'finance',
    actions: ALL,
    phase: 19,
  },
  {
    key: 'site_funds',
    label: 'Site funds',
    description: 'Prepaid site cards, top-ups, site vouchers and reconciliation.',
    department: 'finance',
    actions: ALL,
    phase: 21,
  },
  {
    key: 'tally',
    label: 'Tally integration',
    description: 'Tally import, export batches and reconciliation.',
    department: 'finance',
    actions: ['view', 'create', 'edit', 'approve', 'export'],
    phase: 22,
  },
  {
    key: 'sales',
    label: 'Sales',
    description: 'Units, leads, bookings, payment schedules and collections.',
    department: 'sales',
    actions: ALL,
    phase: 30,
  },
  {
    key: 'employees',
    label: 'Employees and leave',
    description: 'Employee master, leave and exits.',
    department: 'hr',
    actions: ALL,
    phase: 23,
  },
  {
    key: 'attendance',
    label: 'Attendance',
    description: 'Daily attendance, including site attendance from the phone.',
    department: 'hr',
    actions: ALL,
    phase: 23,
  },
  {
    key: 'payroll',
    label: 'Payroll',
    description: 'Salaries, payslips, statutory deductions and bank files.',
    department: 'hr',
    sensitive: true,
    actions: ALL,
    phase: 24,
  },
  {
    key: 'labour_contractors',
    label: 'Labour contractors',
    description: 'Contractors, work orders, headcount and contractor bills.',
    department: 'hr',
    actions: ALL,
    phase: 25,
  },
  {
    key: 'quality',
    label: 'Quality',
    description: 'Inspections and test reports.',
    department: 'quality',
    actions: ALL,
    phase: 31,
  },
  {
    key: 'safety',
    label: 'Safety',
    description: 'Incidents, toolbox talks and permits.',
    department: 'safety',
    actions: ALL,
    phase: 31,
  },
  {
    key: 'legal',
    label: 'Legal and compliance',
    description: 'Licences, approvals, insurance and expiry tracking.',
    department: 'legal',
    actions: ALL,
    phase: 31,
  },
  {
    key: 'users',
    label: 'Users',
    description: 'Accounts, leavers, password and two-factor resets, project assignment.',
    department: 'admin',
    actions: ['view', 'create', 'edit', 'export'],
    phase: 2,
  },
  {
    key: 'roles',
    label: 'Roles and permissions',
    description: 'Roles and what each one may do.',
    department: 'admin',
    actions: ['view', 'create', 'edit', 'delete', 'export'],
    phase: 3,
  },
  {
    key: 'settings',
    label: 'Company settings',
    description: 'Company profile, branding, numbering, approval limits, tax tables.',
    department: 'admin',
    actions: ['view', 'edit'],
    phase: 4,
  },
  {
    key: 'audit_log',
    label: 'Audit log',
    description: 'Who viewed, created, changed, approved or exported what, and when.',
    department: 'admin',
    actions: ['view', 'export'],
    phase: 4,
  },
];

const byKey = new Map(MODULES.map((m) => [m.key, m]));

export function getModule(key: ModuleKey): ModuleInfo {
  const m = byKey.get(key);
  if (!m) throw new Error(`Unknown module: ${key}`);
  return m;
}

export function isModuleKey(value: unknown): value is ModuleKey {
  return moduleKeySchema.safeParse(value).success;
}

/** Whether the action means anything for the module (only those can be granted). */
export function moduleHasAction(key: ModuleKey, action: Action): boolean {
  return getModule(key).actions.includes(action);
}

/**
 * Modules that control who has access. A role holding any of these grants can change what other
 * people may do, so it must always use two-factor sign-in.
 */
export const ACCESS_ADMIN_MODULES: readonly ModuleKey[] = ['users', 'roles'];
