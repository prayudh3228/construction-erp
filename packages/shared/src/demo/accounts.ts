import { type SystemRoleKey } from '../access/default-roles.js';

/**
 * FAKE demo accounts seeded into local databases. The API's demo sign-in (only when
 * AUTH_DEMO_LOGIN=true, never in production) accepts these usernames and nothing else.
 */
export interface DemoAccount {
  username: string;
  displayName: string;
  role: SystemRoleKey;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { username: 'demo.director', displayName: 'Demo Director', role: 'director' },
  { username: 'demo.admin', displayName: 'Demo Admin', role: 'admin' },
  { username: 'demo.finance', displayName: 'Demo Finance', role: 'finance' },
  { username: 'demo.hr', displayName: 'Demo HR', role: 'hr' },
  { username: 'demo.purchase', displayName: 'Demo Purchase', role: 'purchase' },
  // Q14: a second Purchase user approves the orders demo.purchase raises (makers never approve).
  { username: 'demo.purchasemgr', displayName: 'Demo Purchase Manager', role: 'purchase' },
  { username: 'demo.stores', displayName: 'Demo Stores', role: 'stores' },
  { username: 'demo.planning', displayName: 'Demo Planning', role: 'planning' },
  {
    username: 'demo.seniorplanner',
    displayName: 'Demo Senior Planner',
    role: 'senior_planner',
  },
  { username: 'demo.pm', displayName: 'Demo Project Manager', role: 'project_manager' },
  { username: 'demo.site', displayName: 'Demo Site Engineer', role: 'site' },
  { username: 'demo.sales', displayName: 'Demo Sales', role: 'sales' },
];

export function isDemoUsername(username: string): boolean {
  const u = username.trim().toLowerCase();
  return DEMO_ACCOUNTS.some((a) => a.username === u);
}

/**
 * FAKE demo project assignments (project codes from DEMO_PROJECTS) for the seeded demo users.
 * Admin and Director see every project through their role, so they need none.
 */
export const DEMO_PROJECT_ASSIGNMENTS: Readonly<Record<string, readonly string[]>> = {
  'demo.finance': ['PRJ-001', 'PRJ-002', 'PRJ-003', 'PRJ-004', 'PRJ-005', 'PRJ-006'],
  'demo.hr': ['PRJ-001', 'PRJ-002', 'PRJ-003', 'PRJ-004', 'PRJ-005', 'PRJ-006'],
  'demo.purchase': ['PRJ-001', 'PRJ-002', 'PRJ-003'],
  'demo.purchasemgr': ['PRJ-001', 'PRJ-002', 'PRJ-003'],
  'demo.stores': ['PRJ-001', 'PRJ-003'],
  'demo.planning': ['PRJ-001', 'PRJ-002', 'PRJ-003', 'PRJ-004'],
  'demo.seniorplanner': ['PRJ-001', 'PRJ-002', 'PRJ-003', 'PRJ-004'],
  'demo.pm': ['PRJ-001', 'PRJ-002'],
  'demo.site': ['PRJ-001', 'PRJ-003'],
  'demo.sales': ['PRJ-002', 'PRJ-004', 'PRJ-006'],
  'demo.newstarter': ['PRJ-003'],
};
