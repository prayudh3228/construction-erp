# Progress (handoff file)

A fresh session resumes from this file. Read it, then only the files the next phase touches. `docs/ARCHITECTURE.md` explains how the system fits together; `docs/DATA_MODEL.md` lists the tables. The per-phase user guides (`docs/guides/`) are for the company's users, not needed to resume.

## Status

- **Current phase:** 6 (Party master, a milestone), built whole, pull request open for review. Phases 0 to 5 are merged.
- **Next:** Phase 7 (Intake and documents). Do not start it without the owner's go. After merging Phase 6, tag `v0.1` (first milestone).
- Rules: one phase at a time, built whole (no sub-phases), own branch, one PR, stop for approval. Lesser tasks (screens to a spec, docs, routine reviews) go to Sonnet sub-agents.
- Open questions for the company: Q5 permission table (and Admin creating roles with sensitive grants), Q6 approval limits, Q7 document number formats, Q8 part 1 cost-code list (after verification; demo list stays), Q9 approval of new parties and a sample party list. Answered: Q1 (A1 to A7) and Q8 part 2 (only the Director starts, holds and completes projects), both 01-12-2026.

## What exists (Phases 0 to 6)

- **Repo (0):** pnpm + Turborepo; `apps/api` (NestJS 12, Prisma 7, Postgres 16), `apps/web` (React 19, Vite, Tailwind, TanStack Router/Query/Table), `apps/mobile` (Expo SDK 58), `packages/shared` (types, Zod schemas, money in paise, India dates), `packages/config`. Docker Compose (db, api, web via nginx), GitHub Actions CI (checks, integration, Compose + Playwright E2E, gitleaks).
- **Design and shells (1a, 1b):** one token file with contrast tests; web shell with department sidebar, project switcher (`?project=` = all, `company` or a project id), DataTable and Empty/Error/Loading states; mobile tabs Today, Capture, Sync, More with offline banner. Demo mode is a build flag (on for dev, tests and Compose only).
- **Sign-in (2a to 2d):** server-side sessions (web cookie, phone Bearer), scrypt, lockout, idle and absolute timeouts, forced password change, two-factor (TOTP, recovery codes) required by role, leaver deactivation ends sessions, user administration, phone sign-in with secure storage and offline reopen.
- **Access (3):** 32 modules under 13 departments, six actions, 9 built-in roles (defaults in `packages/shared/src/access/default-roles.ts`, doc `docs/PERMISSIONS.md` generated), roles editor with guard rails, project assignment (`ProjectAccessService`: unassigned projects are 404), permission matrix test over every role, module, action and real route.
- **Audit and settings (4):** append-only `audit_events` written in the same transaction as each change; company profile (GSTIN checks), branding, session timeouts, 17 numbering series (`NumberingService.next` inside the document's transaction), approval-limit rules engine (`ApprovalRulesService`, dated versions, demo limits).
- **Project master and cost codes (5):** `/api/projects` (CRUD, `POST :id/status` needs approve, blocks, CSV export), `/api/cost-codes` (dotted, four levels, standard plus per-project, `usable` for booking). Codes fixed once created (triggers). Web: Project master, project page, Cost codes. Seed `0006`.
- **Party master (6):** see below.

### Phase 6: Party master (01-12-2026 to 06-12-2026)

- Shared (`packages/shared/src/parties`): schemas, field rules (`partyProblems`, `withGstinDefaults`), duplicate keys, group tree, import layout and cell parsers. Demo parties in `@erp/shared/demo`.
- API (`apps/api/src/parties`): parties (CRUD, switch off, delete when unused, merge, duplicate check, import with dry run, CSV export), party groups, TDS categories (read), bank accounts (`vendor_bank_details`: encrypted, masked, audited reveal, number never changes), `GET /api/projects/client-options`. Migration: tables, CHECKs, unique indexes (Tally name, live GSTIN, one primary account), triggers (group never moves, merge final, bank number fixed), primary groups and a starting TDS list (verify with the CA). Seed `0007-demo-parties`.
- Web: Party master list (filters, export, import, groups), party page (details, switch off, merge, bank accounts), import dialog (.xlsx/.csv, report, accept duplicates), project client picker. Links on the Accounts and finance and Purchase pages.
- Assumptions A86 to A96; question Q9.
- Milestone review (Sonnet, everything since Phase 0): no high-severity issue. Fixed: ids shaped like UUIDs gave 500 (audit, approval rules); project client vs merge race (share lock); merge now switches the duplicate's bank accounts off and audits each moved project; imported bank accounts audited under bank details; group locks while saving parties; user role-change lock order; similar-name keys kept initials; Excel numbers beyond 15 digits flagged; phone offline reopen refused past the session's absolute end.
- Runs (06-12-2026): `pnpm test:clean` twice from an empty database, both passing (shared 394, API unit 39, web 361, mobile 74, integration 220). E2E 38/38 twice against a seeded local stack.

## Commands

```bash
pnpm install
docker compose up --build          # whole stack: web :8080 (API behind /api)
pnpm dev                           # local dev; API on :3000
pnpm check                         # format, lint, typecheck, unit tests
pnpm test:integration              # needs DATABASE_URL (apps/api/.env, copy from .env.example)
pnpm test:e2e                      # needs the stack running
pnpm test:clean                    # drop/migrate/seed erp_test, then everything
pnpm --filter @erp/api db:migrate  # create a migration after schema changes
pnpm --filter @erp/web theme       # regenerate theme CSS after editing tokens.ts (build shared first)
pnpm --filter @erp/shared permissions:doc   # after changing default role permissions
E2E_SCREENSHOT_DIR=docs/screenshots pnpm test:e2e   # also save key screens for the PR
```

Local E2E without Docker: build the API, run `node dist/main.js` with the Compose environment against a seeded database, `VITE_DEMO_MODE=true vite build && vite preview --port 8080`, then `PW_CHROMIUM_PATH=... pnpm test:e2e`.

## Gotchas

**Building a new feature (API)**

- Every route is signed-in-only (global `AuthGuard`); public routes need `@Public()`. Every non-public route needs `@RequirePermission(module, action)` or `@NoPermissionRequired()`, else 403; add it to `EXPECTED_ROUTE_PERMISSIONS` in `permissions-matrix.int.test.ts` (the matrix test fills `:id`, `:blockId` and `:key` with dummies; allowed roles must not get 500). `BrandingController` is the only public controller besides auth and health.
- Project-owned data: `ProjectAccessService.projectWhere/recordWhere` for lists, `assertVisible`/`canSee` for single records (404, never 403).
- Every change worth auditing calls `AuditService.record({...}, tx)` inside the same transaction. New event keys go in `AUDIT_EVENTS` (`packages/shared/src/audit/audit.ts`), pattern `area.event` with a letters-only area (`costcode.created`); keys never change once used.
- Document numbers: `NumberingService.next(tx, key, { date, projectId })` inside the save transaction. New document type: `DOCUMENT_TYPES` plus a migration row in `number_series`.
- Approvals: `ApprovalRulesService` (route for amount and date, `assertMayApprove`); store the version id used at submit. New subject: `APPROVAL_SUBJECTS` plus a migration.
- Parties for later phases: reference `parties` with RESTRICT, add the table to the repoint step in `PartiesService.merge`, pick only active, not merged parties (`PartiesService.options`). Bank numbers only through `BankAccountsService` (never return or log them). `POST /api/parties/import` accepts 2 MB; other routes 400 kb.
- Phase 5 for later phases: records reference `projects`, `project_blocks` and `cost_codes` with ON DELETE RESTRICT (the delete endpoints turn P2003 into a clear 409). Book only to cost codes whose `usable` is true in that project's list (`GET /api/cost-codes?projectId=`). Project status changes need `projects:approve`.
- Edits that may collide send the `updatedAt` they read (`expectedUpdatedAt`) and get 409 when stale (projects do this).
- Money crosses the API as paise strings (`toPaiseString`/`fromPaiseString`). Every non-GET request needs `x-erp-client: web|mobile`. Every `/api` answer is `no-store`. JSON body limit 400 kb.
- Changing default role permissions: edit `default-roles.ts`, regenerate the doc, and add a NEW migration (the Phase 3 one inserted defaults once). New module: `MODULES` in `packages/shared/src/access/modules.ts`.
- Seeds add FAKE data only, run once each by name; to change demo data add a new seed. Seeding needs `DEMO_USER_PASSWORD` and `DEMO_TOTP_SECRET`; the API needs `AUTH_ENCRYPTION_KEY` (demo values in `.env.example`).
- Nest needs runtime imports of injected classes (`consistent-type-imports` is off in the API). API tests use Vitest with `unplugin-swc`. The Prisma client is generated into `apps/api/src/generated` (git-ignored); `build`, `typecheck` and `dev` generate it.

**API tests**

- `createTestApp(overrides, { clock })` with `FakeClock`. Test users use a `zz.` username prefix and are deleted after each test; test projects use a `ZZ…` code prefix. `PASSWORD_HASH_COST` is 12 in tests.
- `SessionPolicy` caches timeouts for 30 s; tests that change them call `ensureFresh(true)`.
- Routes a half-signed-in session may use need `@AllowDuringMfa()`; routes a must-change-password user may use need `@AllowWhilePasswordChangeRequired()`.
- `pnpm test:clean` only touches a database ending in `_test`.

**Web**

- Tests: `renderApp(path)` and `signIn(access)` (`{ all: true }`, `{ departments: [...] }` or `roleAccess('hr')`) from `src/test/render-app.tsx`. Fakes per area (`FakeAuth`, `FakeUsers`, `FakeRoles`, settings, audit, project master) are reset in `test-setup.ts`. Projects in tests come from `demoProjectsSource`; the app uses `/api/access/projects`. In `FakeAuth`, usernames with `mfa-on`/`mfa-setup` pick the two-factor case; `FAKE_TOTP` is the accepted code.
- Demo mode: `vite.config.ts` defaults it on for dev and tests, off for any build; switch in tests with `vi.stubEnv('VITE_DEMO_MODE', 'false')`.
- Don't throw `notFound()` from a child route's `beforeLoad`; render `<NotFoundPage />`. Radix dropdowns hide the rest of the page while open (press Escape in tests). cmdk lists must not contain separators. Sort money with a bigint comparator. Lazy-load pages with real screens (main bundle ~230 kB gzipped).
- Project ids in URLs are database UUIDs; E2E looks them up by code through the API.

**E2E and Docker**

- In Docker the API is only reachable through nginx at http://localhost:8080/api. demo.admin's two-factor codes come from `DEMO_TOTP_SECRET` (each works once; `two-factor.spec.ts` runs serially). Password-sign-in E2E uses demo.hr. Password sign-ins can take seconds under load (allow 15 s). Playwright axe scans wait for toasts to finish fading. Locally Playwright can use an installed Chromium via `PW_CHROMIUM_PATH`.
- `.dockerignore` keeps `.claude`, `.vscode`, `apps/mobile`, `docs`, `e2e` out of images. `.gitattributes` forces LF (Windows checkouts broke Prettier).

**Mobile**

- Add Expo packages with `pnpm exec expo install <pkg>` from `apps/mobile` (slow on Windows). Jest: Testing Library v14 `fireEvent` returns a promise, always `await` it; `jest.setup.ts` unmounts before resetting stores; sign-in tests use `createFakeAuth()` and a memory secure store. `Tabs` come from `expo-router/js-tabs`. Point a build at an API with `EXPO_PUBLIC_API_URL`. To view screens without a phone: `EXPO_PUBLIC_DEMO_MODE=true pnpm --filter @erp/mobile exec expo export --platform web --output-dir dist-web` and serve it.

## Decisions log (one line per phase; details in ASSUMPTIONS.md)

- 06-12-2026 Phase 6: Tally-style groups (A86); one party, two roles, two names (A87); hard and soft duplicates (A88); TDS categories a setting (A90); encrypted bank accounts, reveal audited (A91); merge is final (A92); import all or nothing (A94). Q8 part 2: only the Director changes project status (owner chose the narrow reading of "only the director can change anything").

- 01-12-2026 Phase 5: data model A1 to A7 confirmed (Q1). Codes fixed once created (A79); status changes need approve (A80); dotted cost codes, four levels (A81); blocks optional (A82); delete only planned (A83). Notes for completed phases compressed into this file at the owner's request.
- 30-11-2026 Phase 4: audit log append-only by trigger (A69); demo approval limits (A77, Q6); numbering defaults (A75, Q7); timeouts as settings (A72).
- 30-11-2026 Phase 3: default matrix from the brief's principles (A57, Q5); one role per user (A58); nobody widens their own role (A63). From here each phase is built whole.
- 30-11-2026 Phase 2d: two-factor setup only on the web (A54); phone reopens offline from the saved profile (A55).
- 28-11-2026 Phase 2c: admin-only user management (A49); admin password for access-granting actions (A52).
- 27-11-2026 Phase 2b: demo one-click sign-in skips two-factor (A41); wrong codes share the password lockout (A43); password change before two-factor setup (A47).
- 26-11-2026 Phases 0 to 2a: server-side sessions (A32), scrypt (A33), lockout and generic messages (A34); system font on mobile (A25); demo mode build flag (A19); GitHub Actions is the gate plus a full local run before each PR (Q4).

## Phase list

A. Foundation: 0 Repo and tooling · 1a Design system and web shell · 1b Mobile shell · 2a Auth core · 2b Two-factor · 2c User admin · 2d Phone sign-in · 3 Roles and permissions · 4 Audit log and settings · 5 Project master and cost codes · 6 Party master (milestone)
B. Planning: 7 Intake and documents · 8 Estimates and budget · 9 Schedule and completion tracking
C. Purchase: 10 Indent · 11 RFQ and quotes · 12 Purchase order (milestone)
D. Stores and hire: 13 Goods receipt and stock ledger · 14 Issues and transfers · 15 Hired items
E. Accounts: 16 Bills and payments · 17 Journals · 18 Invoice scan · 19 TDS · 20 GST · 21 Site funds · 22 Tally integration (milestone)
F. HR and labour: 23 Employees, attendance, leave · 24 Payroll and statutory · 25 Labour contractors · 26 Exits (milestone)
G. Site and mobile: 27 Site (web) · 28 Mobile sync engine and attendance · 29 Mobile site tools (milestone)
H. Remaining: 30 Sales · 31 Quality, Safety, Legal
I. Closure: 32 Project closure · 33 Dashboards and reports · 34 Hardening (milestone)
