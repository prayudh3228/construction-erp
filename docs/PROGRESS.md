# Progress (handoff file)

A fresh session resumes from this file. Read it, then only the files the next phase touches. `docs/ARCHITECTURE.md` explains how the system fits together; `docs/DATA_MODEL.md` lists the tables. The per-phase user guides (`docs/guides/`) are for the company's users, not needed to resume.

## Status

- **Current phase:** 12 (purchase order), building in its own thread. Phases 0 to 11 are merged; a small Q13 follow-up (Director awards non-lowest lines) is in its own PR. `v0.1` released 07-12-2026 (tags are made by the owner on GitHub; cloud sessions cannot push tags).
- **Next:** Phases 11 and 12 merge; Phases 13 to 34 then run in one thread, only once the owner approves its start.
- Rules: one phase at a time, built whole (no sub-phases), own branch, one PR, stop for approval. Lesser tasks (screens to a spec, docs, routine reviews) go to Sonnet sub-agents. Keep this file short: one short section per finished phase.
- Open questions for the company: Q5 permission table, Q6 approval limits, Q7 document number formats, Q8 part 1 cost-code list, Q9 approval of new parties and a sample party list, Q10 default folders and BOQ approval, the stores' real material list (Q12 part 3, later), the real vendor list (Q13 part 4, after everything is confirmed). Answered: Q1 (A1 to A7), Q8 part 2 (only the Director changes project status), Q10 part 1 (no tender tracking needed, 07-12-2026), Q11 (simple task list, default delay reasons and alert windows, baselines proposed by a senior planner or project manager and approved by the Director, 08-12-2026), Q12 (over budget goes to the Director; Senior planner and Project manager approve indents; demo material list until the stores share theirs, 08-12-2026), Q13 (GST in landed cost by project type confirmed; 3 quotes or an explanation confirmed; an award not to the lowest needs the Director, 10-12-2026).

## What exists (Phases 0 to 11)

