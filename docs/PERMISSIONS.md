# Permissions

<!-- GENERATED from packages/shared/src/access by `pnpm --filter @erp/shared permissions:doc`. Do not edit by hand. -->

Built in Phase 3. Every API route names the permission it needs (a module and an action) and the API checks it on every request, together with project assignment. Hiding screens in the web and phone apps is only a convenience. The permission matrix test (`apps/api/test/permissions-matrix.int.test.ts`) calls the API as every role for every module and action.

## Rules

- **Actions:** view, create, edit, approve, delete, export. A module only offers the actions that mean something for it (a dash in the table below means the action does not exist for that module).
- **Roles:** the built-in roles below are seeded with these defaults. An Admin can change any role and add new ones on the Roles screen (Admin > Roles). These defaults are a starting point to review with the company.
- **One role per user.** For a different mix (for example a Finance clerk who cannot approve), add a role.
- **Departments:** a department tab appears when the user can view at least one of its modules. Viewing master data (project list, cost codes, party master) does not open a tab by itself.
- **Projects:** Admin and Director see every project (the role's "all projects" switch). Everyone else sees only the projects assigned to them on the Users screen. A project someone cannot see answers "not found", so its existence is not revealed. Company-wide records (not tied to a project) are visible to anyone with view on the module.
- **Two-factor sign-in:** required for Admin, Director, Finance (cannot be switched off), and for any role that can manage users or roles.
- **Sensitive data** (payroll, vendor bank details, tender pricing, marked ★): granting it asks for the admin's password again and is highlighted on the Roles screen. By default only the Director and the owning department have it; Admin does not see payroll.
- **Guard rails:** the Admin role always keeps Users and Roles (view, create, edit); built-in roles cannot be deleted; a role still held by users cannot be deleted; the last active Admin user cannot be removed (Phase 2c); nobody can add access to their own role (another admin has to, so an Admin cannot quietly give themselves payroll) or take role management away from it. Every change to roles, role assignments and project assignments asks for the admin's password again.
- **Managing users is a trusted power:** whoever can create or edit users can give any role, including Admin, so the Users permission is only for people trusted with all access. Accounts whose role can manage users or roles (and giving such a role) are reserved for people who can manage roles. A user manager without "all projects" sees and assigns only the projects they see themselves.
- **Errors:** no permission answers 403 `FORBIDDEN`; a project outside your assignment answers 404 `PROJECT_NOT_FOUND`.

## Roles

| Role            | All projects  | Two-factor | What it is for                                                                                                           |
| --------------- | ------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| Admin           | Yes           | Required   | Manages users, roles and company settings. Sees the project list for assignments, but no business data and no payroll.   |
| Director        | Yes           | Required   | Director/CEO. Sees and approves all business data on every project, including payroll, bank details and tender pricing.  |
| Finance         | Assigned only | Required   | Accounts: bills, payments, journals, TDS, GST, site funds and Tally. Reads purchase orders, stock and hire for matching. |
| HR              | Assigned only | Optional   | Employees, attendance, leave, payroll and labour contractors.                                                            |
| Purchase        | Assigned only | Optional   | Indents, RFQs, quotes and purchase orders. Maintains vendors in the party master, without bank details.                  |
| Stores          | Assigned only | Optional   | Receipts, issues, transfers, stock counts and hired items. Raises indents.                                               |
| Planning        | Assigned only | Optional   | Project setup, documents, estimates, budgets, tender pricing and schedules. Approves indents against budget.             |
| Senior planner  | Assigned only | Optional   | Planning, plus proposing schedule baselines for the Director to approve.                                                 |
| Project manager | Assigned only | Optional   | Runs assigned projects: Planning, plus proposing schedule baselines and reading site stock, hire and attendance.         |
| Site            | Assigned only | Optional   | Site engineers: progress, indents, site stock, hire logs, site vouchers, attendance, quality and safety records.         |
| Sales           | Assigned only | Optional   | Units, leads, bookings and collections on development projects.                                                          |

## Default matrix

V view, C create, E edit, A approve, D delete, X export. ★ sensitive. Empty: no access.

| Module                       | Admin | Director | Finance | HR     | Purchase | Stores | Planning | Senior planner | Project manager | Site  | Sales |
| ---------------------------- | ----- | -------- | ------- | ------ | -------- | ------ | -------- | -------------- | --------------- | ----- | ----- |
| **Management dashboard**     |       |          |         |        |          |        |          |                |                 |       |       |
| Management dashboard         |       | VX       |         |        |          |        |          |                |                 |       |       |
| **Planning**                 |       |          |         |        |          |        |          |                |                 |       |       |
| Project master               | V     | VCEAX    | V       | V      | V        | V      | VCEX     | VCEX           | VCEX            | V     | V     |
| Cost codes                   |       | VAX      | V       | V      | V        | V      | VCEDX    | VCEDX          | VCEDX           | V     |       |
| Project documents            |       | VAX      |         |        |          |        | VCEDX    | VCEDX          | VCEDX           | V     | V     |
| Estimates and budget         |       | VAX      |         |        |          |        | VCEDX    | VCEDX          | VCEDX           |       |       |
| Tender pricing ★             |       | VAX      |         |        |          |        | VCEX     | VCEX           | VCEX            |       |       |
| Schedule                     |       | VAX      |         |        |          |        | VCEDX    | VCEDX          | VCEDX           | V     |       |
| Schedule baseline proposals  |       | V        |         |        |          |        | V        | VC             | VC              |       |       |
| **Execution (site)**         |       |          |         |        |          |        |          |                |                 |       |       |
| Site progress                |       | VAX      |         |        |          |        | VX       | VX             | VX              | VCEDX |       |
| Site photo uploads           |       | V        |         |        |          |        |          |                |                 | VC    |       |
| **Purchase**                 |       |          |         |        |          |        |          |                |                 |       |       |
| Indents                      |       | VAX      |         |        | VCEDX    | VC     | VA       | VA             | VA              | VC    |       |
| RFQs and quotes              |       | VAX      |         |        | VCEADX   |        |          |                |                 |       |       |
| RFQ awards not to the lowest |       | VA       |         |        |          |        |          |                |                 |       |       |
| Purchase orders              |       | VAX      | VX      |        | VCEADX   | V      |          |                |                 |       |       |
| **Stores and inventory**     |       |          |         |        |          |        |          |                |                 |       |       |
| Stock                        |       | VAX      | VX      |        | V        | VCEDX  |          |                | V               | VCE   |       |
| **Equipment and hire**       |       |          |         |        |          |        |          |                |                 |       |       |
| Hired items                  |       | VAX      | VX      |        |          | VCEADX |          |                | V               | VC    |       |
| **Accounts and finance**     |       |          |         |        |          |        |          |                |                 |       |       |
| Party master                 |       | VAX      | VCEDX   |        | VCEX     |        |          |                |                 |       |       |
| Vendor bank details ★        |       | VX       | VCEX    |        |          |        |          |                |                 |       |       |
| Bills and payments           |       | VAX      | VCEADX  |        |          |        |          |                |                 |       |       |
| Journals                     |       | VAX      | VCEADX  |        |          |        |          |                |                 |       |       |
| TDS and GST                  |       | VAX      | VCEADX  |        |          |        |          |                |                 |       |       |
| Site funds                   |       | VAX      | VCEADX  |        |          |        |          |                |                 | VC    |       |
| Tally integration            |       | VAX      | VCEAX   |        |          |        |          |                |                 |       |       |
| **Sales**                    |       |          |         |        |          |        |          |                |                 |       |       |
| Sales                        |       | VAX      |         |        |          |        |          |                |                 |       | VCEDX |
| **HR and labour**            |       |          |         |        |          |        |          |                |                 |       |       |
| Employees and leave          |       | VAX      |         | VCEADX |          |        |          |                |                 |       |       |
| Attendance                   |       | VAX      |         | VCEADX |          |        |          |                | V               | VC    |       |
| Payroll ★                    |       | VAX      |         | VCEAX  |          |        |          |                |                 |       |       |
| Labour contractors           |       | VAX      | VX      | VCEDX  |          |        |          |                |                 |       |       |
| **Quality**                  |       |          |         |        |          |        |          |                |                 |       |       |
| Quality                      |       | VAX      |         |        |          |        | V        | V              | V               | VCE   |       |
| **Safety**                   |       |          |         |        |          |        |          |                |                 |       |       |
| Safety                       |       | VAX      |         |        |          |        | V        | V              | V               | VCE   |       |
| **Legal and compliance**     |       |          |         |        |          |        |          |                |                 |       |       |
| Legal and compliance         |       | VAX      |         |        |          |        |          |                |                 |       |       |
| **Admin**                    |       |          |         |        |          |        |          |                |                 |       |       |
| Users                        | VCEX  | V        |         |        |          |        |          |                |                 |       |       |
| Roles and permissions        | VCEDX | V        |         |        |          |        |          |                |                 |       |       |
| Company settings             | VE    | V        |         |        |          |        |          |                |                 |       |       |
| Audit log                    | VX    | VX       |         |        |          |        |          |                |                 |       |       |

## Modules

| Module                          | Key                    | Department           | Actions offered | Built in phase |
| ------------------------------- | ---------------------- | -------------------- | --------------- | -------------- |
| Management dashboard            | `dashboard`            | Management dashboard | V----X          | 33             |
| Project master (master data)    | `projects`             | Planning             | VCEADX          | 5              |
| Cost codes (master data)        | `cost_codes`           | Planning             | VCEADX          | 5              |
| Project documents               | `documents`            | Planning             | VCEADX          | 7              |
| Estimates and budget            | `estimates`            | Planning             | VCEADX          | 8              |
| Tender pricing (sensitive)      | `tender_pricing`       | Planning             | VCEADX          | 8              |
| Schedule                        | `schedule`             | Planning             | VCEADX          | 9              |
| Schedule baseline proposals     | `schedule_baseline`    | Planning             | VC----          | 9              |
| Site progress                   | `site_reports`         | Execution (site)     | VCEADX          | 27             |
| Site photo uploads              | `site_photos`          | Execution (site)     | VC----          | 29             |
| Indents                         | `indents`              | Purchase             | VCEADX          | 10             |
| RFQs and quotes                 | `rfqs`                 | Purchase             | VCEADX          | 11             |
| RFQ awards not to the lowest    | `rfq_award_exceptions` | Purchase             | V--A--          | 11             |
| Purchase orders                 | `purchase_orders`      | Purchase             | VCEADX          | 12             |
| Stock                           | `stock`                | Stores and inventory | VCEADX          | 13             |
| Hired items                     | `hire`                 | Equipment and hire   | VCEADX          | 15             |
| Party master (master data)      | `parties`              | Accounts and finance | VCEADX          | 6              |
| Vendor bank details (sensitive) | `vendor_bank_details`  | Accounts and finance | VCE-DX          | 6              |
| Bills and payments              | `bills_payments`       | Accounts and finance | VCEADX          | 16             |
| Journals                        | `journals`             | Accounts and finance | VCEADX          | 17             |
| TDS and GST                     | `tax`                  | Accounts and finance | VCEADX          | 19             |
| Site funds                      | `site_funds`           | Accounts and finance | VCEADX          | 21             |
| Tally integration               | `tally`                | Accounts and finance | VCEA-X          | 22             |
| Sales                           | `sales`                | Sales                | VCEADX          | 30             |
| Employees and leave             | `employees`            | HR and labour        | VCEADX          | 23             |
| Attendance                      | `attendance`           | HR and labour        | VCEADX          | 23             |
| Payroll (sensitive)             | `payroll`              | HR and labour        | VCEADX          | 24             |
| Labour contractors              | `labour_contractors`   | HR and labour        | VCEADX          | 25             |
| Quality                         | `quality`              | Quality              | VCEADX          | 31             |
| Safety                          | `safety`               | Safety               | VCEADX          | 31             |
| Legal and compliance            | `legal`                | Legal and compliance | VCEADX          | 31             |
| Users                           | `users`                | Admin                | VCE--X          | 2              |
| Roles and permissions           | `roles`                | Admin                | VCE-DX          | 3              |
| Company settings                | `settings`             | Admin                | V-E---          | 4              |
| Audit log                       | `audit_log`            | Admin                | V----X          | 4              |
