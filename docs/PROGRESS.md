# Progress (handoff file)

A fresh session resumes from this file. Read it, then only the files the next phase touches. `docs/ARCHITECTURE.md` explains how the system fits together; `docs/DATA_MODEL.md` lists the tables. The per-phase user guides (`docs/guides/`) are for the company's users, not needed to resume.

## Status

- **Current phase:** all 34 phases built. Phases 0 to 12 are merged. Phases 13 to 34 are in PR #20 (`codex/phases-13-34`); its CI fixes are in PR #21 (into that branch). `v0.1` released 07-12-2026 (tags are made by the owner on GitHub; cloud sessions cannot push tags).
- **Next:** owner merges #21 into the Codex branch, then reviews and merges #20. Migrations run cleanly on a fresh database in CI. Then: integration tests for phases 13 to 34, and replacing demo data with company data.
- Rules: phases 13 to 34 are being delivered as one owner-approved combined effort on this branch; preserve this handoff across token resets. Use editable demo defaults for unresolved company choices. Keep all amounts in integer paise, tax/thresholds/limits dated settings, API access enforced, and record assumptions/questions. Do not push or publish without an explicit request.
- Open questions for the company: Q5 permission table, Q6 approval limits, Q7 document number formats, Q8 part 1 cost-code list, Q9 approval of new parties and a sample party list, Q10 default folders and BOQ approval, the stores' real material list (Q12 part 3, later), the real vendor list (Q13 part 4, after everything is confirmed), Q14 answered: Purchase managers approve POs with Admin-editable limits; Development budget checks include GST; demo terms, numbering and GST lists remain editable; Stores cannot see PO rates. Other company-specific open questions use editable demo defaults as appropriate. Answered: Q1 (A1 to A7), Q8 part 2 (only the Director changes project status), Q10 part 1 (no tender tracking needed, 07-12-2026), Q11 (simple task list, default delay reasons and alert windows, baselines proposed by a senior planner or project manager and approved by the Director, 08-12-2026), Q12 (over budget goes to the Director; Senior planner and Project manager approve indents; demo material list until the stores share theirs, 08-12-2026), Q13 (GST in landed cost by project type confirmed; 3 quotes or an explanation confirmed; an award not to the lowest needs the Director, 10-12-2026).

## What exists (Phases 0 to 12)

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

- **RFQ and quotes (11):** `/api/rfqs` (draft from approved indent lines, invite vendors, send, quotes, comparative statement by landed cost, award per line, revoke, cancel), GST in landed cost and minimum quotes as settings. Seed `0014`. A131 to A138. Q13 answered 10-12-2026: an award not to the lowest needs the Director (permission `rfq_award_exceptions` approve, migration `20261210110000_rfq_award_exceptions`, seed `0015`; A139).

### Phase 12: Purchase order (10-12-2026, milestone)

- Shared `packages/shared/src/purchase/purchase-orders.ts` (line money with CGST/SGST or IGST, totals, supply type, dated GST lists, delivery state, submit problems, schemas); API `apps/api/src/purchase/purchase-orders.*`, `gst-rates.service.ts`, `commitments.ts` (`/api/purchase-orders`, `/api/admin/settings/gst-rates`); migration `20261210120000_purchase_orders` (`purchase_orders`, `purchase_order_lines`, `purchase_order_approvals`, `purchase_order_revisions`, `gst_rate_versions`, three `purchase_settings` columns, guard triggers); seed `0016-demo-purchase-orders`. Web `/purchase-orders`, `/purchase-orders/$poId`, standalone print page, settings, Purchase card, "Ordered" column on indents. Guide `docs/guides/phase-12.md`.
- Rules: one project, one vendor; lines from approved indents (never above the indent quantity), from RFQ awards of that vendor (award then locked), or free; numbered at first submission; budget commitment moves from indent estimate to PO price (A145); over-budget rule a setting; dated PO limits (demo: purchase managers, editable in Admin); send, acceptance, delivery date changes, due soon/overdue, close, cancel; revisions keep the approved snapshot. A140 to A151, Q14 answered (A153).
- Fresh-eyes review (Sonnet, milestone, covers Phases 7 to 12 touch points): fixed unknown vendor or project state letting a PO go with a guessed GST split (now a submit problem), return/reject by the submitter, delete without a stale check, Reject shown for revisions, CGST/SGST/IGST not frozen by the trigger. Left as low: vendor/GST/code rules are not checked again at final approval (A147); party merge does not recompute a moved draft's GST split until its next edit; list and export cap of 2,000 orders.
- Runs (10-12-2026): `pnpm test:clean` twice from an empty database, both passing (shared 541, API unit 39, web 622, mobile cached pass, integration 284). E2E 53 of 54 on a fresh local stack (twice); the one failure was `settings-audit.spec.ts` expecting the PO series preview at 0001, which the demo POs now use; fixed to any number and rerun twice, passing.

### Phases 13 to 34 (built with Codex on `codex/phases-13-34`, PR #20; CI fixed in PR #21, 11-12-2026)