- **Repo (0):** pnpm + Turborepo; `apps/api` (NestJS 12, Prisma 7, Postgres 16), `apps/web` (React 19, Vite, Tailwind, TanStack Router/Query/Table), `apps/mobile` (Expo SDK 58), `packages/shared` (types, Zod schemas, money in paise, India dates), `packages/config`. Docker Compose (db, api, web via nginx), GitHub Actions CI (checks, integration, Compose + Playwright E2E, gitleaks).
- **Design and shells (1a, 1b):** one token file with contrast tests; web shell with department sidebar, project switcher (`?project=` = all, `company` or a project id), DataTable and Empty/Error/Loading states; mobile tabs Today, Capture, Sync, More with offline banner. Demo mode is a build flag (on for dev, tests and Compose only).
- **Sign-in (2a to 2d):** server-side sessions (web cookie, phone Bearer), scrypt, lockout, idle and absolute timeouts, forced password change, two-factor (TOTP, recovery codes) required by role, leaver deactivation ends sessions, user administration, phone sign-in with secure storage and offline reopen.
- **Access (3):** 32 modules under 13 departments, six actions, 9 built-in roles (defaults in `packages/shared/src/access/default-roles.ts`, doc `docs/PERMISSIONS.md` generated), roles editor with guard rails, project assignment (`ProjectAccessService`: unassigned projects are 404), permission matrix test over every role, module, action and real route.
- **Audit and settings (4):** append-only `audit_events` written in the same transaction as each change; company profile (GSTIN checks), branding, session timeouts, numbering series (`NumberingService.next` inside the document's transaction), approval-limit rules engine (`ApprovalRulesService`, dated versions, demo limits).
- **Project master and cost codes (5):** `/api/projects` (CRUD, `POST :id/status` needs approve, blocks, CSV export), `/api/cost-codes` (dotted, four levels, standard plus per-project, `usable` for booking). Codes fixed once created (triggers). Seed `0006`.
- **Party master (6):** `/api/parties` (CRUD, merge, duplicate check, import with dry run, export), party groups (Tally style), TDS categories (a setting), encrypted bank accounts with audited reveal. Seed `0007`. A86 to A96, Q9.

- **Intake and documents (7):** `/api/intakes` (decide, make a project once), project folders and files with append-only versions (`/api/document-folders`, `/api/documents`, raw octet-stream uploads), BOQ revisions with Excel import and rates as audited tender pricing (`/api/boqs`). Seed `0008`. A97 to A106.

- **Estimates and budget (8):** `/api/estimates` (versions: blank, from the approved BOQ or a copy; draft, submit, approve under the dated limits, return, withdraw) and `/api/budgets` (baseline by cost code, compare, summary, export). The approved estimate is the budget baseline (no budget table). Seed `0009`. A107 to A111. The Phase 7 BOQ service still locks projects `FOR UPDATE` (possible deadlock with cost-code inserts; estimates use `FOR NO KEY UPDATE`), left as is.

- **Schedule (9):** `/api/schedule` and `/api/schedule/tasks` (tasks and milestones, planned vs forecast vs actual, delay reasons, alerts worked out on read), Schedule tab and `/schedules`, Admin > Settings > Schedule. Baselines proposed by Senior planner or Project manager (`schedule_baseline` create) and approved by the Director (Q11). Seeds `0010`, `0011`. A112 to A119.

- **Indent (10):** `/api/indents` (draft, submit, withdraw, approve, return, reject, cancel, export), budget check per cost code against the approved estimate less other live indents, over-budget rule a setting (Admin > Settings > Purchase, default the Director), dated indent limits (Planning ₹5 lakh, Senior planner ₹10 lakh, Project manager ₹25 lakh, Director), `GET /api/materials` (demo list suggests line names). Seeds `0012`, `0013`. A120 to A130, Q12 answered. Left as low: list and export stop at 2,000 rows without saying so.

### Phase 11: RFQ and quotes (10-12-2026)

- Shared `packages/shared/src/purchase/rfqs.ts` (`quoteCosts`, `compareQuotes`, `awardProblems`, schemas); API `apps/api/src/purchase/rfqs.*` (`/api/rfqs`, module `rfqs`, which already existed); migration `20261210060000_rfqs_quotes` (`rfqs`, `rfq_lines`, `rfq_vendors`, `quotations`, `quotation_lines`, `rfq_awards`, two new `purchase_settings` columns, guard triggers); seed `0014-demo-rfqs` (`DEMO_RFQ_INDENT`, `DEMO_RFQS`; it reuses `insertDemoIndent` from the indent seed). Web `/rfqs`, `/rfqs/$rfqId`, settings, Purchase card. Guide `docs/guides/phase-11.md`.
- Rules: lines from approved indents at the indent quantity, one live RFQ per indent line; numbered when sent; one quote per vendor; landed cost = net plus charges split by net plus GST when it counts (setting by project type by default); ranked among quotes valid on the day; award per line by rfqs approve, reason when not lowest, award note when fewer valid quotes than the minimum (setting, default 3); award snapshot in `rfq_awards`; revoke (refused if a freed line is on another RFQ) and cancel. A131 to A138. Q13 answered 10-12-2026: a line awarded to anyone but the lowest needs the Director (permission `rfq_award_exceptions` approve, migration `20261210110000_rfq_award_exceptions`, seed `0015-demo-rfq-award-director`; A139).
- Fresh-eyes review (Sonnet): fixed revoke putting an indent line on two live RFQs (service and trigger), a reason kept for a lowest choice, party merges not bumping open RFQs. Left as low: list and export cap of 2,000; the minimum counts quotes per RFQ, not per line (A136, Q13); `rfqMinQuotes` is read live, so changing it later changes what an old award shows as short.
- Runs (10-12-2026): `pnpm test:clean` from an empty database passing (shared 516, API unit 39, web 566, mobile 74, integration 273); changed areas run twice after the review fixes; E2E 53/53 twice against a local stack on a fresh database. Test-only fix: `settings.int.test.ts` now numbers `work_order` (no seed uses it) instead of `rfq`.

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

- Phase 11 for later phases: `RfqsService` is exported (`PurchaseModule`). `rfq_awards` (one per awarded RFQ line) holds the snapshot to order from; it has no party column (quotation -> rfq_vendor -> party). Revoke deletes award rows (`rfq_awards_guard` allows DELETE only while AWARDED): a PO phase must refuse revoking an award it uses. Test cleanup deletes awards, quotation lines, quotations, vendors, lines, then RFQs, before indents and parties. `PUT /admin/settings/purchase` merges a partial body.
- Phase 10 for later phases: `IndentsService` is exported (`PurchaseModule`). Committed budget = lines of SUBMITTED and APPROVED indents (`COMMITTING`); Phase 12 should count PO amounts instead for ordered lines. Tests that create approval limit versions and delete them with `session_replication_role = replica` must delete `approval_levels` first (replica skips the cascade; orphan levels break role edits). Approval routes use `routeAmountPaise`, not the total.
- Phase 9 for later phases: `ScheduleService` is exported (`ScheduleModule`). Planned dates of baselined tasks change only inside `setBaseline` (it sets `erp.schedule_baseline = 'on'` for its transaction; the trigger refuses otherwise). `schedule_updates` and `schedule_baselines` are append-only: test cleanup uses `session_replication_role = replica`, deleting updates, then tasks, then baselines, before blocks and projects.
- Phase 8 for later phases: the budget is `BudgetService.baselineByCostCode(projectId, tx?)` (export `EstimatesModule`). Edits bump `updatedAt` strictly forward (`stamp`), so frozen test clocks still catch stale reads. Approval subjects read the policy by date and compare it with the id stored at submission.
- Phase 7 for later phases: uploads are raw `application/octet-stream` read by `readUpload` in the controller (no body parser; nginx allows 101 MB on `/api/`). Storage dir `DOCUMENT_STORAGE_DIR` (Compose volume `document-files`). New projects made outside `ProjectsService` must call `createDefaultFolders(tx, projectId)`; project creation inside another transaction uses `ProjectsService.createWithin`. The approved BOQ is the one with `status = APPROVED`. BOQ import JSON limit is 3 MB.

**API tests**

- `createTestApp(overrides, { clock })` with `FakeClock`. Test users use a `zz.` username prefix and are deleted after each test; test projects use a `ZZ…` code prefix. `PASSWORD_HASH_COST` is 12 in tests.
- `SessionPolicy` caches timeouts for 30 s; tests that change them call `ensureFresh(true)`.
- Routes a half-signed-in session may use need `@AllowDuringMfa()`; routes a must-change-password user may use need `@AllowWhilePasswordChangeRequired()`.
- `pnpm test:clean` only touches a database ending in `_test`.
- Cleanup of tables with protective triggers (document versions, converted intakes, approved BOQs) runs inside a transaction with `SET LOCAL session_replication_role = replica` (see `documents.int.test.ts`); delete `document_folders` before projects.

**Web**

- Tests: `renderApp(path)` and `signIn(access)` (`{ all: true }`, `{ departments: [...] }` or `roleAccess('hr')`) from `src/test/render-app.tsx`. Fakes per area (`FakeAuth`, `FakeUsers`, `FakeRoles`, settings, audit, project master) are reset in `test-setup.ts`. Projects in tests come from `demoProjectsSource`; the app uses `/api/access/projects`. In `FakeAuth`, usernames with `mfa-on`/`mfa-setup` pick the two-factor case; `FAKE_TOTP` is the accepted code.
- Demo mode: `vite.config.ts` defaults it on for dev and tests, off for any build; switch in tests with `vi.stubEnv('VITE_DEMO_MODE', 'false')`.
- Don't throw `notFound()` from a child route's `beforeLoad`; render `<NotFoundPage />`. Radix dropdowns hide the rest of the page while open (press Escape in tests). cmdk lists must not contain separators. Sort money with a bigint comparator. Lazy-load pages with real screens (main bundle ~230 kB gzipped).
- Project ids in URLs are database UUIDs; E2E looks them up by code through the API.

**E2E and Docker**

- In Docker the API is only reachable through nginx at http://localhost:8080/api. demo.admin's two-factor codes come from `DEMO_TOTP_SECRET` (each works once; `two-factor.spec.ts` runs serially). Password-sign-in E2E uses demo.hr. Password sign-ins can take seconds under load (allow 15 s). Playwright axe scans wait for toasts to finish fading (with several toasts, move the pointer off the stack and wait for them to go, see `rfqs.spec.ts`). Locally Playwright can use an installed Chromium via `PW_CHROMIUM_PATH`.
- `.dockerignore` keeps `.claude`, `.vscode`, `apps/mobile`, `docs`, `e2e` out of images. `.gitattributes` forces LF (Windows checkouts broke Prettier).

**Mobile**

- Add Expo packages with `pnpm exec expo install <pkg>` from `apps/mobile` (slow on Windows). Jest: Testing Library v14 `fireEvent` returns a promise, always `await` it; `jest.setup.ts` unmounts before resetting stores; sign-in tests use `createFakeAuth()` and a memory secure store. `Tabs` come from `expo-router/js-tabs`. Point a build at an API with `EXPO_PUBLIC_API_URL`. To view screens without a phone: `EXPO_PUBLIC_DEMO_MODE=true pnpm --filter @erp/mobile exec expo export --platform web --output-dir dist-web` and serve it.

## Decisions log (one line per phase; details in ASSUMPTIONS.md)

- 10-12-2026 Phase 11: RFQ lines from approved indents, one live RFQ per line (A131); numbered when sent, no e-mailing (A132); one quote per vendor (A133); landed cost with charges split by net (A134); GST in landed cost by project type, a setting (A135); award per line, reason when not lowest, note when fewer than 3 quotes (A136); revoke and cancel (A137); Purchase and Director rights (A138). Q13 asked; answered the same day (GST default and 3 quotes confirmed, non-lowest awards by the Director only, A139).

- 08-12-2026 Phase 10: free-text indent lines, no material master yet (A120); numbered at first submission (A121); budget check against the approved estimate and other live indents (A122); over budget needs a reason and the top approver by default, a setting (A123); own drafts unless Purchase (A124); dated limits, return, reject (A125); cancel (A126); budget amounts for estimates viewers only (A127); not on the phone yet (A128). Q12 asked.
- 08-12-2026 Q12 answered: over budget stays with the Director; Senior planner (to ₹10 lakh) and Project manager (to ₹25 lakh) approve indents (A129); demo material list suggests indent lines and fills the unit (A130).

- 08-12-2026 Phase 9: simple task and milestone list, no links (A112); planned vs forecast vs actual, progress weighted by length (A113); delay reasons from a setting, required when late (A114); Director baselines, re-baseline needs a reason (A115); progress only after the project starts (A116); alerts on read, on screen (A117); schedule settings not dated (A118). Q11 answered the same day: baselines proposed by a senior planner or project manager, approved by the Director (A119).

- 07-12-2026 Phase 8: estimate versions are cost, separate from the BOQ (A107); the approved estimate is the budget baseline (A108); submit fixes date and limits, makers cannot approve (A109); rates visible with estimates view (A110); completed projects frozen, changes are new versions (A111). Q10 part 1 answered (no tender tracking).
- 07-12-2026 Phase 7: intake approved by the Director becomes a planned project once (A97, A98); folders with a default list as a setting (A99); versions append-only, soft delete (A101); BOQ rates are tender pricing, each look audited (A103); one draft, one approved BOQ per project (A104). Q10 asked.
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
