# Progress (handoff file)

A fresh session should be able to resume from this file alone.

## Status

- **Current phase:** 4 (Audit log and settings), built as one whole phase, waiting for its pull request to be reviewed and merged. Phase 3 is merged (PR #8).
- From Phase 3 on, each phase is built whole (no sub-phases), on its own branch with one PR.
- **Next:** Phase 5 (Project master and cost codes). Do not start it without approval. Q1 should be answered before Phase 5.

## Done

### Phase 4: Audit log and settings (30-11-2026)

- Shared (`packages/shared/src/audit`, `src/settings`, `src/csv.ts`): audit actions, areas and the `AUDIT_EVENTS` catalogue; company profile rules (Indian states, GSTIN check character, PAN/TAN/CIN/PIN); branding logo checks (magic bytes, SVG denylist); 17 numbering series with `{FY}`, `{FYS}`, `{PROJECT}`, `{SEQ:n}` tokens and the 16-character GST limit; the approval rules engine (`approvalRoute`, `approvalState`, `approvalRefusal`, `versionOn`) with 8 subjects and demo default limits (A77, Q6); session timeout limits.
- API: append-only `audit_events` (trigger refuses UPDATE/DELETE/TRUNCATE; `seq` gives order) written in the same transaction as every user, role and settings change, plus sign-in events; actor and device from a request context (AsyncLocalStorage). `/api/admin/audit` (filters, cursor paging), `/export` (CSV with BOM and formula-injection guard, itself recorded), `/:id`. Settings: `/api/admin/settings/company|branding|security`, `/api/admin/settings/numbering` (`PATCH :key`), `/api/admin/settings/approvals` (check, add, edit and delete future versions). Public `/api/branding` and `/api/branding/logo` (sandboxed, nosniff). Session timeouts from settings override the env defaults (`SessionPolicy`, applied to open sessions). `NumberingService.next(tx, key, {date, projectId})` and `ApprovalRulesService` are exported for later phases.
- Web (built by a Sonnet sub-agent to a spec, checked here): Company settings (`/admin/settings`: profile, branding, numbering, approval limits with "try an amount", sign-in timeouts) and Audit log (`/admin/audit`: filters, detail, CSV export). Sign-in page and shell use the branding.
- Mobile: company and product name from `/api/branding`.
- Seeds: `0005-demo-company` (fake profile, no tax numbers). The migration inserts the default numbering series and approval limits.
- Fresh-eyes review (Sonnet): no high-severity issue. Fixed: absolute timeout applied to open sessions; removing Approve from a role named in limits is refused; numbering exhaustion gives a clear 409; first-save race; stale policy reload; more SVG tricks; bad cursor gives 400; approval start date cannot leave days uncovered. Documented: the database owner could drop the append-only trigger (separate app account in Phase 34); sign-in events are written just after the change (A69); back-dated documents (A76).
- Runs: clean-database full run (`pnpm test:clean`) passed: 253 shared, 39 API unit, 73 mobile, 234 web, 163 API integration. E2E (31) passed twice against a local stack.

### Phase 3: Roles and permissions (30-11-2026)

- Shared (`packages/shared/src/access`): 32 modules under the 13 departments, the six actions, `Grants` helpers, guard-rail rules (`roleRuleProblems`), 9 built-in roles with a default matrix (A57: built from the brief's principles; the detailed Phase 3 matrix was not available). `docs/PERMISSIONS.md` is generated from it and a test fails if it drifts.
- API: `roles`, `role_permissions`, minimal `projects` and `project_assignments` tables (migration inserts the built-in roles; `users.role_key` is now a foreign key). Role + permissions loaded with the session on every request; global `PermissionGuard` with `@RequirePermission(module, action)` / `@NoPermissionRequired()`, failing closed. `ProjectAccessService` (filters for later phases, 404 for unassigned projects). Endpoints: `/api/access/projects`, `/api/admin/roles` (CRUD), `/api/admin/users/:id/projects`, `/api/admin/users/role-options`; `/auth/me` carries `roleName` and `access`. Two-factor requirement now comes from the role (`requires_mfa`).
- Permission matrix test (`permissions-matrix.int.test.ts`): every built-in role x every module x every action through probe routes (1,728 direct calls), signed-out calls, every real route called by every role, a hand-written table of what each real route needs, and the database matching the defaults. `access.int.test.ts`: project assignment, roles admin, guard rails, changes applying on the next request.
- Web: sidebar and first page from the role; project switcher from the API (only assigned projects); Roles screen (`/admin/roles`) with the permission matrix editor, live guard rails, sensitive warning, add (copy from) and delete; Users screen with role options from the API and a Projects dialog; `Session.can()` hides buttons. The Roles screen and Projects dialog were built by a Sonnet sub-agent to a spec and checked here.
- Mobile: More screen departments and the site picker from the user's access and assignments (API with the token; demo session uses demo projects).
- Seeds: `0004-demo-projects` (six fake projects, assignments per demo user).
- Fresh-eyes review (Sonnet): no high-severity issue; 8 medium/low items fixed: a user desk (users:edit without roles:edit) could reset an Admin's password and two-factor and take the account over (now needs the roles permission for access-managing accounts and roles); role edits decided on a stale read (now re-checked under the row lock); a roles editor could widen their own role (now a second admin must); user role changes on a stale read (row lock); deleted role mid-request gave 500; loose user id check; a user's project list showed projects the asker cannot see; project ids checked before the password.
- Runs: clean-database full run (`pnpm test:clean`) passed: 223 shared, 39 API unit, 72 mobile, 185 web, 134 API integration. E2E (29) passed twice against a local stack (API + `vite preview`, not Docker Compose here).

### Phase 2d: Phone sign-in (30-11-2026)

- Mobile: real password sign-in against the API (Bearer token), two-factor code or recovery code, temporary-password change with the shared live checklist, setup-on-the-web screen for roles that must set up two-factor (A54), step order matching the web, sign-out that wipes the phone first.
- Secure storage (expo-secure-store, this device only) for the token and last profile; launch checks the session with the server; no signal opens from the saved profile marked unverified and rechecks when back online, signing out leavers (A55).
- API client with the mobile client header, timeouts and a clear no-signal message; demo one-click sign-in unchanged.
- Tests: mobile Jest sign-in suite against a fake server; e2e `mobile-sign-in.spec.ts` checks the phone contract against the real stack (token in the body, no cookie, sign-out ends the token, setup step enforced). The API needed no changes (mobile Bearer sessions and timeouts exist since 2a).
- Checked by hand: the phone's browser export, served with a proxy to the Compose stack, signed in as demo.hr (Today), demo.director (setup-on-web step), demo.newstarter (choose password) and demo.admin (code step), and signed out.
- Fresh-eyes review fix: a phone opened from the saved profile while it had Wi-Fi but the server was down never checked again (the connection did not change), so a leaver could stay signed in; it now rechecks every minute while unverified.
- Not tried on a physical phone yet (Keychain/Keystore behaviour is covered by expo-secure-store, not by our tests).

### Phase 2c: User administration (28-11-2026)

- API `/api/admin/users`: list, create (temporary password shown once), edit, deactivate leavers (sessions end in the same transaction), reactivate (new temporary password), reset password, reset two-factor, unlock. Admin role only (provisional `RolesGuard`). Guard rails: nothing on yourself that locks you out; last active Admin protected under a row lock; admin password asked again for every access-granting action.
- Web: Users screen (`/admin/users`) with search, filters, badges (locked, must change password), row actions and one-time temporary-password dialog; link from the Admin department page. Built by a Sonnet sub-agent to a spec and reviewed here.
- Fresh-eyes review (Sonnet): 7 items, fixed: zero-admin race (two admins demoting/deactivating each other), no-store only on /auth, no password re-check on create/role change/reactivate, a confirmed password could cost a try, resets not atomic with ending sessions, reset password offered for deactivated users.

### Phase 2b: Two-factor sign-in (27-11-2026)

- API: session stages (FULL / MFA_VERIFY / MFA_SETUP), half-signed-in sessions limited to the two-factor routes for 10 minutes, `MfaService` (setup, enable with 10 recovery codes, verify with app or recovery code, new codes, switch off for optional roles), TOTP per RFC 6238 with one-time use, encrypted secrets (AUTH_ENCRYPTION_KEY, demo key refused in production), wrong codes share the password lockout, every move to full sign-in opens a new session.
- Web: code step, setup with QR code and key, recovery codes with copy/download and a "saved" confirmation, Account security page; `pendingStep()` orders two-factor before a forced password change.
- Seeds: demo.admin has two-factor on with `DEMO_TOTP_SECRET`; demo.director and demo.finance show the setup step; one-click demo sign-in skips two-factor (A41).
- Fresh-eyes security review: no direct bypass; 11 items, all fixed: password at sign-in reset the lockout while a code was due (unlimited guessing); setup secret reusable across sessions (planted secret); stolen session could enrol its own phone (password now required to enable from a signed-in session, disable, or make new codes); old full sessions of required roles skipped setup; temporary-password holder could enrol first (password change now comes before setup); setup race; GCM tag length, key separation (HKDF), demo-key byte comparison, no-store on auth answers, input length limits. Fixing #1 exposed a stuck-account case; now a lock always starts when tries run out.
- Docker build: `.dockerignore` keeps `.claude`, `.vscode`, `apps/mobile`, `docs`, `e2e` out of the image (the `.claude` folder broke Docker Desktop's build).

### Phase 2a: Authentication core (26-11-2026)

- API: `users` and `sessions` tables (+ CHECK constraints), scrypt hashing with upgrade-on-login, server-side sessions (token hash only), web cookie / mobile Bearer, idle and absolute timeouts (web 30 min / 12 h, mobile 7 d / 30 d), lockout (5 then 15 min), generic failure message with dummy hash, leaver deactivation ends sessions, password change ends other sessions, must-change-password gate, `GET /auth/sessions`, demo-only sign-in (refused in production), global guard with `@Public()`, CSRF client header.
- Shared: password policy (NIST style) with messages, provisional role keys (`MFA_REQUIRED_ROLES`), demo accounts, auth API schemas and error codes.
- Web: real sign-in (password + demo accounts), change-password page with live checklist, forced change for new starters, session timeout warning, any 401 returns to sign-in, server-unreachable page, sign-out.
- Seeds: one demo user per role, a new starter and a leaver (password from `DEMO_USER_PASSWORD`).
- Fresh-eyes security review: no authentication bypass found; 11 items, 10 fixed: parallel guesses could get past the lockout (now each try is reserved atomically before the password check); no per-address throttling (added, failures only) or hashing cap (added); change-password could be used to guess the password (now counts towards lockout and ends all sessions at the limit); web blank screen when the session vanished (now returns to sign-in); countdown could run up to a minute past the server's deadline (now counts down a minute early); a sign-in racing a password change could keep a session, and the changing session kept its token (now every session ends and a new one opens; older sessions refused); demo sign-in on a non-production deployment (startup warning, Compose comment, API no longer on its own port); signing in over a session left it open (now ended); email sign-in promised but missing (now supported). Not fixed, recorded in NOT_COVERED: slightly faster answers for accounts hashed at an older cost.

### Phase 1b: Mobile shell (26-11-2026)

- Expo Router app (`apps/mobile/src/app`): login (inline validation with the shared schema, demo sign-in), tabs Today (current site picker, site-action tiles marked with their phase), Capture (camera-first placeholder), Sync (status, waiting count, last synced, Sync now with reasons), More (user, office departments, sign out).
- Offline banner from NetInfo and a sync status pill on every screen; theme from the shared tokens; 48dp/56dp touch targets.
- Demo fixtures moved to `@erp/shared/demo` (used by web and mobile).
- Jest set up for mobile (jest-expo, Testing Library v14, `renderRouter`), 51 tests; mobile tests now run in `pnpm test` and CI.
- Fresh-eyes review: no blocking bugs; 9 smaller items, 8 fixed: Sync screen contradicted itself after a failed sync and could show an enabled button that did nothing (now always explains, busy while syncing); screen-reader announcements now work on iOS too (`useAnnounce`); deep links opened while signed out return there after sign-in (`?next=`, allow-listed); keyboard Next moves to the password; sign-out clears every per-user store with one navigation; one shared NetInfo listener (no "Checking…" flash on new tabs); stronger demo-mode tests; required fields announced. **Not fixed (minor):** Today's date only refreshes when the screen re-renders, so an app left open overnight can show yesterday until touched.

### Phase 1a: Design system and web shell (26-11-2026)

- Design tokens in `packages/shared/src/theme` (one file), generated to `apps/web/src/styles/theme.generated.css`; WCAG contrast tested for every pair in light and dark (contrast test caught too-faint field borders, fixed).
- Shared: department registry (13 departments, groups, Sales development-only, Admin not project-scoped), `?project=` scope parsing with reserved ids, provisional `ProjectSummary`, login form schema, branding placeholders.
- Web: shadcn-style components on Radix, `<Money>`/`<IndianDate>`, Empty/Error/Loading states, DataTable (search, filters, sort, pagination, column chooser, all states), TanStack Router shell (sidebar with collapse and tablet drawer, top bar, Ctrl+K project switcher, account menu, skip link), login page with inline validation and demo sign-in, department page template, design-system reference page (demo only, lazy-loaded), not-found page.
- Demo mode is off for every build unless asked for; only Docker Compose turns it on (`docker/web.Dockerfile` defaults to off).
- Accessibility: per-page tab titles, focus moves to the new page heading after navigation, axe scans (jsdom and real browser).
- Fresh-eyes review found 9 items, all fixed: Dockerfile and custom `--mode` builds defaulted demo mode on; fake projects shown with demo mode off; table showed an empty page after data shrank; search ignored displayed text (dates, labels); router JSON-parsed `?project=` (`1e3` became 1000) — now raw strings via `search-params.ts`; no page titles or focus on navigation; no storage-failure test; cmdk view values could collide with project ids.
- Repo: `.gitattributes` forces LF (Windows checkouts broke Prettier).

### Phase 0: Repo and tooling (26-11-2026)

- pnpm + Turborepo monorepo: `apps/api`, `apps/web`, `apps/mobile`, `packages/shared`, `packages/config`.
- Shared ESLint (flat config), Prettier and TypeScript settings.
- API: NestJS 12, Prisma 7 (adapter-pg), first migration (`seed_runs`), idempotent seed framework, Zod-validated env, helmet, CORS, `/api/health` and `/api/health/ready`, Swagger at `/api/docs`.
- Shared library: `Paise` money type with exact parsing, rounding modes, percentage, allocation and ₹ lakh/crore formatting; India dates and financial year; shared health schema.
- Web: Vite + React + Tailwind status page (loading, error with retry, degraded and success states).
- Mobile: Expo SDK 58 placeholder that type-checks and bundles.
- Docker Compose (db, api, web via nginx), GitHub Actions CI (checks, integration with Postgres, Compose + Playwright E2E, gitleaks).
- Docs skeleton and assumptions A1 to A14.
- Fresh-eyes review found 14 items; fixed: formatINR sign/rounding for negative whole-rupee output, `pnpm up` clash (now `pnpm stack:up`), E2E exact-text matching, `erp_test` created by compose, health check timeout (never hangs), seed advisory lock for concurrent starts, nginx re-resolving the API, restart policies, years before 1900 rejected, turbo caching of the generated Prisma client, APP_VERSION in compose. Kept the Expo `AGENTS.md` (useful notes for future sessions).
- Tests: 85 shared unit, 4 API unit, 5 web, 13 API integration, 3 E2E. Changed areas run twice, full suite once from a clean database, E2E twice against the Compose stack: all passed.

## Commands

Phase 1 adds:

```bash
pnpm --filter @erp/web theme       # regenerate theme CSS after editing tokens.ts (build shared first)
E2E_SCREENSHOT_DIR=docs/screenshots pnpm test:e2e   # also save the key screens for the PR
```

```bash
pnpm install
docker compose up --build          # whole stack: web :8080, api :3000
pnpm check                         # format, lint, typecheck, unit tests
pnpm test:integration              # needs DATABASE_URL (apps/api/.env)
pnpm test:e2e                      # needs the stack running
pnpm test:clean                    # drop/migrate/seed erp_test, then everything
pnpm --filter @erp/api db:migrate  # create a migration after schema changes
```

## Gotchas

- Every change worth auditing calls `AuditService.record({...}, tx)` INSIDE the same transaction, so a rollback leaves no event. Add new event keys to `AUDIT_EVENTS` in `packages/shared/src/audit/audit.ts` (keys never change once used). Secret-looking fields are scrubbed, but don't pass them anyway.
- Document numbers: call `NumberingService.next(tx, key, { date, projectId })` inside the document's save transaction; never number outside it. New document type: add it to `DOCUMENT_TYPES` and a migration row in `number_series`.
- Approvals: use `ApprovalRulesService` (route for an amount and date, `assertMayApprove`, which also checks the role's approve grant). Store the version id used at submit. New subject: `APPROVAL_SUBJECTS` plus a migration.
- `SessionPolicy` caches timeouts for 30 s; tests that change them call `ensureFresh(true)` when restoring.
- `BrandingController` is the one public controller allowed by the permission matrix test (exactly its two routes).
- JSON body limit is 400 kb (logo uploads as data URLs).
- Every non-public route needs `@RequirePermission(module, action)` or `@NoPermissionRequired()` (self-service routes); a route with neither answers 403, and `permissions-matrix.int.test.ts` fails. Add each new guarded route to `EXPECTED_ROUTE_PERMISSIONS` in that test. Project-owned queries use `ProjectAccessService.projectWhere/recordWhere`; single records `assertVisible` (404, never 403). Every `/api` answer is `Cache-Control: no-store`.
- Changing default role permissions: edit `packages/shared/src/access/default-roles.ts`, run `pnpm --filter @erp/shared permissions:doc`, and add a NEW migration for existing databases (the Phase 3 migration inserted the defaults once).
- New module: add it to `MODULES` in `packages/shared/src/access/modules.ts` (the matrix test and doc pick it up).
- Web tests: `signIn(access)` takes `{ all: true }`, `{ departments: [...] }` or `roleAccess('hr')` (real defaults). Projects in tests come from `demoProjectsSource` (set in test-setup); the app uses `httpProjectsSource` (`/api/access/projects`). Roles screen tests use `FakeRoles`.
- Project ids in URLs are database UUIDs now (not codes); E2E looks them up by code through the API.
- Local E2E without Docker: build the API, run `node dist/main.js` with the Compose environment against a seeded database, `VITE_DEMO_MODE=true vite build && vite preview --port 8080`, then `PW_CHROMIUM_PATH=... pnpm test:e2e`.
- Web tests for the Users screen use `FakeUsers` (`src/test/fake-users.ts`), reset in `test-setup.ts`.

- New required setting `AUTH_ENCRYPTION_KEY` (32 bytes, base64); the demo value is in `.env.example`, Compose and CI. Seeds also need `DEMO_TOTP_SECRET`.
- Routes a half-signed-in session may use need `@AllowDuringMfa()`.
- E2E: demo.admin codes come from `DEMO_TOTP_SECRET`; each code works once, so `two-factor.spec.ts` runs serially and waits for a fresh 30-second step if needed. Password-sign-in E2E uses demo.hr (no two-factor).
- Web tests: in `FakeAuth`, usernames containing `mfa-on` / `mfa-setup` pick the two-factor case; `FAKE_TOTP` is the accepted code.

- Every API route is signed-in-only by default (global `AuthGuard`). Mark public routes with `@Public()`; routes a must-change-password user may use with `@AllowWhilePasswordChangeRequired()`.
- In Docker the API is only reachable through nginx at http://localhost:8080/api (no port 3000 on the host). For local API work use `pnpm dev` (API on :3000).
- Every non-GET request needs `x-erp-client: web|mobile` or the API answers 403 `CLIENT_HEADER_MISSING`. The web `apiFetch` adds it.
- API integration tests: `createTestApp(overrides, { clock })` with `FakeClock` to move time; `PASSWORD_HASH_COST` is 12 in tests (production enforces at least 17). Test users use the `zz.` username prefix and are deleted after each test.
- Web unit tests run against `FakeAuth` (`src/test/fake-auth.ts`); `signIn(access, name, extra)` starts a test signed in. `resetApiActivity()` runs before each test (module state).
- E2E password sign-ins can take a few seconds under parallel load (production-cost scrypt in Docker); `auth.spec.ts` allows 15 s for those steps only.
- Seeding needs `DEMO_USER_PASSWORD` (Compose and CI set it; locally it is in `apps/api/.env`).

- Mobile sign-in tests use `createFakeAuth()` (`src/test/fake-auth.ts`) and a memory secure store; `jest.setup.ts` resets both. Point a build at an API with `EXPO_PUBLIC_API_URL`.
- Mobile: add Expo packages with `pnpm exec expo install <pkg>` (picks SDK-matching versions), run from `apps/mobile`. It is slow on Windows (minutes).
- Mobile Jest: Testing Library v14 `fireEvent` returns a promise; always `await` it (and `await act(async () => ...)`), or updates leak into the next test. `jest.setup.ts` unmounts before resetting the shared stores.
- Mobile Jest `transformIgnorePatterns` is the Expo pnpm pattern plus `standard-navigation` (an ESM-only dependency of expo-router).
- `Tabs` from `expo-router` is deprecated in SDK 58; import it from `expo-router/js-tabs`. `Stack`, `Link`, `Redirect` still come from `expo-router`.
- To look at the mobile screens without a phone: `EXPO_PUBLIC_DEMO_MODE=true pnpm --filter @erp/mobile exec expo export --platform web --output-dir dist-web`, serve that folder, and open it at phone size. A production export has demo mode off.

- Demo mode is decided at build time. `vite.config.ts` defaults it on for the dev server and tests, off for any `vite build`; Compose passes `VITE_DEMO_MODE=true` (the Dockerfile default is false). In tests, switch it with `vi.stubEnv('VITE_DEMO_MODE', 'false')`.
- Don't throw `notFound()` from a child route's `beforeLoad`: TanStack Router then renders it in place of the shell. Render `<NotFoundPage />` from the page instead (see DepartmentPage).
- TanStack Table defaults numeric columns to descending on the first click; the DataTable sets `sortDescFirst: false`. Sort money with a bigint comparator, never by converting to number.
- cmdk lists must not contain separators (ARIA listbox rules; axe fails). Separate groups with a border.
- Radix dropdowns make the rest of the page `aria-hidden` while open; close them (Escape) in tests before querying the page.
- Playwright axe scans wait for sonner toasts to finish fading in, otherwise contrast is measured mid-fade.
- Web unit tests render the real router with `renderApp(path)` and `signIn(access)` from `apps/web/src/test/render-app.tsx`.
- The main web bundle is ~230 kB gzipped (Vite warns about >500 kB minified). Lazy-load department pages as they gain real screens.
- On Windows, check out with LF endings (`.gitattributes` enforces it). Locally, Playwright can use an installed Chrome via `PW_CHROMIUM_PATH` instead of downloading one.
- The Prisma client is generated into `apps/api/src/generated` (git-ignored). `build`, `typecheck` and `dev` run `prisma generate` first.
- API tests use Vitest with `unplugin-swc` so Nest decorator metadata works. Plain esbuild would break DI.
- ESLint's `consistent-type-imports` is off in the API, because Nest needs runtime imports of injected classes.
- `pnpm test:clean` only touches a database whose name ends in `_test` (Compose creates `erp_test` on first start; otherwise `createdb erp_test`).
- Seeding takes a Postgres advisory lock, so several API containers can start at once.
- Locally, Playwright can reuse an installed Chromium with `PW_CHROMIUM_PATH=/path/to/chrome`.
- Money crosses the API as paise strings. Use `toPaiseString` and `fromPaiseString`.

## Decisions log

- 30-11-2026: Phase 4 built whole. Audit log append-only by trigger (A69); demo approval limits pending the company (A77, Q6); numbering defaults pending current formats (A75, Q7); timeouts as settings overriding env defaults (A72).
- 30-11-2026: Phase 3 built whole (owner's rule from now on). Default matrix built from the brief's principles (A57, Q5); one role per user (A58); minimal projects table now (A66); nobody widens their own role (A63).
- 30-11-2026: Phase 2d: two-factor setup only on the web (A54); phone opens offline from the saved profile, rechecked online (A55).
- 28-11-2026: Phase 2c split into 2c (user admin) and 2d (phone sign-in). Admin-only user management (A49); admin password for access-granting actions (A52).
- 28-11-2026: 2b review fixes: password change before two-factor setup (A47); password re-check for two-factor changes (A48). The user asked for lesser tasks (docs, test runs, routine reviews) to go to Sonnet sub-agents.
- 27-11-2026: Phase 2b on top of unmerged 2a. Demo one-click sign-in skips two-factor (A41); wrong codes share the password lockout (A43).
- 26-11-2026: Phase 2 split into 2a/2b/2c. Server-side sessions (A32), scrypt (A33), lockout and generic messages (A34). Q1 to be answered by the owner before Phase 5; Q2 deferred to the end.
- 26-11-2026: Phase 1b built on top of the unmerged 1a branch. System font on mobile (A25), single current site on the phone (A26).
- 26-11-2026: Phase 1 split into 1a (web) and 1b (mobile). TanStack Table v8 over v9 (A15). Demo mode build flag (A19). Q4 assumed: GitHub Actions is the gate, plus a full local run before each PR.

- 26-11-2026: data-model questions unanswered; proceeding on assumptions A1 to A7 (see ASSUMPTIONS.md, Q1).

## Phase list

A. Foundation: 0 Repo and tooling · 1a Design system and web shell · 1b Mobile shell · 2a Auth core · 2b Two-factor · 2c User admin and phone sign-in · 3 Roles and permissions · 4 Audit log and settings · 5 Project master and cost codes · 6 Party master (milestone)
B. Planning: 7 Intake and documents · 8 Estimates and budget · 9 Schedule and completion tracking
C. Purchase: 10 Indent · 11 RFQ and quotes · 12 Purchase order (milestone)
D. Stores and hire: 13 Goods receipt and stock ledger · 14 Issues and transfers · 15 Hired items
E. Accounts: 16 Bills and payments · 17 Journals · 18 Invoice scan · 19 TDS · 20 GST · 21 Site funds · 22 Tally integration (milestone)
F. HR and labour: 23 Employees, attendance, leave · 24 Payroll and statutory · 25 Labour contractors · 26 Exits (milestone)
G. Site and mobile: 27 Site (web) · 28 Mobile sync engine and attendance · 29 Mobile site tools (milestone)
H. Remaining: 30 Sales · 31 Quality, Safety, Legal
I. Closure: 32 Project closure · 33 Dashboards and reports · 34 Hardening (milestone)
