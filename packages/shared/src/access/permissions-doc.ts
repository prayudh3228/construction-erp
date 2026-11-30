import { DEPARTMENTS } from '../navigation/departments.js';
import { SYSTEM_ROLES } from './default-roles.js';
import { hasGrant } from './grants.js';
import { ACTIONS, type Action, MODULES } from './modules.js';
import { MFA_LOCKED_ROLES } from './roles-api.js';

const LETTER: Record<Action, string> = {
  view: 'V',
  create: 'C',
  edit: 'E',
  approve: 'A',
  delete: 'D',
  export: 'X',
};

/**
 * docs/PERMISSIONS.md, generated from the code so the document can never drift from what the API
 * enforces. A test fails when the file is out of date; regenerate with
 * `pnpm --filter @erp/shared permissions:doc`.
 */
export function renderPermissionsMarkdown(): string {
  const lines: string[] = [];
  const roles = SYSTEM_ROLES;
  lines.push(
    '# Permissions',
    '',
    '<!-- GENERATED from packages/shared/src/access by `pnpm --filter @erp/shared permissions:doc`. Do not edit by hand. -->',
    '',
    'Built in Phase 3. Every API route names the permission it needs (a module and an action) and the API checks it on every request, together with project assignment. Hiding screens in the web and phone apps is only a convenience. The permission matrix test (`apps/api/test/permissions-matrix.int.test.ts`) calls the API as every role for every module and action.',
    '',
    '## Rules',
    '',
    '- **Actions:** view, create, edit, approve, delete, export. A module only offers the actions that mean something for it (a dash in the table below means the action does not exist for that module).',
    '- **Roles:** the built-in roles below are seeded with these defaults. An Admin can change any role and add new ones on the Roles screen (Admin > Roles). These defaults are a starting point to review with the company.',
    '- **One role per user.** For a different mix (for example a Finance clerk who cannot approve), add a role.',
    '- **Departments:** a department tab appears when the user can view at least one of its modules. Viewing master data (project list, cost codes, party master) does not open a tab by itself.',
    '- **Projects:** Admin and Director see every project (the role\'s "all projects" switch). Everyone else sees only the projects assigned to them on the Users screen. A project someone cannot see answers "not found", so its existence is not revealed. Company-wide records (not tied to a project) are visible to anyone with view on the module.',
    `- **Two-factor sign-in:** required for ${MFA_LOCKED_ROLES.map((k) => roles.find((r) => r.key === k)?.name).join(', ')} (cannot be switched off), and for any role that can manage users or roles.`,
    "- **Sensitive data** (payroll, vendor bank details, tender pricing, marked ★): granting it asks for the admin's password again and is highlighted on the Roles screen. By default only the Director and the owning department have it; Admin does not see payroll.",
    "- **Guard rails:** the Admin role always keeps Users and Roles (view, create, edit); built-in roles cannot be deleted; a role still held by users cannot be deleted; the last active Admin user cannot be removed (Phase 2c); nobody can add access to their own role (another admin has to, so an Admin cannot quietly give themselves payroll) or take role management away from it. Every change to roles, role assignments and project assignments asks for the admin's password again.",
    '- **Managing users is a trusted power:** whoever can create or edit users can give any role, including Admin, so the Users permission is only for people trusted with all access. Accounts whose role can manage users or roles (and giving such a role) are reserved for people who can manage roles. A user manager without "all projects" sees and assigns only the projects they see themselves.',
    '- **Errors:** no permission answers 403 `FORBIDDEN`; a project outside your assignment answers 404 `PROJECT_NOT_FOUND`.',
    '',
    '## Roles',
    '',
    '| Role | All projects | Two-factor | What it is for |',
    '| --- | --- | --- | --- |',
  );
  for (const r of roles) {
    lines.push(
      `| ${r.name} | ${r.allProjects ? 'Yes' : 'Assigned only'} | ${r.requiresMfa ? 'Required' : 'Optional'} | ${r.description} |`,
    );
  }
  lines.push(
    '',
    '## Default matrix',
    '',
    'V view, C create, E edit, A approve, D delete, X export. ★ sensitive. Empty: no access.',
    '',
  );
  lines.push(`| Module | ${roles.map((r) => r.name).join(' | ')} |`);
  lines.push(`| --- | ${roles.map(() => '---').join(' | ')} |`);
  for (const dept of DEPARTMENTS) {
    const modules = MODULES.filter((m) => m.department === dept.id);
    if (!modules.length) continue;
    lines.push(`| **${dept.label}** | ${roles.map(() => '').join(' | ')} |`);
    for (const m of modules) {
      const cells = roles.map((r) =>
        ACTIONS.map((a) => {
          if (!m.actions.includes(a)) return '';
          return hasGrant(r.grants, m.key, a) ? LETTER[a] : '';
        }).join(''),
      );
      lines.push(`| ${m.label}${m.sensitive ? ' ★' : ''} | ${cells.join(' | ')} |`);
    }
  }
  lines.push(
    '',
    '## Modules',
    '',
    '| Module | Key | Department | Actions offered | Built in phase |',
  );
  lines.push('| --- | --- | --- | --- | --- |');
  for (const m of MODULES) {
    const dept = DEPARTMENTS.find((d) => d.id === m.department)?.label ?? m.department;
    const offered = ACTIONS.map((a) => (m.actions.includes(a) ? LETTER[a] : '-')).join('');
    const tags = [m.master ? 'master data' : '', m.sensitive ? 'sensitive' : '']
      .filter(Boolean)
      .join(', ');
    lines.push(
      `| ${m.label}${tags ? ` (${tags})` : ''} | \`${m.key}\` | ${dept} | ${offered} | ${m.phase} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}