Each phase has a user guide `docs/guides/phase-NN.md` and assumptions A152 to A175. Demo defaults are Admin-editable; verify tax rules and limits with the company's CA before go-live.

- **13 Goods receipt and stock ledger:** `/goods-receipts`; receipts against issued PO lines, accepted/rejected quantities (rejected needs a reason), append-only stock ledger, project stock locations. Stores never see PO rates (Q14).
- **14 Issues and transfers:** `/stock-movements`; weighted-average cost, on-hand checks, atomic transfers. Admin material list in Purchase settings.
- **15 Hired items:** `/hire-agreements`; numbered, dated approval (demo Stores up to ₹5 lakh, then Director), delivery/usage/return logs.
- **16 Bills and payments:** `/bills-payments`; three-way match for PO bills, reasons for non-PO bills, allocations never above approved balance (A157).
- **17 Journals:** `/journals`; editable demo chart, balanced journals, Finance/Director limits, day book and trial balance (A158).
- **18 Invoice scan:** `/invoice-scans`; browser OCR (Tesseract.js, PDF.js) as suggestions, Finance reviews before a bill draft (A159).
- **19 TDS:** `/tds`; dated rules per party TDS category, deduction at payment completion, challan deposits (A160).
- **20 GST:** `/gst`; input credit review against the supplier statement, working papers only (A161).
- **21 Site funds:** `/site-funds`; voucher, approval, issue, settlement with expenses plus returned cash.
- **22 Tally:** `/tally`; demo adapter (Q3), ledger mappings, opening/trial-balance import, approved-journal XML/CSV export, monthly reconciliation.
- **23 to 26 HR:** `/employees` (directory, attendance, leave), `/payroll` (dated pay and policy, immutable slips, zero demo statutory rates), `/labour-contractors` (monthly statements, maker/checker), `/employee-exits` (clearance, settlement, deactivation ends sessions).
- **27 Site web:** `/site`; daily reports, one per project and day.
- **28 to 29 Mobile:** SQLite queue for attendance check-in/out and photo capture; Site uploads through `POST /api/site-photos` with the `site_photos` permission (Q15 answered 11-12-2026: uploads only; no intakes, folders or BOQ import).
- **30 Sales:** `/sales-crm`; leads, units, bookings, invoices, collections (development projects).
- **31 Quality, Safety, Legal:** `/quality-register`, `/safety-register`, `/legal-register`.
- **32 Project closure:** `/project-closure`; completion needs an approved closeout (API and database trigger).
- **33 Dashboards:** `/reports`. **34 Hardening:** slim non-root API image, shared Postgres sign-in throttling (`auth_ip_failures`), scrypt cap, S3 storage, ClamAV, backup scripts (A175).
- **CI fix (PR #21):** migration `20270102100000_approval_defaults_alignment` (Q14 Purchase approves POs in the starting policy, hire starting policy, journal duplicate Director removed, Purchase/Stores approve grants); schema matched to migrations; bigint sent as a string app-wide; new pages moved off department paths (`/hr`, `/sales`, `/quality`, `/safety`, `/legal` are department pages again); demo `demo.purchasemgr` approves demo POs (seed `0024`).
- **Not yet covered by tests:** phases 13 to 34 have no integration tests of their own (only the route-permission matrix and the earlier suites touch them). Add tests before go-live.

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

- Phase 12 for later phases: `PurchaseOrdersService` is exported. The commitment rule lives only in `apps/api/src/purchase/commitments.ts` (`committedByCode`, `orderedByIndentLine`, `PO_LIVE_WHERE`): Stores (13) should receive against `purchase_order_lines` and let closed POs commit only what was received. A PO line may point at an indent line and an `rfq_awards` row (both RESTRICT; the award FK is what stops a revoke). Line money is recomputed by `recompute` after every change; the trigger freezes money once submitted. Party merges set `erp.party_merge = 'on'` to move POs. Test cleanup deletes PO approvals, revisions, lines, POs, then RFQ rows, before indents. E2E: demo POs use PO/2026-27/0001 to 0003.
- Phase 11 for later phases: `RfqsService` is exported (`PurchaseModule`). `rfq_awards` (one per awarded RFQ line) has no party column (quotation -> rfq_vendor -> party). `PUT /admin/settings/purchase` merges a partial body.
- Phase 10 for later phases: `IndentsService` is exported (`PurchaseModule`). Indent and PO budget checks share `committedByCode` (A145). Tests that create approval limit versions and delete them with `session_replication_role = replica` must delete `approval_levels` first (replica skips the cascade; orphan levels break role edits). Approval routes use `routeAmountPaise`, not the total.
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

- 10-12-2026 Phase 12: one project and vendor per PO, lines from indents never over-ordered, from RFQ awards of that vendor (A140, A141); numbered at first submission (A142); GST split per line, state unknown blocks submission (A143); dated GST rate list (A144); commitment moves from indent to PO price (A145); PO over-budget setting (A146); Director approves (demo), makers never approve (A147); status tracking (A148); revisions (A149); defaults and print (A150); merges and cancels (A151). Q14 asked.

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
